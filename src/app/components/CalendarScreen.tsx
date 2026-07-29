import { useState, useMemo, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import SelectField from "./SelectField";
import { useDraft } from "@/app/hooks/use-draft";
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronLeft, ChevronRight, X, Trash2, Edit2, Copy, Clock, CalendarPlus, Search, Repeat, UserPlus, Check, XCircle, HelpCircle, Timer, GripVertical, Settings, ChevronDown, ChevronUp, Tag, Save, BellOff, Bell, Users, Cake, Import, PenLine, EyeOff, ListFilter, Briefcase, Lock, Dumbbell, CheckCircle2, AlertTriangle, ClipboardCheck } from "lucide-react";
import ProfileAvatar from "./ProfileAvatar";
import AppHeader from "./AppHeader";
import Button from "./Button";
import CollapsibleSection from "./CollapsibleSection";
import ChoicePills from "./ChoicePills";
import MultiSelect from "./MultiSelect";
import NoticeBox from "./NoticeBox";
import CrisisHelpCard from "./CrisisHelpCard";
import { isCrisisQuery } from "@/app/lib/crisis-help";
import SettingsCard from "./SettingsCard";
import { CenteredDialog, BottomSheet, FullScreenDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import Toggle from "@/app/components/Toggle";
import { motion, AnimatePresence } from "motion/react";
import type { CalendarEvent, RecurrenceFreq, CalendarLayer, EventInvitee, InviteStatus, TimeBlock, TimeBlockType, BlockTypeDef, TimeBlockBuffer, TimeBlockReminder, TimeBlockException, CalendarLabel, CalendarEventDefaults, DoNotDisturbSettings, DndNotificationMode, Tab, Contact, CalendarBirthday, BirthdayReminder, BirthdayReminderPreset, EventReminder, EventReminderPreset } from "@/app/types";
import { DragArea, SortableList, moveItem, useDraggable, useDropTarget, useSortableItem, type DragMoveInfo } from "@/app/components/ui/DragDrop";
import { expandRecurrence, buildRRule, parseRRule, rruleLabel, truncateRRuleBefore, type RecurrenceScope } from "@/app/lib/rrule";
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
import { scheduleReminder as scheduleSWReminder, cancelReminder, checkReminders, scheduleBirthdayReminder, cancelBirthdayReminder, scheduleBlockReminder, cancelBlockReminder, rescheduleAllTaskNudges } from "@/app/lib/reminder-scheduler";
import { loadTasks, loadTaskLists, addTask, addTaskList, setListMembers } from "@/app/lib/tasks";
import { loadInvitations, invitationsToEvents, updateRsvp, keepRevokedInvitation, deleteRevokedInvitation, type ReceivedInvitation } from "@/app/lib/calendar-invitations";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { loadContactNotes } from "@/app/lib/contact-notes";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import { isDeviceId } from "@/app/auth/crypto";
import { loadIdentity, isChildAccount, getVerwalter } from "@/app/auth/identity";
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
import {
  BLOCK_TYPE_ICON_KEYS,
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
import CalendarPrioritiesModal from "./CalendarPrioritiesModal";
import type { SlotCandidate, TaskInviteMessage, TaskListInviteMessage } from "@/app/lib/p2p-manager";
import type { TaskInvitedMember, TaskListInvitedMember, TaskStatus } from "@/app/types";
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
import { Inbox, ListOrdered, CheckSquare, ListChecks, Plus, Palmtree, CookingPot, ShoppingCart } from "lucide-react";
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
  loadVisibleSpaceIds,
  type OutboxEntry as ProposalOutboxEntry,
  type InboxEntry as ProposalInboxEntry,
  type CalendarProposal,
} from "@/app/lib/calendar-proposals";

// ── Persistence ──────────────────────────────────────────────────────────────

const STORAGE_KEY = "aregoland_calendar_events";

/**
 * Forgejo #69: Anzeigbarer Name eines Kontakts/Peers für Termin-Einladungen,
 * Aufgaben-Zuweisungen und die Suche — nie die rohe Geräte-ID. Ein bereits
 * gespeicherter echter Name (`snapshot`) gewinnt; ist er selbst eine Geräte-ID
 * (namenloses Konto / Alt-Kontakt vor der Namensfreigabe), greift die zentrale
 * Auflösung {@link resolveSenderDisplayName} (Kontakt → geteiltes Profil →
 * Spitzname → AL-ID → „Unbekannt"), die die ID nie durchreicht.
 */
function pickerName(deviceId: string, snapshot?: string): string {
  if (snapshot && !isDeviceId(snapshot)) return snapshot;
  return resolveSenderDisplayName(deviceId);
}

function loadEvents(): CalendarEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const events: CalendarEvent[] = raw ? JSON.parse(raw) : [];
    // Migrate: if event has no reminders array, create one from the legacy single reminder field
    for (const ev of events) {
      if (!ev.reminders) {
        if (ev.reminder && ev.reminder !== 'none') {
          ev.reminders = [{ preset: ev.reminder, customMinutes: ev.customReminderMinutes }];
        } else {
          ev.reminders = [];
        }
      }
    }
    return events;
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

function saveEvents(events: CalendarEvent[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
  notifyCalendarChanged();
}

// ── Labels Persistence ──────────────────────────────────────────────────────

const LABELS_KEY = "aregoland_calendar_labels";

function loadLabels(): CalendarLabel[] {
  try {
    const raw = localStorage.getItem(LABELS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveLabels(labels: CalendarLabel[]) {
  localStorage.setItem(LABELS_KEY, JSON.stringify(labels));
}

// ── Event Defaults Persistence ──────────────────────────────────────────────

const DEFAULTS_KEY = "aregoland_calendar_event_defaults";

const INITIAL_DEFAULTS: CalendarEventDefaults = {
  duration: "1h",
  reminder: "10min",
  recurrence: "none",
  color: "blue",
};

function loadDefaults(): CalendarEventDefaults {
  try {
    const raw = localStorage.getItem(DEFAULTS_KEY);
    return raw ? { ...INITIAL_DEFAULTS, ...JSON.parse(raw) } : INITIAL_DEFAULTS;
  } catch { return INITIAL_DEFAULTS; }
}

function saveDefaults(defaults: CalendarEventDefaults) {
  localStorage.setItem(DEFAULTS_KEY, JSON.stringify(defaults));
}

// ── Birthday Persistence ────────────────────────────────────────────────────

const BIRTHDAYS_KEY = "aregoland_calendar_birthdays";

function loadBirthdays(): CalendarBirthday[] {
  try {
    const raw = localStorage.getItem(BIRTHDAYS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveBirthdays(birthdays: CalendarBirthday[]) {
  localStorage.setItem(BIRTHDAYS_KEY, JSON.stringify(birthdays));
  notifyCalendarChanged();
}

const DEFAULT_BIRTHDAY_REMINDERS: BirthdayReminder[] = [
  { preset: '1week' },
  { preset: '1day' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

const COLORS = [
  { id: "blue", bg: "bg-accent", dot: "bg-accent", ring: "ring-accent", nameKey: "calendar.colorBlue" },
  { id: "purple", bg: "bg-icon-violet-solid", dot: "bg-icon-violet-solid", ring: "ring-icon-violet", nameKey: "calendar.colorPurple" },
  { id: "pink", bg: "bg-icon-pink-solid", dot: "bg-icon-pink-solid", ring: "ring-icon-pink", nameKey: "calendar.colorPink" },
  { id: "green", bg: "bg-accent", dot: "bg-accent", ring: "ring-accent", nameKey: "calendar.colorGreen" },
  { id: "orange", bg: "bg-warning", dot: "bg-warning", ring: "ring-warning", nameKey: "calendar.colorOrange" },
  { id: "teal", bg: "bg-icon-teal-solid", dot: "bg-icon-teal-solid", ring: "ring-icon-teal", nameKey: "calendar.colorTeal" },
];

const DURATIONS: { value: CalendarEvent["duration"]; labelKey: string }[] = [
  { value: "15min", labelKey: "calendar.dur15min" },
  { value: "30min", labelKey: "calendar.dur30min" },
  { value: "1h", labelKey: "calendar.dur1h" },
  { value: "2h", labelKey: "calendar.dur2h" },
  { value: "allday", labelKey: "calendar.durAllDay" },
];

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

// ── Custom Duration Presets Persistence ─────────────────────────────────────
// Fest eingebaute Dauer-Vorschläge (Minuten) für die Bis-Schnellauswahl —
// inkl. 45 Min (Support #73). Nutzer können eigene Werte lokal ergänzen.
const DURATION_PRESETS_KEY = "aregoland_calendar_duration_presets";
const BUILTIN_DURATION_MINUTES = [15, 30, 45, 60, 120];

function loadDurationPresets(): number[] {
  try {
    const raw = localStorage.getItem(DURATION_PRESETS_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= 1440);
  } catch { return []; }
}

function saveDurationPresets(mins: number[]) {
  localStorage.setItem(DURATION_PRESETS_KEY, JSON.stringify(mins));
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

/** Auto-format raw time input to HH:mm on blur.
 *  "9" → "09:00", "930" → "09:30", "14:5" → "14:05", "1430" → "14:30" */
function formatTimeInput(raw: string): string {
  const s = raw.replace(/[^0-9:]/g, "");
  if (!s) return "";
  if (s.includes(":")) {
    const [hStr, mStr] = s.split(":");
    const h = Math.min(23, parseInt(hStr || "0", 10));
    const m = Math.min(59, parseInt(mStr || "0", 10));
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const n = parseInt(s, 10);
  if (s.length <= 2) {
    const h = Math.min(23, n);
    return `${String(h).padStart(2, "0")}:00`;
  }
  // 3-4 digits: first 1-2 = hours, rest = minutes
  const mStr = s.slice(-2);
  const hStr = s.slice(0, -2);
  const h = Math.min(23, parseInt(hStr, 10));
  const m = Math.min(59, parseInt(mStr, 10));
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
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

function getColor(id: string): { id: string; bg: string; dot: string; ring: string; hex?: string } {
  if (id.startsWith("#")) {
    return { id, bg: "", dot: "", ring: "", hex: id };
  }
  return COLORS.find((c) => c.id === id) ?? COLORS[0];
}

/** Get inline style for hex colors or empty object for Tailwind colors */
function colorStyle(id: string): React.CSSProperties {
  if (id.startsWith("#")) return { backgroundColor: id };
  return {};
}

/** Get CSS class for color - returns Tailwind class or empty string for hex */
function colorBgClass(id: string): string {
  if (id.startsWith("#")) return "";
  return getColor(id).bg;
}

/**
 * Birthday-Pill-Stil je nach Farb-Auswahl pro Geburtstag (1118b).
 * Fällt auf Pink zurück wenn nichts gesetzt — bestehende Optik bleibt unverändert.
 */
const BIRTHDAY_PILL_CLASSES: Record<string, string> = {
  blue:   "bg-accent-soft border-accent/30 text-accent",
  purple: "bg-icon-violet-soft border-icon-violet/30 text-icon-violet",
  pink:   "bg-icon-pink-soft border-icon-pink/30 text-icon-pink",
  green:  "bg-accent-soft border-accent/30 text-accent",
  orange: "bg-warning-soft border-warning/30 text-warning",
  teal:   "bg-icon-teal-soft border-icon-teal/30 text-icon-teal",
};

function birthdayPillStyle(color?: string): { className: string; style: React.CSSProperties } {
  if (color && color.startsWith("#")) {
    return {
      className: "border",
      style: { backgroundColor: `${color}33`, borderColor: `${color}55`, color },
    };
  }
  return { className: BIRTHDAY_PILL_CLASSES[color ?? "pink"] ?? BIRTHDAY_PILL_CLASSES.pink, style: {} };
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// 159c — Synthetische / fremde Termine sind nicht verschiebbar: Raum-Termine
// (`space-`), abonnierte Kalender (`sub-`), empfangene Einladungen (`invite-`)
// und Aufgaben-Bridges (`room-task…`) liegen nicht in der eigenen `events`-Liste,
// die handleEventDragEnd durchsucht. Drag-Optik daher gar nicht erst aktivieren,
// sonst wirkt die Pille ziehbar (durchsichtig, blaues Band), tut aber nichts.
// Eigene Event-IDs sind `${Date.now()}-…` und tragen keinen dieser Präfixe.
const FOREIGN_EVENT_ID_PREFIXES = ['space-', 'sub-', 'invite-', 'room-task'];
function isDraggableOwnEvent(id: string): boolean {
  return !FOREIGN_EVENT_ID_PREFIXES.some((p) => id.startsWith(p));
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
// `Button size="icon"` mit rundem Hover-Kreis). Nur das Icon; 44 px Touch-Höhe,
// schmale Breite, damit alles in EINE Kopf-Zeile passt. Hover nur als Farb-Tönung.
const NAV_ARROW_CLS =
  "inline-flex items-center justify-center w-9 min-h-[44px] shrink-0 text-fg-muted hover:text-fg transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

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
  freeLabel: string;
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
  // 159c: fremde/synthetische Termine bleiben klick-only (kein scheinbarer Drag).
  const enableDrag = isDraggableOwnEvent(event.id);
  const dragId = `event:${event.id}:${dateStr}`;
  const { setNodeRef, handleProps, isDragging } = useDraggable({
    id: dragId,
    data: { eventId: event.id, instanceDate: dateStr },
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

  return (
    <button
      ref={enableDrag ? setNodeRef : undefined}
      {...(enableDrag ? handleProps : {})}
      onClick={() => onSelectEvent(event)}
      className={`absolute flex flex-col justify-start ${compact ? "px-1" : "px-1.5"} py-0.5 text-start text-fg ${colorBgClass(event.color)} rounded-md overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-fg/70 ${enableDrag ? "touch-none" : ""}`}
      style={{
        top: topPx, height: heightPx, insetInlineStart: `${leftPct}%`, width: `calc(${widthPct}% - 2px)`,
        ...colorStyle(event.color), zIndex: 2, opacity: isDragging ? 0.4 : 1,
      }}
    >
      <span className="flex items-baseline gap-1 min-w-0 leading-tight" style={{ fontSize: titleFontPx }}>
        {showTime && !compact && (
          <span className="font-semibold opacity-80 shrink-0 tabular-nums">{event.startTime}</span>
        )}
        <span className="truncate font-semibold">{event.title}</span>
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
  freeLabel,
  density = "normal",
  timeBlocks,
  dragHoverSlot,
  dateStr,
  labelInsetPx = 0,
}: DayTimeColumnProps) {
  const range = windowEndMin - windowStartMin;
  const timed = useMemo(() => timedEventsOf(events), [events]);
  const laid = useMemo(() => assignLanes(timed), [timed]);

  if (height <= 0 || range <= 0) return null;
  const compact = density === "compact";
  const pxPerMin = height / range;
  const yOf = (min: number) => (Math.max(windowStartMin, Math.min(windowEndMin, min)) - windowStartMin) * pxPerMin;

  // Covering time block at a given minute (last match wins — höhere Priorität liegt hinten).
  const tbAt = (mid: number): TimeBlock | undefined => {
    let found: TimeBlock | undefined;
    for (const tb of timeBlocks ?? []) {
      if (toMinutes(tb.startTime) <= mid && mid < toMinutes(tb.endTime)) found = tb;
    }
    return found;
  };

  // Zeitblock-Bänder als durchgehender Hintergrund mit einem Namens-Label.
  const bands = (timeBlocks ?? [])
    .map((tb) => {
      const s = Math.max(toMinutes(tb.startTime), windowStartMin);
      const e = Math.min(toMinutes(tb.endTime), windowEndMin);
      if (e <= s) return null;
      return { tb, top: yOf(s), height: (e - s) * pxPerMin };
    })
    .filter(Boolean) as { tb: TimeBlock; top: number; height: number }[];

  // 30-Min-Raster-Zellen — gleichzeitig anklickbare freie Slots (Raster-Linien via border-t).
  const cells: { start: number; end: number }[] = [];
  for (let m = windowStartMin; m < windowEndMin; m += SLOT_MIN) {
    cells.push({ start: m, end: Math.min(m + SLOT_MIN, windowEndMin) });
  }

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
        const isHex = tb.color?.startsWith("#");
        return (
          <div
            key={`band:${tb.id}:${i}`}
            className={`absolute end-0 overflow-hidden ${isHex ? "" : tc.bgFaint}`}
            style={{ top, height: h, insetInlineStart: labelInsetPx, zIndex: 0, ...(isHex ? tc.styleFaint : {}) }}
          >
            <span className={`block truncate px-1.5 pt-0.5 text-[10px] leading-none ${isHex ? "" : tc.textFaint}`} style={isHex ? { color: tc.styleFaint.color } : undefined}>
              {tb.name}
            </span>
          </div>
        );
      })}

      {/* 30-Min-Raster + freie Slots */}
      {cells.map(({ start, end }) => {
        const mid = start + (end - start) / 2;
        const tb = tbAt(mid);
        const blocked = !!tb && !tb.isInterruptible;
        const isHour = start % 60 === 0;
        return (
          <button
            key={start}
            onClick={blocked ? undefined : () => onClickFreeSlot?.(start, end)}
            disabled={blocked}
            aria-label={blocked ? undefined : `${freeLabel} ${formatMinuteOfDay(start)}`}
            className={`absolute start-0 end-0 border-t ${isHour ? "border-line" : "border-line"} ${
              blocked ? "cursor-not-allowed" : "hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            }`}
            style={{ top: yOf(start), height: (end - start) * pxPerMin, zIndex: 1 }}
          />
        );
      })}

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

const TIME_BLOCKS_KEY = "aregoland_calendar_time_blocks";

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
    const raw: TimeBlock[] = JSON.parse(localStorage.getItem(TIME_BLOCKS_KEY) ?? "[]");
    const migrated = raw.map(migrateTimeBlock);
    // Ensure unique priorities
    migrated.forEach((b, i) => { if (b.priority === 0 && i > 0) b.priority = i; });
    return migrated.sort((a, b) => a.priority - b.priority);
  } catch { return []; }
}

function saveTimeBlocks(blocks: TimeBlock[]) {
  // Re-index priorities before saving
  const indexed = blocks.map((b, i) => ({ ...b, priority: i }));
  localStorage.setItem(TIME_BLOCKS_KEY, JSON.stringify(indexed));
  // Gleicher Event-Name wie der Sync-Empfangspfad (calendar-sync.ts), damit die
  // offene Alltag-Ansicht Block-Pillen/Picker live nachzieht (5.58). Der
  // CalendarScreen selbst hört nicht darauf — keine Schleife.
  window.dispatchEvent(new Event("aregoland-calendar-time-blocks-changed"));
}

const TIME_BLOCK_COLOR = "bg-accent-soft border-accent/30";

/** Derive time-block background/border/text classes from an optional color value.
 *  Supports Tailwind color IDs (e.g. "blue") and hex strings (e.g. "#ff5500").
 *  Falls back to default blue when no color is set. */
/** Die wählbaren Block-Farben, je auf einen Ton der Icon-Palette (0.1.2). Deren
 *  Helligkeiten sind am Muster „Tönung + passende Schrift" gemessen, halten die
 *  Norm also in beiden Themes — anders als die früheren festen Tailwind-Töne mit
 *  70/50 % Deckkraft, die im Hellen verblassten. `bgFaint` ist derselbe Ton, nur
 *  ohne eigene Abstufung: eine zweite, noch blassere Stufe hätte die Norm wieder
 *  gerissen. Orange gibt es in der Palette nicht → Bernstein. */
const PALETTE: Record<string, { bg: string; bgFaint: string; border: string; text: string; textFaint: string }> = {
  blue:   { bg: "bg-icon-blue-soft",   bgFaint: "bg-icon-blue-soft",   border: "border-icon-blue/30",   text: "text-icon-blue",   textFaint: "text-icon-blue" },
  purple: { bg: "bg-icon-violet-soft", bgFaint: "bg-icon-violet-soft", border: "border-icon-violet/30", text: "text-icon-violet", textFaint: "text-icon-violet" },
  pink:   { bg: "bg-icon-pink-soft",   bgFaint: "bg-icon-pink-soft",   border: "border-icon-pink/30",   text: "text-icon-pink",   textFaint: "text-icon-pink" },
  green:  { bg: "bg-icon-green-soft",  bgFaint: "bg-icon-green-soft",  border: "border-icon-green/30",  text: "text-icon-green",  textFaint: "text-icon-green" },
  orange: { bg: "bg-icon-amber-soft",  bgFaint: "bg-icon-amber-soft",  border: "border-icon-amber/30",  text: "text-icon-amber",  textFaint: "text-icon-amber" },
  teal:   { bg: "bg-icon-teal-soft",   bgFaint: "bg-icon-teal-soft",   border: "border-icon-teal/30",   text: "text-icon-teal",   textFaint: "text-icon-teal" },
};

function tbColor(color?: string): { bg: string; bgFaint: string; border: string; text: string; textFaint: string; style: React.CSSProperties; styleFaint: React.CSSProperties } {
  if (!color) {
    return { ...PALETTE.blue, style: {}, styleFaint: {} };
  }
  if (color.startsWith("#")) {
    // Frei gewählte Farbe (Inhalt): volle Deckkraft für die Schrift. Die
    // frühere Blässe (b3/80 = 70/50 %) war der Grund, warum diese Blöcke im
    // Hellen unter der Norm lagen — auf der eigenen 10-%-Tönung verblasst eine
    // ohnehin schon transparente Schrift vollends.
    return {
      bg: "", bgFaint: "", border: "", text: "", textFaint: "",
      style: { backgroundColor: `${color}1a`, borderColor: `${color}33`, color },
      styleFaint: { backgroundColor: `${color}14`, color },
    };
  }
  const map = PALETTE;
  const m = map[color] ?? map.blue;
  return { ...m, style: {}, styleFaint: {} };
}

// ── Days-View Config Persistence ────────────────────────────────────────────

const DAYS_CONFIG_KEY = "aregoland_calendar_days_config";

interface DaysConfig {
  count: number;          // 1–5
  selectedDays: number[]; // 0=Mo … 6=So (subset)
  startHour: number;      // 0–23 — untere Kante des sichtbaren Stunden-Fensters
  endHour: number;        // 1–24 — obere Kante (> startHour)
}

const DEFAULT_DAYS_CONFIG: DaysConfig = { count: 3, selectedDays: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 };

function loadDaysConfig(): DaysConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(DAYS_CONFIG_KEY) ?? "null");
    if (raw && typeof raw.count === "number" && Array.isArray(raw.selectedDays)) {
      // Stunden-Fenster: clampen + sicherstellen, dass end > start (sonst Default 0–24).
      let startHour = typeof raw.startHour === "number" ? Math.max(0, Math.min(23, Math.round(raw.startHour))) : 0;
      let endHour = typeof raw.endHour === "number" ? Math.max(1, Math.min(24, Math.round(raw.endHour))) : 24;
      if (endHour <= startHour) { startHour = 0; endHour = 24; }
      return {
        count: Math.max(1, Math.min(5, raw.count)),
        selectedDays: raw.selectedDays.length > 0 ? raw.selectedDays : [0],
        startHour,
        endHour,
      };
    }
  } catch { /* ignore */ }
  return DEFAULT_DAYS_CONFIG;
}

function saveDaysConfig(cfg: DaysConfig) {
  localStorage.setItem(DAYS_CONFIG_KEY, JSON.stringify(cfg));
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

const LAYERS_KEY = "aregoland_calendar_layers";

function loadLayers(): CalendarLayer[] {
  try {
    return JSON.parse(localStorage.getItem(LAYERS_KEY) ?? "[]");
  } catch { return []; }
}

function saveLayers(layers: CalendarLayer[]) {
  localStorage.setItem(LAYERS_KEY, JSON.stringify(layers));
}

interface SpaceMeta {
  id: string;
  name: string;
  color: string;
}

function loadSpacesMeta(): SpaceMeta[] {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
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
  time: string;
  location?: string;
}

function loadSpaceEvents(): SpaceEventData[] {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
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
            time: post.eventTime || "00:00",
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
      startTime: se.time,
      duration: "1h",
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
      out.push({
        id: `sub-${sub.spaceId}-${ev.post_id}`,
        title: `[${sub.spaceName}] ${ev.title}`,
        date: ev.event_date,
        startTime: ev.event_time || "00:00",
        duration: "1h",
        reminder: "none",
        color: mapSpaceColor(sub.spaceColor),
        address: ev.event_location || undefined,
      });
    }
  }
  return out;
}

// ── Konflikt-Management (Welle D / 1080b) ─────────────────────────────────────

const CONFLICT_DISMISSAL_KEY = "aregoland_calendar_conflict_dismissals";

function loadConflictDismissals(): Set<string> {
  try {
    const raw = localStorage.getItem(CONFLICT_DISMISSAL_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    return new Set(list);
  } catch { return new Set(); }
}

function saveConflictDismissals(dismissals: Set<string>) {
  localStorage.setItem(CONFLICT_DISMISSAL_KEY, JSON.stringify(Array.from(dismissals)));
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
  circleCreatePreset?: { kind: "event" | "task" | "list"; memberIds: string[] } | null;
  onCircleCreatePresetConsumed?: () => void;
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
  onOpenContainerChat,
  onOpenSpaceTasks,
  circleCreatePreset = null,
  onCircleCreatePresetConsumed,
}: CalendarScreenProps) {
  const { t, i18n } = useTranslation();
  const [events, setEvents] = useState<CalendarEvent[]>(loadEvents);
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
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  // Klick-Datum der Instanz (bei wiederkehrenden Terminen) — bleibt mit detailEvent/editingEvent gepaart.
  const [detailInstanceDate, setDetailInstanceDate] = useState<string | null>(null);
  // Welches Benachrichtigungs-Ziel schon verbraucht ist (siehe Konsum-Effekt).
  const consumedNotificationLinkRef = useRef<object | null>(null);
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
  const searchContactsList = useMemo<StoredContact[]>(() => loadContacts(), [calSearchOpen]);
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
  const [showBlockEditor, setShowBlockEditor] = useState(false);
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(loadBirthdays);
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
  const [showCalendarPriorities, setShowCalendarPriorities] = useState(false);
  const isChild = useMemo(() => isChildAccount(), []);
  const [proposalOutbox, setProposalOutbox] = useState<ProposalOutboxEntry[]>(loadProposalOutbox);
  const [proposalInbox, setProposalInbox] = useState<ProposalInboxEntry[]>(loadProposalInbox);
  const [showProposalForm, setShowProposalForm] = useState(false);
  const [proposalFormDefaults, setProposalFormDefaults] = useState<{ date?: string; startTime?: string }>({});
  const [showProposalInbox, setShowProposalInbox] = useState(false);
  const [visibleSpaceIds, setVisibleSpaceIdsState] = useState<string[] | null>(() => loadVisibleSpaceIds());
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
      parts.push(daysConfig.selectedDays.map((i) => WEEKDAYS_SHORT[i]).join(', '));
    }
    if (daysConfig.startHour !== 0 || daysConfig.endHour !== 24) {
      parts.push(
        `${String(daysConfig.startHour).padStart(2, '0')}:00\u2013${String(daysConfig.endHour).padStart(2, '0')}:00`,
      );
    }
    return parts.join(' \u00b7 ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daysConfig, t]);

  // Persist
  useEffect(() => { saveEvents(events); }, [events]);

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
  const spaceEvents = useMemo(() => {
    const all = loadSpaceEvents();
    if (!isChild || visibleSpaceIds === null) return all;
    const allow = new Set(visibleSpaceIds);
    return all.filter((se) => allow.has(se.spaceId));
  }, [events, isChild, visibleSpaceIds, spacesVersion]);
  useEffect(() => {
    const sync = () => {
      const allMeta = loadSpacesMeta();
      const meta = (isChild && visibleSpaceIds !== null)
        ? allMeta.filter((s) => visibleSpaceIds.includes(s.id))
        : allMeta;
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
    const onSpacesChanged = () => { sync(); setSpacesVersion((v) => v + 1); };
    const unsubscribe = subscribeSpacesChanged(onSpacesChanged);
    return unsubscribe;
  }, [isChild, visibleSpaceIds]);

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
    const refresh = () => setVisibleSpaceIdsState(loadVisibleSpaceIds());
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
    const refreshEvents = () => setEvents(loadEvents());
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
      window.removeEventListener('storage', bumpTasks);
      window.removeEventListener('aregoland-open-slot-request', openSlotForm);
      window.removeEventListener('aregoland-receive-slot-response', onSlotResponse);
      unsubscribeSlots();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const eventsMap = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      if (ev.rrule) {
        const dates = expandRecurrence(ev.date, ev.rrule, expansionRange.start, expansionRange.end, ev.exdates);
        for (const ds of dates) {
          const list = m.get(ds) ?? [];
          list.push({ ...ev, date: ds });
          m.set(ds, list);
        }
      } else {
        const list = m.get(ev.date) ?? [];
        list.push(ev);
        m.set(ev.date, list);
      }
    }
    // Merge visible space events (space-…) + subscribed community calendars
    // (sub-…, Aufgabe 1082) — shared with the slot-picker via buildSpaceSubEvents.
    for (const calEv of buildSpaceSubEvents(spaceEvents, subscriptions, subscribedEvents, layers)) {
      const list = m.get(calEv.date) ?? [];
      list.push(calEv);
      m.set(calEv.date, list);
    }
    // Merge received invitations (not declined)
    for (const invEv of invitationsToEvents(invitations)) {
      const list = m.get(invEv.date) ?? [];
      list.push(invEv);
      m.set(invEv.date, list);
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
    return m;
    // tasksVersion zieht das Memo bei Aufgaben-Änderungen nach (Bridge liest localStorage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, expansionRange, layers, spaceEvents, invitations, subscriptions, subscribedEvents, roomTaskEvents, childRoomTaskEvents, tasksVersion]);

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
    // Eigene Events — wiederkehrende auf die Kandidaten-Tage auffächern.
    for (const ev of events) {
      if (ev.rrule) {
        for (const ds of expandRecurrence(ev.date, ev.rrule, rangeStart, rangeEnd, ev.exdates)) {
          if (candidateDates.has(ds)) out.push({ ...ev, date: ds });
        }
      } else if (candidateDates.has(ev.date)) {
        out.push(ev);
      }
    }
    // Sichtbare Raum-/Abo-Events — auf die Kandidaten-Tage beschränkt.
    for (const calEv of buildSpaceSubEvents(spaceEvents, subscriptions, subscribedEvents, layers)) {
      if (candidateDates.has(calEv.date)) out.push(calEv);
    }
    return out;
  }, [activeSlotPicker, events, spaceEvents, subscriptions, subscribedEvents, layers]);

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

  const conflicts = useMemo<EventConflict[]>(() => {
    const all: EventConflict[] = [];
    for (const [date, dayEvs] of eventsMap.entries()) {
      if (dayEvs.length < 2) continue;
      const personal = dayEvs.filter((e) =>
        e.duration !== 'allday' &&
        !e.id.startsWith('space-') &&
        !e.id.startsWith('sub-')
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
  }, [eventsMap, conflictDismissals]);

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
        const ds = `${y}-${bd.date}`; // bd.date is MM-DD
        if (ds >= expansionRange.start && ds <= expansionRange.end) {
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
    return events
      .filter((ev) => {
        if (q) {
          const matches =
            ev.title.toLowerCase().includes(q) || (ev.note ?? "").toLowerCase().includes(q);
          if (!matches) return false;
        }
        if (searchDateFrom && ev.date < searchDateFrom) return false;
        if (searchDateTo && ev.date > searchDateTo) return false;
        if (selectedLabelNames.size > 0) {
          const evLabel = (ev.label ?? "").toLowerCase();
          if (!selectedLabelNames.has(evLabel)) return false;
        }
        if (searchInvitees.length > 0) {
          const inviteeIds = new Set((ev.invitees ?? []).map((i) => i.deviceId));
          if (!searchInvitees.some((id) => inviteeIds.has(id))) return false;
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [events, calSearchQuery, searchDateFrom, searchDateTo, searchLabels, searchInvitees, searchLabelsList, hasActiveSearchFilters]);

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
    const master = eventId ? events.find((e) => e.id === eventId) : undefined;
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
  }, [notificationDeepLink, events, onNotificationDeepLinkConsumed]);

  // Öffnet die Termin-Erstellungs-Maske DIREKT (Forgejo #53). Der frühere
  // Zwischenschritt — Plus-/Stift-Einstieg öffnete den add-only
  // EventManagerSheet, in dem man nochmal „+ Termin hinzufügen" tippen musste —
  // ist damit weg. Kind bleibt beim Vorschlag-Form (wie der Frei-Slot-Klick).
  const openNewEventForm = (presetInviteeIds?: string[]) => {
    // Forgejo #56 — der aktuell angezeigte Tag wird vorbelegt, nicht heute.
    const displayDay =
      view === "alltag" ? alltagDay
      : view === "days" ? toDateStr(daysAnchor ?? new Date())
      : toDateStr(selectedDate);
    if (isChild) {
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
    setShowForm(true);
  };

  // Kreis → „+ Termin/Aufgabe/Liste": beim Mount mit Preset direkt die passende
  // Anlege-Maske öffnen, Kreis-Mitglieder vorbelegt. Kind-Konten laufen beim
  // Termin über den Vorschlags-Zweig von openNewEventForm (ohne Vorbelegung).
  useEffect(() => {
    if (circleCreatePreset && circleCreatePreset.memberIds.length > 0) {
      if (circleCreatePreset.kind === "event") openNewEventForm(circleCreatePreset.memberIds);
      else if (circleCreatePreset.kind === "task") openNewTaskForm(circleCreatePreset.memberIds);
      else if (circleCreatePreset.kind === "list") openNewListForm(circleCreatePreset.memberIds);
      onCircleCreatePresetConsumed?.();
    }
    // Bewusst nur beim Mount — das Preset wird beim Navigieren gesetzt.
  }, []);

  // ── Forgejo #53: Aufgabe/Liste direkt anlegen ─────────────────────────────
  // Öffnen die Erstellungs-Maske DIREKT — der frühere Umweg über den add-only
  // Manager-Sheet („+ Aufgabe/Liste hinzufügen" nochmal tippen) ist weg, analog
  // zu Termin. Aufgaben/Listen haben keinen Kind-Vorschlag-Dialog (nur Termine),
  // daher keine Kind-Sonderbehandlung.
  const openNewTaskForm = (presetMemberIds?: string[]) => {
    setTaskDefaultMembers(presetMemberIds?.length ? presetMemberIds : undefined);
    setShowNewTask(true);
  };
  const openNewListForm = (presetMemberIds?: string[]) => {
    setListDefaultMembers(presetMemberIds?.length ? presetMemberIds : undefined);
    setShowNewList(true);
  };

  // Erstellt eine neue Aufgabe aus dem Editor-Patch inkl. Mitglieder-Vererbung
  // aus der Liste und Invite-Broadcast an frische Mitglieder (gleicher
  // Mitglieder-/Invite-Pfad wie DayViews Update-Handler, 1108d).
  const handleCreateTask = (patch: TaskEditorPatch) => {
    const identity = loadIdentity();
    const myDeviceId = identity?.deviceId ?? "";
    const myName = identity?.displayName ?? "";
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
    // Selbst-Teilnahme (5.65): Default an; `includeSelf === false` → der Ersteller
    // stellt die Aufgabe nur (bleibt Urheber `invitedBy`), ist aber kein Erlediger.
    const includeSelf = patch.includeSelf !== false;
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
      // Freigabe-Schalter (5.60): nur geteilt + ohne Wiederholung.
      requiresApproval:
        invitedMembers && !patch.recurrence ? patch.requiresApproval : undefined,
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
    const myName = identity?.displayName ?? "";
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
    const invitedMembers: TaskInvitedMember[] | undefined =
      myDeviceId && inheritedIds.length > 0
        ? [
            { deviceId: myDeviceId, name: myName, status: "open" as TaskStatus, updatedAt: stamp },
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
  const handleCreateList = (patch: TaskListEditorPatch) => {
    const identity = loadIdentity();
    const myDeviceId = identity?.deviceId ?? "";
    const myName = identity?.displayName ?? "";
    if (!myDeviceId) return;
    const contacts = loadContacts();
    const list = addTaskList({ title: patch.title });
    const memberIds = patch.invitedMemberIds ?? [];
    if (memberIds.length > 0) {
      const members: TaskListInvitedMember[] = [
        { deviceId: myDeviceId, name: myName, role: "editor" },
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
  };

  const addOrUpdateEvent = useCallback((ev: CalendarEvent, opts?: { scope?: RecurrenceScope; instanceDate?: string; originalMasterId?: string }) => {
    const myDeviceId = loadIdentity()?.deviceId;
    const scope: RecurrenceScope = opts?.scope ?? 'all';
    setDuplicating(false);

    // Helper: dispatch invite events to new invitees.
    // Privacy-Shield (1179):
    //   shielded && shieldedRecipients === undefined → Lite: kein Dispatch.
    //   shielded && shieldedRecipients defined        → Voll: Dispatch, App.tsx routet
    //                                                   pro Empfänger Voll vs blocked-only.
    //   !shielded                                     → Voll-Invite an alle.
    const notifyInvitees = (forEvent: CalendarEvent) => {
      if (!myDeviceId) return;
      if (forEvent.shielded && forEvent.shieldedRecipients === undefined) return;
      // 142b: an ALLE Eingeladenen senden (nicht nur neue), damit Datum/Uhrzeit-
      // Änderungen bereits Eingeladene erreichen. Der Empfänger upsertet seine
      // Einladung per eventId (addInvitation), RSVP-Status bleibt erhalten.
      const ids = (forEvent.invitees ?? [])
        .map((i) => i.deviceId)
        .filter((id) => id !== myDeviceId);
      if (ids.length === 0) return;
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', {
        detail: { event: forEvent, inviteeDeviceIds: ids },
      }));
    };

    if (scope !== 'all' && opts?.instanceDate && opts?.originalMasterId) {
      // 'one' / 'future' arbeiten am ursprünglichen Master.
      setEvents((prev) => {
        const idx = prev.findIndex((e) => e.id === opts.originalMasterId);
        if (idx < 0) return prev;
        const master = prev[idx];
        const next = [...prev];

        if (scope === 'one') {
          // (1) Master: instanceDate als exdate ergänzen.
          const exdates = Array.from(new Set([...(master.exdates ?? []), opts.instanceDate!]));
          next[idx] = stampUpdatedAt({ ...master, exdates });
          // (2) Neuer Standalone-Event mit den geänderten Werten — eigene ID, ohne rrule/exdates.
          const standalone: CalendarEvent = stampUpdatedAt({
            ...ev,
            id: generateId(),
            date: opts.instanceDate!,
            rrule: undefined,
            exdates: undefined,
            organizerDeviceId: ev.organizerDeviceId ?? master.organizerDeviceId ?? myDeviceId,
          });
          next.push(standalone);
          scheduleSWReminder(standalone);
          notifyInvitees(standalone);
          // 1079: Multi-Device-Sync — Master-Update + Neuanlage broadcasten.
          broadcastEventUpsert(next[idx], 'update');
          broadcastEventUpsert(standalone, 'add');
        } else if (scope === 'future') {
          // (1) Master: rrule-UNTIL = Tag vor instanceDate, COUNT raus.
          const truncated = truncateRRuleBefore(master.rrule ?? '', opts.instanceDate!);
          next[idx] = stampUpdatedAt({ ...master, rrule: truncated });
          // (2) Neuer Master ab instanceDate mit den geänderten Werten + neue ID.
          const newMaster: CalendarEvent = stampUpdatedAt({
            ...ev,
            id: generateId(),
            date: opts.instanceDate!,
            exdates: undefined,
            organizerDeviceId: ev.organizerDeviceId ?? master.organizerDeviceId ?? myDeviceId,
          });
          next.push(newMaster);
          // Reminder am alten Master neu setzen (Datum unverändert; Sicherheit), neuer Master frisch.
          cancelReminder(master.id).then(() => scheduleSWReminder(next[idx])).catch(() => {});
          scheduleSWReminder(newMaster);
          notifyInvitees(newMaster);
          // 1079: Multi-Device-Sync — Master-Update + Neuanlage broadcasten.
          broadcastEventUpsert(next[idx], 'update');
          broadcastEventUpsert(newMaster, 'add');
        }
        return next;
      });
      setShowForm(false);
      setEditingEvent(null);
      setEditingInstanceDate(null);
      return;
    }

    // scope === 'all' (Default für non-recurring & "Alle Termine der Serie")
    // 1079: updatedAt-Stempel als Last-Write-Wins-Anker für Multi-Device-Sync.
    const eventWithOrganizer: CalendarEvent = stampUpdatedAt(
      ev.organizerDeviceId ? ev : { ...ev, organizerDeviceId: myDeviceId }
    );

    let wasUpdate = false;
    let removedInviteeIds: string[] = [];
    setEvents((prev) => {
      const exists = prev.findIndex((e) => e.id === eventWithOrganizer.id);
      if (exists >= 0) {
        wasUpdate = true;
        const nextIds = new Set((eventWithOrganizer.invitees ?? []).map((i) => i.deviceId));
        removedInviteeIds = (prev[exists].invitees ?? [])
          .map((i) => i.deviceId)
          .filter((id) => !nextIds.has(id) && id !== myDeviceId);
        const next = [...prev];
        next[exists] = eventWithOrganizer;
        return next;
      }
      return [...prev, eventWithOrganizer];
    });
    scheduleSWReminder(eventWithOrganizer);
    broadcastEventUpsert(eventWithOrganizer, wasUpdate ? 'update' : 'add');

    // 142b: An ALLE aktuellen Eingeladenen senden — neu Eingeladene werden
    // eingeladen, bereits Eingeladene bekommen Datum/Uhrzeit-Änderungen (der
    // Empfänger upsertet seine Einladung per eventId, RSVP-Status bleibt erhalten).
    // Vorher gingen Updates nur an neu hinzugefügte Eingeladene, sodass
    // Verschiebungen bereits Eingeladene nie erreichten.
    // Privacy-Shield Lite (shieldedRecipients === undefined): kein Dispatch.
    // Privacy-Shield Voll: Dispatch, App.tsx routet pro Empfänger Voll vs blocked-only.
    const shieldedLite = eventWithOrganizer.shielded && eventWithOrganizer.shieldedRecipients === undefined;
    if (myDeviceId && !shieldedLite) {
      const targets = (eventWithOrganizer.invitees ?? [])
        .map((i) => i.deviceId)
        .filter((id) => id !== myDeviceId);
      if (targets.length > 0) {
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', {
          detail: { event: eventWithOrganizer, inviteeDeviceIds: targets },
        }));
      }
    }
    // 142b/817h: Beim Bearbeiten entfernte Eingeladene erhalten eine Absage. Statt
    // still zu löschen bekommt der Rausgeworfene beim Empfang den Behalten/Löschen-
    // Banner (origin 'removed').
    if (myDeviceId && removedInviteeIds.length > 0) {
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
        detail: {
          eventId: eventWithOrganizer.id,
          inviteeDeviceIds: removedInviteeIds,
          origin: 'removed',
          senderDeviceId: eventWithOrganizer.organizerDeviceId ?? myDeviceId,
          deletedAt: new Date().toISOString(),
        },
      }));
    }

    setShowForm(false);
    setEditingEvent(null);
    setEditingInstanceDate(null);
  }, [events]);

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
    if (guardians.length === 0) return;
    // 154i — alle Vorschläge eines Absendens teilen sich eine groupId, damit
    // die Kind-Seite mehrfache Annahmen (zwei Verwalter) auf einen Termin
    // bündeln kann.
    const proposalGroupId = generateId();
    for (const guardianId of guardians) {
      const proposal: CalendarProposal = {
        proposalId: generateId(),
        proposalGroupId,
        childDeviceId: me.deviceId,
        childName: me.displayName,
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
          displayName: entry.childName ?? entry.childDeviceId,
          status: 'accepted',
        }],
      });
      setEvents((prev) => [...prev, newEvent]);
      scheduleSWReminder(newEvent);
      broadcastEventUpsert(newEvent, 'add');
    }
    window.dispatchEvent(new CustomEvent('aregoland-send-calendar-proposal-response', {
      detail: {
        proposalId: entry.proposalId,
        childDeviceId: entry.childDeviceId,
        approved,
        declineNote: approved ? undefined : declineNote,
      },
    }));
    removeProposalInboxEntry(entry.proposalId);
  }, []);

  // 1190 — Kind empfängt Antwort des Verwalters. Bei `approved=true` legt
  // das Kind seinen eigenen `CalendarEvent` (mit Verwalter als invitee
  // `accepted`) an und markiert die Outbox als approved. Bei Ablehnung
  // nur Outbox-Status setzen.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{
        proposalId: string;
        parentDeviceId: string;
        parentName: string;
        approved: boolean;
        declineNote?: string;
      }>).detail;
      if (!detail) return;
      const outbox = loadProposalOutbox();
      const entry = outbox.find((o) => o.proposalId === detail.proposalId);
      // 154b: Idempotenz — eine bereits aufgelöste Annahme/Ablehnung darf
      // keinen zweiten Termin erzeugen. Dieselbe Antwort kann doppelt
      // zugestellt werden (P2P-Resend bei Reconnect, zwei Flush-Pfade über
      // dasselbe pending-Storage: use-calendar-sync-outbox.ts und
      // use-p2p-handlers.ts flushPendingCalendar). Nur 'pending' verarbeiten.
      if (!entry || entry.status !== 'pending') return;
      if (detail.approved) {
        // 154i — Variante A: ein Vorschlag = ein Termin. Hat schon ein anderer
        // Verwalter aus demselben Absenden (gleiche proposalGroupId) angenommen,
        // erzeugt diese zweite Annahme KEINEN zweiten Termin — der Vorschlag
        // gilt als erledigt, der zweite Verwalter sieht nur den bestehenden
        // Termin. (Alt-Einträge ohne groupId: kein Bündeln, Verhalten wie bisher.)
        const siblingApproved = entry.proposalGroupId
          ? outbox.some((o) =>
              o.proposalGroupId === entry.proposalGroupId &&
              o.proposalId !== entry.proposalId &&
              o.status === 'approved')
          : false;
        const me = loadIdentity();
        if (me && !siblingApproved) {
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
            organizerDeviceId: detail.parentDeviceId,
            invitees: [{
              deviceId: detail.parentDeviceId,
              displayName: detail.parentName || detail.parentDeviceId,
              status: 'accepted',
            }],
          });
          setEvents((prev) => [...prev, newEvent]);
          scheduleSWReminder(newEvent);
          broadcastEventUpsert(newEvent, 'add');
        }
        setProposalOutboxStatus(detail.proposalId, 'approved');
      } else {
        setProposalOutboxStatus(detail.proposalId, 'declined', detail.declineNote);
      }
    };
    window.addEventListener('aregoland-receive-calendar-proposal-response', handler);
    return () => window.removeEventListener('aregoland-receive-calendar-proposal-response', handler);
  }, []);

  const deleteEvent = useCallback((id: string, opts?: { scope?: RecurrenceScope; instanceDate?: string }) => {
    const scope: RecurrenceScope = opts?.scope ?? 'all';
    if (scope !== 'all' && opts?.instanceDate) {
      setEvents((prev) => {
        const idx = prev.findIndex((e) => e.id === id);
        if (idx < 0) return prev;
        const master = prev[idx];
        const next = [...prev];
        if (scope === 'one') {
          const exdates = Array.from(new Set([...(master.exdates ?? []), opts.instanceDate!]));
          next[idx] = stampUpdatedAt({ ...master, exdates });
        } else if (scope === 'future') {
          const truncated = truncateRRuleBefore(master.rrule ?? '', opts.instanceDate!);
          next[idx] = stampUpdatedAt({ ...master, rrule: truncated });
          cancelReminder(master.id).then(() => scheduleSWReminder(next[idx])).catch(() => {});
        }
        // 1079: partielles Löschen ist tatsächlich ein Master-Update.
        broadcastEventUpsert(next[idx], 'update');
        return next;
      });
      setDetailEvent(null);
      setDetailInstanceDate(null);
      return;
    }
    const myDeviceId = loadIdentity()?.deviceId;
    let removedInviteeIds: string[] = [];
    let organizerId: string | undefined;
    setEvents((prev) => {
      const target = prev.find((e) => e.id === id);
      if (target) {
        organizerId = target.organizerDeviceId;
        removedInviteeIds = (target.invitees ?? [])
          .map((i) => i.deviceId)
          .filter((iid) => iid !== myDeviceId);
      }
      return prev.filter((e) => e.id !== id);
    });
    cancelReminder(id);
    broadcastEventRemove(id);
    // 142b/817h: Eingeladene über die Löschung informieren. Statt still zu löschen
    // bekommt der Empfänger den Behalten/Löschen-Banner (origin 'deleted').
    if (myDeviceId && removedInviteeIds.length > 0) {
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
        detail: {
          eventId: id,
          inviteeDeviceIds: removedInviteeIds,
          origin: 'deleted',
          senderDeviceId: organizerId ?? myDeviceId,
          deletedAt: new Date().toISOString(),
        },
      }));
    }
    setDetailEvent(null);
    setDetailInstanceDate(null);
  }, []);

  const saveBirthdayEntry = useCallback((bd: CalendarBirthday) => {
    const stamped = stampUpdatedAt(bd);
    let wasUpdate = false;
    setBirthdays((prev) => {
      const exists = prev.findIndex((b) => b.id === stamped.id);
      wasUpdate = exists >= 0;
      const next = wasUpdate
        ? [...prev.slice(0, exists), stamped, ...prev.slice(exists + 1)]
        : [...prev, stamped];
      saveBirthdays(next);
      return next;
    });
    // Re-schedule SW reminders for this birthday's next occurrence.
    cancelBirthdayReminder(stamped.id).then(() => scheduleBirthdayReminder(stamped)).catch(() => {});
    broadcastBirthdayUpsert(stamped, wasUpdate ? 'update' : 'add');
  }, []);

  const saveBirthdayBatch = useCallback((bds: CalendarBirthday[]) => {
    let added: CalendarBirthday[] = [];
    setBirthdays((prev) => {
      const existingIds = new Set(prev.map(b => b.id));
      const newOnes = bds.filter(b => !existingIds.has(b.id));
      // Also skip duplicates by contactId
      const existingContactIds = new Set(prev.filter(b => b.contactId).map(b => b.contactId));
      const filtered = newOnes
        .filter(b => !b.contactId || !existingContactIds.has(b.contactId))
        .map(b => stampUpdatedAt(b));
      added = filtered;
      const next = [...prev, ...filtered];
      saveBirthdays(next);
      return next;
    });
    for (const bd of added) {
      scheduleBirthdayReminder(bd).catch(() => {});
      broadcastBirthdayUpsert(bd, 'add');
    }
  }, []);

  const deleteBirthday = useCallback((id: string) => {
    setBirthdays((prev) => {
      const next = prev.filter((b) => b.id !== id);
      saveBirthdays(next);
      return next;
    });
    cancelBirthdayReminder(id).catch(() => {});
    broadcastBirthdayRemove(id);
  }, []);

  // Wrap setTimeBlocks/saveTimeBlocks so SW reminders are reconciled.
  // Cancel reminders for removed blocks, then re-schedule for the new full set.
  const persistTimeBlocks = useCallback((next: TimeBlock[]) => {
    const prev = timeBlocks;
    const prevById = new Map(prev.map((b) => [b.id, b] as const));
    const nextIds = new Set(next.map((b) => b.id));
    const removed = prev.map((b) => b.id).filter((id) => !nextIds.has(id));
    // 1079: nur tatsächlich geänderte / neue Blöcke stempeln + broadcasten,
    // damit Last-Write-Wins auf anderen Geräten greift ohne unnötigen Traffic.
    const stamped = next.map((b) => {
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

  const navigate = (dir: -1 | 1) => {
    const d = new Date(selectedDate);
    if (view === "month") {
      d.setMonth(d.getMonth() + dir);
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

  // ── 1085: Drag & Drop für Termine im Zeitraster ────────────────────────────
  // Long-Press-Activation (Touch + Desktop einheitlich) — Klick auf die Pille bleibt
  // erhalten, Drag startet erst nach 250 ms gehaltenem Druck.
  const eventDragActivation = { delay: 250, tolerance: 5 };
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
    const dragData = e.active.data as { eventId?: string; instanceDate?: string } | undefined;
    const overData = e.over?.data as { dateStr?: string; windowStartMin?: number; windowEndMin?: number } | undefined;
    setDragOverDate(null);
    setDragHoverSlot(null);
    if (!dragData?.eventId || !dragData.instanceDate || !overData?.dateStr || !e.over) return;
    const slot = computeSnappedSlot(e.pointer.y, { top: e.over.rect.top, height: e.over.rect.height }, overData);
    const newDate = overData.dateStr;
    const newStartTime = formatMinuteOfDay(slot.startMin);
    const master = events.find((ev) => ev.id === dragData.eventId);
    if (!master) return;
    // No-op-Schutz: gleiche Position → nichts tun. Gilt auch für Serien (Master wie
    // Instanz teilen Master-startTime, die Instanz hängt am instanceDate). Ohne diesen
    // Schutz würde der Drop einer Serien-Instanz auf denselben Slot identisch neu
    // schreiben, an Eingeladene broadcasten und Erinnerungen neu planen (Befund 159c).
    if (newDate === dragData.instanceDate && newStartTime === master.startTime) return;
    // Bei Recurrence-Instanz mit abweichendem Klick-Datum: Scope-Dialog.
    const isSeriesInstance = !!(master.rrule && dragData.instanceDate !== master.date);
    if (isSeriesInstance) {
      setPendingDragMove({
        masterEvent: master,
        instanceDate: dragData.instanceDate,
        newDate,
        newStartTime,
      });
      return;
    }
    // Direkt: non-recurring oder Master-Klick → All-Scope.
    addOrUpdateEvent({ ...master, date: newDate, startTime: newStartTime });
  }, [events, addOrUpdateEvent]);

  /** 1085 — Scope-Wahl nach Drag-Drop einer Recurrence-Instanz. Spiegelt den Edit-Pfad. */
  const applyDragMoveWithScope = (scope: RecurrenceScope) => {
    if (!pendingDragMove) return;
    const { masterEvent, instanceDate, newDate, newStartTime } = pendingDragMove;
    if (scope === 'all') {
      // Master-Datum bleibt — nur startTime ändert sich. Datum-Änderung würde die ganze Serie verschieben.
      addOrUpdateEvent({ ...masterEvent, startTime: newStartTime });
    } else {
      // 'one' oder 'future': addOrUpdateEvent splittet via opts; date wird auf newDate gesetzt.
      const eventForSave: CalendarEvent = {
        ...masterEvent,
        date: newDate,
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
          ...(isChild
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
                { id: "timeblocks", label: t('calendar.menu.timeblocks'), icon: Timer, separatorBefore: true, onClick: () => setShowBlockEditor(true) },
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

      {/* 1190 — Eltern-Banner: pending Kind-Vorschläge */}
      {!isChild && proposalInbox.filter((p) => !p.resolved).length > 0 && (
        <button
          onClick={() => setShowProposalInbox(true)}
          className="w-full flex items-center justify-between px-4 py-2.5 bg-icon-pink-soft hover:bg-icon-pink-soft border-b border-icon-pink/30 text-icon-pink transition-colors"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <Inbox size={16} />
            {t('calendar.proposal.bannerLabel', { count: proposalInbox.filter((p) => !p.resolved).length })}
          </span>
          <span className="min-w-[20px] h-5 bg-icon-pink-solid text-white text-[11px] font-bold rounded-full flex items-center justify-center px-1.5">
            {proposalInbox.filter((p) => !p.resolved).length}
          </span>
        </button>
      )}

      {/* Expandable search bar */}
      <AnimatePresence>
        {calSearchOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-line bg-background">
            {hasActiveSearchFilters && (
              <div className="px-4 pt-2.5 flex flex-wrap gap-1.5">
                {(searchDateFrom || searchDateTo) && (
                  <button
                    onClick={() => { setSearchDateFrom(""); setSearchDateTo(""); }}
                    className="inline-flex items-center gap-1 bg-accent-soft text-accent text-[11px] font-medium px-2 py-1 rounded-full hover:bg-accent-soft transition-colors"
                  >
                    {`${t('calendar.searchFilterDate')}: ${searchDateFrom || '…'} – ${searchDateTo || '…'}`}
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
                {searchLabels.map((id) => {
                  const lbl = searchLabelsList.find((l) => l.id === id);
                  if (!lbl) return null;
                  return (
                    <button
                      key={`pill-label-${id}`}
                      onClick={() => setSearchLabels((prev) => prev.filter((x) => x !== id))}
                      className="inline-flex items-center gap-1 bg-accent-soft text-accent text-[11px] font-medium px-2 py-1 rounded-full hover:bg-accent-soft transition-colors"
                    >
                      {`${t('calendar.searchFilterLabel')}: ${lbl.name}`}
                      <X size={11} aria-hidden="true" />
                    </button>
                  );
                })}
                {searchInvitees.map((id) => {
                  const c = searchContactsList.find((sc) => sc.deviceId === id);
                  if (!c) return null;
                  return (
                    <button
                      key={`pill-inv-${id}`}
                      onClick={() => setSearchInvitees((prev) => prev.filter((x) => x !== id))}
                      className="inline-flex items-center gap-1 bg-accent-soft text-accent text-[11px] font-medium px-2 py-1 rounded-full hover:bg-accent-soft transition-colors"
                    >
                      {`${t('calendar.searchFilterInvitee')}: ${pickerName(c.deviceId, c.displayName)}`}
                      <X size={11} aria-hidden="true" />
                    </button>
                  );
                })}
                <button
                  onClick={resetSearchFilters}
                  className="inline-flex items-center gap-1 text-[11px] text-fg-muted hover:text-fg px-2 py-1 transition-colors"
                >
                  {t('calendar.searchFilterClearAll')}
                </button>
              </div>
            )}
            <div className="px-4 py-2.5 relative">
              <Search size={16} className="absolute start-7 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
              <input aria-label={t('calendar.searchPlaceholder')}
                ref={calSearchRef}
                type="text"
                value={calSearchQuery}
                onChange={e => setCalSearchQuery(e.target.value)}
                placeholder={t('calendar.searchPlaceholder')}
                className="w-full bg-surface border border-line rounded-xl ps-9 pe-16 py-2.5 text-sm text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent transition-all"
              />
              <button
                onClick={() => setCalSearchFiltersOpen((v) => !v)}
                aria-label={t('calendar.searchFiltersToggle')}
                className={`absolute end-14 top-1/2 -translate-y-1/2 transition-colors ${calSearchFiltersOpen || hasActiveSearchFilters ? "text-accent" : "text-fg-muted hover:text-fg"}`}
              >
                <ListFilter size={16} aria-hidden="true" />
              </button>
              <button
                onClick={() => { setCalSearchOpen(false); setCalSearchQuery(""); resetSearchFilters(); setCalSearchFiltersOpen(false); }}
                aria-label={t('common.close')}
                className="absolute end-7 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg transition-colors"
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
                      <div className="flex items-center gap-2">
                        <input
                          type="date"
                          value={searchDateFrom}
                          onChange={(e) => setSearchDateFrom(e.target.value)}
                          className="flex-1 bg-surface border border-line rounded-lg px-2 py-1.5 text-xs text-fg focus:outline-none focus:border-accent"
                          aria-label={t('calendar.searchFilterDateFrom')}
                        />
                        <span className="text-xs text-fg-muted">–</span>
                        <input
                          type="date"
                          value={searchDateTo}
                          onChange={(e) => setSearchDateTo(e.target.value)}
                          className="flex-1 bg-surface border border-line rounded-lg px-2 py-1.5 text-xs text-fg focus:outline-none focus:border-accent"
                          aria-label={t('calendar.searchFilterDateTo')}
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
                                className={`text-[11px] px-2 py-1 rounded-full border transition-colors ${
                                  active
                                    ? "bg-accent-soft border-accent/50 text-accent"
                                    : "bg-surface border-line text-fg-muted hover:text-fg"
                                }`}
                              >
                                <span className="inline-block w-2 h-2 rounded-full me-1.5 align-middle" style={{ backgroundColor: lbl.color }} />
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
                                className={`text-[11px] px-2 py-1 rounded-full border transition-colors ${
                                  active
                                    ? "bg-accent-soft border-accent/50 text-accent"
                                    : "bg-surface border-line text-fg-muted hover:text-fg"
                                }`}
                              >
                                {pickerName(c.deviceId, c.displayName)}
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
            {/* 555e: Krisen-Suchanfrage → Notfall-Hilfe statt Treffer. */}
            {isCrisisQuery(calSearchQuery) && (
              <div className="px-4 pb-3">
                <CrisisHelpCard />
              </div>
            )}
            {/* Search results */}
            {!isCrisisQuery(calSearchQuery) && (calSearchQuery.trim() || hasActiveSearchFilters) && (
              <div className="px-4 pb-3 max-h-64 overflow-y-auto space-y-1.5">
                {searchResults.length === 0 ? (
                  <p className="text-xs text-fg-muted text-center py-3">{t('calendar.noSearchResults')}</p>
                ) : (
                  searchResults.map(ev => {
                    const [y, m, d] = ev.date.split("-").map(Number);
                    return (
                      <button key={ev.id}
                        onClick={() => {
                          setSelectedDate(new Date(y, m - 1, d));
                          switchToDayView(new Date(y, m - 1, d));
                          setCalSearchOpen(false);
                          setCalSearchQuery("");
                          resetSearchFilters();
                          setCalSearchFiltersOpen(false);
                        }}
                        className="w-full flex items-center gap-3 p-2.5 bg-surface rounded-xl hover:bg-surface transition-colors text-start">
                        <div className={`w-2 h-8 rounded-full ${colorBgClass(ev.color)} shrink-0`} style={colorStyle(ev.color)} />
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

      {/* View Toggle + Navigation (combined row).
          1356: Pills bringen 44 px Touch-Hoehe ueber `<Button size="sm">`.
          #35: `flex-wrap` — auf schmalen Handys rutscht die Navigations-Gruppe
          (Heute + Pfeile + Datum) als Ganzes in eine zweite Zeile statt rechts
          abgeschnitten zu werden. */}
      {/* Nach Funktion gruppiert (653f): links EIN verbundener Segment-Umschalter
          (Ansicht wählen), rechts die Datums-Steuerung — per `justify-between`
          an die beiden Ränder gebunden. Segmente sind flach/eckig mit nur
          dezenter Außen-Rundung (`rounded-md`), min-h-[44px] hält das Touch-Ziel
          EAA-konform. Auf sehr schmalen Handys bricht die Zeile per `flex-wrap`
          sauber um, statt rechts abgeschnitten zu werden. */}
      <div className="px-1 pt-2 pb-2 flex flex-wrap items-center justify-between gap-1 bg-background">
        {/* Segment-Umschalter (links): Monat / Tage / Alltag als EIN verbundener
            Block — geteilte Umrandung + dünne Trenner (`divide-x`), aktives Segment
            per `bg-accent` hervorgehoben. Genau eine Ansicht aktiv. Dezente
            Außen-Rundung (`rounded-md`), Enden per `rounded-s/e-md`; kein
            `overflow-hidden`, damit das Tage-Einstellungs-Menü ausklappen kann. */}
        <div className="inline-flex items-stretch rounded-md border border-line divide-x divide-line">
        {/* Monat — erstes Segment (linke Ecken gerundet) */}
        <button
          type="button"
          onClick={() => { setView("month"); setShowDaysTabMenu(false); setShowYearPicker(false); }}
          aria-pressed={view === "month"}
          className={`relative inline-flex items-center justify-center min-h-[44px] px-1.5 rounded-s-md text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${view === "month" ? "bg-accent text-accent-fg" : "text-fg hover:bg-fg/10"}`}
        >
          {t('calendar.month')}
        </button>

        {/* Tage — Doppel-Tipp: erster Tipp wechselt Ansicht, zweiter klappt die
            Ansichts-Einstellungen darunter auf (der Aufklapper selbst ist im
            Tage-Modus immer sichtbar, siehe unten — der Doppel-Tipp ist nur der
            schnelle zweite Weg, nicht mehr der einzige).
            Mittleres Segment (keine Ecken-Rundung). `flex`, damit der Knopf die volle
            Segment-Höhe füllt und der Trenner durchgeht. */}
        <div className="relative flex">
          <button
            type="button"
            aria-pressed={view === "days"}
            aria-expanded={view === "days" ? showDaysTabMenu : undefined}
            onClick={() => {
              if (view !== "days") {
                setView("days");
                setShowDaysTabMenu(false);
              } else {
                setShowDaysTabMenu(!showDaysTabMenu);
              }
            }}
            className={`relative inline-flex items-center justify-center gap-1 min-h-[44px] px-1.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${view === "days" ? "bg-accent text-accent-fg" : "text-fg hover:bg-fg/10"}`}
          >
            {t('calendar.days')}
            {view === "days" && <Settings size={12} aria-hidden="true" />}
          </button>

        </div>

        {/* Alltag — letztes Segment (rechte Ecken gerundet) */}
        <button
          type="button"
          aria-pressed={view === "alltag"}
          onClick={() => { setView("alltag"); setShowDaysTabMenu(false); setShowYearPicker(false); }}
          className={`relative inline-flex items-center justify-center min-h-[44px] px-1.5 rounded-e-md text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${view === "alltag" ? "bg-accent text-accent-fg" : "text-fg hover:bg-fg/10"}`}
        >
          {t('calendar.alltag')}
        </button>
        </div>

        {/* Datums-Steuerung (rechts) — per `justify-between` am äußeren Container an den
            rechten Rand gebunden, optisch getrennt vom Ansicht-Umschalter links. „Heute"
            ist eine flache Pille (Umrandung, Höhe, Typo wie die Segmente); Datum in gleicher
            Typo; Pfeile flach ohne Ballon (NAV_ARROW_CLS). Springt im aktiven Tab auf heute. */}
        <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={goToday}
          aria-label={t('calendar.today')}
          className="relative shrink-0 inline-flex items-center justify-center min-h-[44px] rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-xs font-semibold whitespace-nowrap border border-line text-fg hover:bg-fg/10 transition-colors">
            {t('calendar.today')}
          </span>
        </button>

        {/* Navigations-Anzeige — Monat: Pfeile + Monat/Jahr; Tage: Pfeile + Anker-Datum;
            Alltag: Pfeile + Wochentag/Tag/Monat (1112). 1356: 44×44 Icon-Knoepfe. */}
        {view === "month" && (
          <>
            <button type="button" className={NAV_ARROW_CLS} onClick={() => navigate(-1)} aria-label={t('common.previous', { defaultValue: 'Vorheriger' })}>
              <ChevronLeft className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
            <span className="text-xs font-bold text-fg-muted whitespace-nowrap">
              {MONTHS[selectedDate.getMonth()]}{' '}
              <button onClick={() => setShowYearPicker(!showYearPicker)} className="inline text-xs font-bold text-accent hover:text-accent transition-colors">
                {selectedDate.getFullYear()}
              </button>
            </span>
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
                return `${t('calendar.daysFrom')} ${first.getDate()}. ${MONTHS[first.getMonth()].slice(0, 3)}.`;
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
              onClick={() => {
                const d = parseDate(alltagDay);
                d.setDate(d.getDate() - 1);
                setAlltagDay(toDateStr(d));
              }}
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
              onClick={() => {
                const d = parseDate(alltagDay);
                d.setDate(d.getDate() + 1);
                setAlltagDay(toDateStr(d));
              }}
            >
              <ChevronRight className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
          </>
        )}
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
                          const newDate = y === currentYear
                            ? new Date(y, new Date().getMonth(), 1)
                            : new Date(y, 0, 1);
                          setSelectedDate(newDate);
                          setShowYearPicker(false);
                        }}
                        className={`h-11 px-1 rounded-lg text-xs font-bold flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          y === selectedYear
                            ? "bg-accent text-accent-fg"
                            : y === currentYear
                              ? "bg-surface-2 text-accent ring-1 ring-accent"
                              : "bg-surface-2 text-fg-muted hover:bg-surface-2"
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
      {conflicts.length > 0 && (
        <Button
          size="sm"
          onClick={() => setShowConflictModal(true)}
          className="mx-4 mb-2 justify-between bg-danger-soft border border-danger/30 text-danger hover:bg-danger-soft focus-visible:ring-danger"
        >
          <span className="text-xs font-bold flex items-center gap-2">
            <AlertTriangle size={14} aria-hidden="true" />
            {t('calendar.conflictPill', { count: conflicts.length })}
          </span>
          <ChevronRight className="rtl-mirror" size={14} aria-hidden="true" />
        </Button>
      )}

      {/* Content */}
      {view === "alltag" ? (
        <DayView
          onOpenEvent={openDetail}
          day={alltagDay}
          miniChatDeepLink={miniChatDeepLink}
          onMiniChatDeepLinkConsumed={onMiniChatDeepLinkConsumed}
          onOpenContainerChat={onOpenContainerChat}
          onOpenSpaceTasks={onOpenSpaceTasks}
          onCreateTask={() => openNewTaskForm()}
          onCreateEvent={() => openNewEventForm()}
          onCreateList={() => openNewListForm()}
          openTaskId={pendingOpenTaskId}
          onOpenTaskConsumed={() => setPendingOpenTaskId(null)}
          openListId={pendingOpenListId}
          onOpenListConsumed={() => setPendingOpenListId(null)}
        />
      ) : view === "days" ? (
        // 648: px-2 gibt links wie rechts denselben schmalen Rand; das Tage-Raster füllt
        // die Fensterbreite symmetrisch. Die Stunden-Labels liegen als Overlay über der
        // linken Kante (kein reservierter Gutter-Platz), darum sitzen die Spalten links
        // so eng am Rand wie rechts.
        <div className="flex-1 min-h-0 px-2 pb-4 flex flex-col">
          {/* 1085 — Zieh-Fläche für Termin-Verschiebung im Zeitraster */}
          <DragArea
            activation={eventDragActivation}
            onDragStart={handleEventDragStart}
            onDragMove={handleEventDragMove}
            onDragEnd={handleEventDragEnd}
            onDragCancel={() => { setDragOverDate(null); setDragHoverSlot(null); }}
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
                if (isChild) {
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
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
          <MonthView
            date={selectedDate}
            todayStr={todayStr}
            eventsMap={eventsMap}
            birthdaysMap={birthdaysMap}
            onSelectDate={(d) => switchToDayView(d)}
            onSelectBirthday={(bd) => setBirthdayManager({ defaultOpenId: bd.id })}
          />
        </div>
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
            onSave={addOrUpdateEvent}
            onClose={() => { setShowForm(false); setEditingEvent(null); setEditingInstanceDate(null); setFormDefaultStartTime(undefined); setFormDefaultDate(undefined); setFormDefaultInvitees(undefined); setDuplicating(false); }}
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
        const contacts: ContactPickerEntry[] = loadContacts().map((c) => ({
          deviceId: c.deviceId,
          displayName: pickerName(c.deviceId, c.displayName),
        }));
        const today = toDateStr(new Date());
        const defaultDue = alltagDay && alltagDay !== today ? alltagDay : undefined;
        return (
          <TaskEditorModal
            initial={null}
            defaultDueDate={defaultDue}
            defaultInvitedMemberIds={taskDefaultMembers}
            lists={lists}
            timeBlocks={timeBlocks}
            myDeviceId={myDeviceId}
            contacts={contacts}
            allTasks={allTasks}
            calendarEvents={events}
            onCreateBlockerTask={handleCreateBlockerTask}
            onSave={(patch) => { handleCreateTask(patch); setShowNewTask(false); setTaskDefaultMembers(undefined); }}
            onClose={() => { setShowNewTask(false); setTaskDefaultMembers(undefined); }}
          />
        );
      })()}

      {/* Neue Liste — direkte Erstellungs-Maske (Forgejo #53) */}
      {showNewList && (() => {
        const identity = loadIdentity();
        const myDeviceId = identity?.deviceId ?? "";
        const contacts: ContactPickerEntry[] = loadContacts().map((c) => ({
          deviceId: c.deviceId,
          displayName: pickerName(c.deviceId, c.displayName),
        }));
        return (
          <TaskListEditorModal
            initial={null}
            defaultInvitedMemberIds={listDefaultMembers}
            myDeviceId={myDeviceId}
            contacts={contacts}
            onSave={(patch) => { handleCreateList(patch); setShowNewList(false); setListDefaultMembers(undefined); }}
            onClose={() => { setShowNewList(false); setListDefaultMembers(undefined); }}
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
        {showBlockEditor && (
          <TimeBlockEditor
            blocks={timeBlocks}
            onSave={persistTimeBlocks}
            onClose={() => setShowBlockEditor(false)}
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
              peerName: request.requesterName,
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
              peerName: entry.recipientName,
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

      {/* 1080a — Kalender-Prioritäten */}
      {showCalendarPriorities && (
        <CalendarPrioritiesModal
          layers={layers}
          subscriptions={subscriptions}
          onClose={() => setShowCalendarPriorities(false)}
        />
      )}

      {/* Konflikt-Management Modal (Welle D / 1080b) */}
      <AnimatePresence>
        {showConflictModal && (
          <ConflictModal
            conflicts={conflicts}
            altProposals={altProposals.filter((p) => !p.resolved)}
            onAccept={(c) => dismissConflict(c)}
            onIgnore={(c) => dismissConflict(c)}
            onDecline={(c, target) => {
              const myDeviceId = loadIdentity()?.deviceId;
              const ev = target;
              // Eingeladenes Event (anderer Organizer) → RSVP=declined
              if (ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId) {
                updateRsvp(ev.id, 'declined');
                setInvitations(loadInvitations());
                window.dispatchEvent(new CustomEvent('aregoland-send-calendar-rsvp', {
                  detail: { eventId: ev.id, organizerDeviceId: ev.organizerDeviceId, status: 'declined' },
                }));
              } else if (ev.invitees && ev.invitees.length > 0) {
                // Eigener Termin mit Eingeladenen → decline-Pakettyp an alle Eingeladenen
                for (const inv of ev.invitees) {
                  if (myDeviceId && inv.deviceId !== myDeviceId) {
                    window.dispatchEvent(new CustomEvent('aregoland-send-event-alternative-proposal', {
                      detail: {
                        targetDeviceId: inv.deviceId,
                        eventId: ev.id,
                        proposalId: generateId(),
                        kind: 'decline',
                        note: undefined,
                      },
                    }));
                  }
                }
              }
              dismissConflict(c);
            }}
            onPropose={(c, target, alt) => {
              const myDeviceId = loadIdentity()?.deviceId;
              const ev = target;
              const targetDeviceId = (ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId)
                ? ev.organizerDeviceId
                : (ev.invitees ?? []).map((i) => i.deviceId).find((id) => id !== myDeviceId);
              if (targetDeviceId) {
                window.dispatchEvent(new CustomEvent('aregoland-send-event-alternative-proposal', {
                  detail: {
                    targetDeviceId,
                    eventId: ev.id,
                    proposalId: generateId(),
                    kind: 'counter',
                    counterDate: alt.date,
                    counterStartTime: alt.startTime,
                    counterDurationMinutes: alt.durationMinutes,
                    note: alt.note,
                  },
                }));
              }
              dismissConflict(c);
            }}
            onApplyIncomingAlt={(prop) => {
              // Organizer-Seite: Vorschlag eines Empfängers übernehmen → eigenen Termin verschieben.
              if (prop.kind !== 'counter' || !prop.counterDate || !prop.counterStartTime) {
                resolveAlternativeProposal(prop.proposalId);
                return;
              }
              setEvents((prev) => {
                const idx = prev.findIndex((e) => e.id === prop.eventId);
                if (idx < 0) return prev;
                const updated: CalendarEvent = stampUpdatedAt({
                  ...prev[idx],
                  date: prop.counterDate!,
                  startTime: prop.counterStartTime!,
                  ...(prop.counterDurationMinutes
                    ? { duration: 'custom' as const, customDurationMinutes: prop.counterDurationMinutes }
                    : {}),
                });
                const next = [...prev];
                next[idx] = updated;
                broadcastEventUpsert(updated, 'update');
                scheduleSWReminder(updated);
                return next;
              });
              resolveAlternativeProposal(prop.proposalId);
            }}
            onDismissIncomingAlt={(prop) => resolveAlternativeProposal(prop.proposalId)}
            onClose={() => setShowConflictModal(false)}
          />
        )}
      </AnimatePresence>

      {/* Event Detail Modal */}
      <AnimatePresence>
        {detailEvent && (
          <EventDetailModal
            event={detailEvent}
            instanceDate={detailInstanceDate}
            onClose={() => { setDetailEvent(null); setDetailInstanceDate(null); }}
            onEdit={() => {
              setEditingEvent(detailEvent);
              setDuplicating(false);
              setEditingInstanceDate(detailInstanceDate);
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
            onRsvp={(eventId, status) => {
              updateRsvp(eventId, status);
              setInvitations(loadInvitations());
              // RSVP an den Organizer zurueckschicken — App.tsx hört auf das CustomEvent
              const organizerDeviceId = detailEvent?.organizerDeviceId;
              if (organizerDeviceId) {
                window.dispatchEvent(new CustomEvent('aregoland-send-calendar-rsvp', {
                  detail: { eventId, organizerDeviceId, status },
                }));
              }
              setDetailEvent(null);
              setDetailInstanceDate(null);
            }}
            onKeepRevoked={(eventId) => {
              keepRevokedInvitation(eventId);
              setInvitations(loadInvitations());
              setEvents(loadEvents());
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
function sortMonthCellEvents(evs: CalendarEvent[]): CalendarEvent[] {
  return [...evs].sort((a, b) => {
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
  eventsMap: Map<string, CalendarEvent[]>;
  birthdaysMap: Map<string, CalendarBirthday[]>;
  onSelectDate: (d: Date) => void;
  onSelectBirthday: (bd: CalendarBirthday) => void;
}) {
  const { t } = useTranslation();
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
        <div key={ri} ref={ri === 0 ? rowRef : undefined} className="grid grid-cols-7 gap-px flex-1">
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
            return (
              <button
                key={ci}
                onClick={() => onSelectDate(cell)}
                className={`flex flex-col items-stretch p-0.5 rounded-lg transition-colors relative ${
                  isToday ? "bg-accent-soft ring-1 ring-accent"
                    : hasBirthday ? "bg-icon-pink-soft" : "hover:bg-surface"
                }`}
              >
                <span className={`text-[11px] font-bold text-center mb-0.5 ${isToday ? "text-accent" : hasBirthday ? "text-icon-pink" : "text-fg-muted"}`}>
                  {cell.getDate()}
                </span>
                <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                  {visibleBirthdays.map((bd) => {
                    const pill = birthdayPillStyle(bd.color);
                    return (
                      <div
                        key={`bd-${bd.id}`}
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); onSelectBirthday(bd); }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.stopPropagation();
                            e.preventDefault();
                            onSelectBirthday(bd);
                          }
                        }}
                        className={`${pill.className} border rounded px-1 h-4 flex items-center truncate text-[11px] leading-none font-semibold cursor-pointer hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                        style={pill.style}
                      >
                        {bd.name}
                      </div>
                    );
                  })}
                  {visible.map((ev) => {
                    const isRoomTask = isRoomTaskEventId(ev.id);
                    const isDoneTask = isDoneTaskEventId(ev.id);
                    const childParsed = parseRoomTaskChildEventId(ev.id);
                    const childName = childParsed ? getChildDisplayName(childParsed.childId) : null;
                    return (
                      <div
                        key={ev.id}
                        className={`${colorBgClass(ev.color)} rounded px-1 h-4 truncate text-[11px] leading-none font-semibold text-fg flex items-center gap-1 min-w-0 ${isDoneTask ? "opacity-60" : ""}`}
                        style={colorStyle(ev.color)}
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
                        {childParsed && (
                          <ChildAvatarPill name={childName ?? childParsed.childId} />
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
              </button>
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
  eventsMap: Map<string, CalendarEvent[]>;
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
    const dayTbs = timeBlocks?.filter((tb) => {
      if (!tb.daysOfWeek.includes(dayOfWeek)) return false;
      if (tb.exceptions?.some((ex) => ds >= ex.startDate && ds <= ex.endDate)) return false;
      return true;
    });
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
                    const age = bd.year ? (d.getFullYear() - bd.year) : null;
                    const pill = birthdayPillStyle(bd.color);
                    return (
                      <button
                        key={bd.id}
                        type="button"
                        onClick={() => onSelectBirthday(bd)}
                        className={`w-full text-start px-1.5 py-0.5 rounded text-[10px] font-semibold border truncate mb-0.5 cursor-pointer hover:brightness-125 ${pill.className}`}
                        style={pill.style}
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
                    const isRoomTask = isRoomTaskEventId(ev.id);
                    const isDoneTask = isDoneTaskEventId(ev.id);
                    const childParsed = parseRoomTaskChildEventId(ev.id);
                    const childName = childParsed ? getChildDisplayName(childParsed.childId) : null;
                    return (
                      <button
                        key={ev.id}
                        onClick={() => onSelectEvent(ev)}
                        className={`w-full text-start px-1.5 py-0.5 rounded text-[10px] font-semibold text-fg truncate ${colorBgClass(ev.color)} mb-0.5 flex items-center gap-1 min-w-0 ${isDoneTask ? "opacity-60" : ""}`}
                        style={colorStyle(ev.color)}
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
                        {childParsed && (
                          <ChildAvatarPill name={childName ?? childParsed.childId} />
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
                freeLabel={t('calendar.free')}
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

// ── Day Event List (used in Month View below grid) ───────────────────────────

function DayEventList({ events, label, onSelect }: { events: CalendarEvent[]; label: string; onSelect: (ev: CalendarEvent) => void }) {
  const { t } = useTranslation();
  if (events.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="text-xs font-bold text-fg-muted mb-2">{label}</h3>
      <div className="space-y-1.5">
        {events.map((ev) => (
          <button
            key={ev.id}
            onClick={() => onSelect(ev)}
            className="w-full flex items-center gap-3 p-3 rounded-xl bg-surface hover:bg-surface-2 transition-colors text-start"
          >
            <div className={`w-1 h-10 rounded-full ${colorBgClass(ev.color)}`} style={colorStyle(ev.color)} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-fg truncate">{ev.title}</p>
              <p className="text-xs text-fg-muted">
                {ev.duration === "allday" ? t('calendar.allDay') : `${ev.startTime} – ${addMinutesToTime(ev.startTime, durationMinutes(ev.duration, ev.customDurationMinutes))}`}
              </p>
            </div>
          </button>
        ))}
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
  if (reminder === "custom" && customMinutes) {
    const { value, unit } = fromCustomReminderMinutes(customMinutes);
    return t('calendar.customReminderValue', { value, unit: t(reminderUnitKey(unit)) });
  }
  const found = REMINDERS.find((r) => r.value === reminder);
  return found ? t(found.labelKey) : t('calendar.remNone');
}

function singleReminderLabel(
  r: EventReminder,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (r.preset === 'custom' && r.customMinutes) {
    const { value, unit } = fromCustomReminderMinutes(r.customMinutes);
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
    if (r.preset === 'custom' && r.customMinutes) {
      const { value, unit } = fromCustomReminderMinutes(r.customMinutes);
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
  if (color.startsWith("#")) return color;
  const found = COLORS.find((c) => c.id === color);
  return found ? found.id.charAt(0).toUpperCase() + found.id.slice(1) : t('calendar.color');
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
    <div className="mb-3">
      <button
        type="button"
        onClick={onToggle}
        className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-sm transition-colors ${
          isOpen ? "bg-surface-2 border border-line" : "bg-surface border border-line hover:bg-surface-2"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {colorDot && (
            <span
              className={`w-3 h-3 rounded-full shrink-0 ${colorDot.startsWith("#") ? "" : getColor(colorDot).bg}`}
              style={colorDot.startsWith("#") ? { backgroundColor: colorDot } : undefined}
            />
          )}
          <span className="text-fg-muted font-bold shrink-0">{label}</span>
          <span className="text-fg truncate">{summary}</span>
        </div>
        <ChevronDown
          size={16}
          className={`text-fg-muted shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="pt-3 px-1">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Event Form Modal ─────────────────────────────────────────────────────────

function EventFormModal({
  initial, instanceDate, defaultDate, defaultStartTime, defaultInviteeIds, onSave, onClose, timeBlocks, onUpdateTimeBlocks, isDuplicate,
}: {
  initial: CalendarEvent | null;
  instanceDate?: string | null;
  defaultDate: string;
  defaultStartTime?: string;
  /** Vorbelegte Eingeladene beim NEU-Anlegen (z.B. Kreis-Mitglieder) — abwählbar. */
  defaultInviteeIds?: string[];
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
  const isSeriesInstance = !!(initial?.rrule && instanceDate && instanceDate !== initial.date);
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
  const [startTime, setStartTime] = useState(initial?.startTime ?? defaultStartTime ?? "09:00");
  const [duration, setDuration] = useState<CalendarEvent["duration"]>(initial?.duration ?? defaults.duration);
  const [customDurationMinutes, setCustomDurationMinutes] = useState<number>(initial?.customDurationMinutes ?? 60);
  const [customEndTimeInput, setCustomEndTimeInput] = useState<string>(() =>
    initial?.duration === "custom" && initial.customDurationMinutes
      ? addMinutesToTime(initial.startTime, initial.customDurationMinutes)
      : ""
  );
  const [showEndDropdown, setShowEndDropdown] = useState(false);
  const endDropdownRef = useRef<HTMLDivElement>(null);
  // Nutzer-eigene Dauer-Werte (Support #73) — lokal je Nutzer gespeichert.
  const [durationPresets, setDurationPresets] = useState<number[]>(() => loadDurationPresets());
  const [newDurationInput, setNewDurationInput] = useState<string>("");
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
  // Neue Termine: „Privat" standardmäßig AN (App-Default, Aufgabe 484).
  // Bearbeiten: gespeicherten Wert bewahren (Bestand ohne Flag = false).
  const [shielded, setShielded] = useState<boolean>(initial ? (initial.shielded ?? false) : true);
  // Privacy-Shield Voll (1179) — Whitelist berechtigter Empfänger.
  // `undefined` (Bestand) = Lite-Verhalten (lokal, kein Versand).
  // `[]`           = blocked-only an alle Eingeladenen, keiner sieht Title/Ort.
  // `[id, ...]`    = Voll-Invite an Whitelist, blocked-only an Rest.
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
  const initialFreq = (() => {
    if (!initialParsed) return (defaults.recurrence ?? "none") as RecurrenceFreq | "none" | "custom";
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
  const showWeekdayPicker = recurrence === 'WEEKLY' || (recurrence === 'custom' && customRecUnit === 'weeks');

  // Labels
  const [labels, setLabels] = useState<CalendarLabel[]>(() => loadLabels());

  // Invitees
  const contacts = useMemo(() => loadContacts(), []);
  const [selectedInvitees, setSelectedInvitees] = useState<string[]>(
    initial?.invitees?.map((i) => i.deviceId) ?? defaultInviteeIds ?? []
  );
  const [showInviteePicker, setShowInviteePicker] = useState(false);

  // Accordion state — only one pill open at a time
  const [openSection, setOpenSection] = useState<PillSection | null>(null);
  const toggleSection = (section: PillSection) => {
    setOpenSection((prev) => (prev === section ? null : section));
  };

  // Close end-time dropdown on outside click
  useEffect(() => {
    if (!showEndDropdown) return;
    const handler = (e: MouseEvent) => {
      if (endDropdownRef.current && !endDropdownRef.current.contains(e.target as Node)) {
        setShowEndDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showEndDropdown]);

  // Dauer-Schnellauswahl: eingebaute + eigene Werte, sortiert & dedupliziert
  const durationOptionMins = Array.from(
    new Set([...BUILTIN_DURATION_MINUTES, ...durationPresets])
  ).sort((a, b) => a - b);
  const selectedDurationMins = duration === "allday" ? null : durationMinutes(duration, customDurationMinutes);
  const fmtDurationMins = (mins: number): string => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const parts: string[] = [];
    if (h > 0) parts.push(`${h} ${t('calendar.hourShort')}`);
    if (m > 0 || h === 0) parts.push(`${m} ${t('calendar.minShort')}`);
    return parts.join(" ");
  };
  const selectDurationMins = (mins: number) => {
    const d = minutesToDuration(mins);
    setDuration(d.duration);
    if (d.duration === "custom") setCustomDurationMinutes(mins);
    setCustomEndTimeInput("");
    setShowEndDropdown(false);
  };
  const addDurationPreset = () => {
    const v = parseInt(newDurationInput, 10);
    if (!Number.isFinite(v) || v < 1 || v > 1440) return;
    if (!BUILTIN_DURATION_MINUTES.includes(v) && !durationPresets.includes(v)) {
      const next = [...durationPresets, v].sort((a, b) => a - b);
      setDurationPresets(next);
      saveDurationPresets(next);
    }
    setNewDurationInput("");
    selectDurationMins(v);
  };
  const removeDurationPreset = (mins: number) => {
    const next = durationPresets.filter((n) => n !== mins);
    setDurationPresets(next);
    saveDurationPresets(next);
  };

  // Defaults saved flash
  const [showDefaultsSaved, setShowDefaultsSaved] = useState(false);

  // Zeitblock overlap detection (Weg A)
  const [dismissedTbHints, setDismissedTbHints] = useState<Set<string>>(new Set());
  const overlappingBlocks = useMemo(() => {
    if (!timeBlocks || timeBlocks.length === 0 || !date || !startTime) return [];
    const eventDate = new Date(date);
    // 0=Mon..6=Sun mapping (JS: 0=Sun..6=Sat → shift)
    const jsDay = eventDate.getDay();
    const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;
    const allDay = duration === 'allday';
    const durationMinutes = duration === '15min' ? 15
      : duration === '30min' ? 30
      : duration === '1h' ? 60
      : duration === '2h' ? 120
      : duration === 'custom' ? customDurationMinutes
      : 60;
    // Ganztags-Termin überdeckt den vollen Tag (00:00–24:00), nicht startTime + 24h.
    const eventStart = allDay ? 0 : toMinutes(startTime);
    const eventEnd = allDay ? 24 * 60 : eventStart + durationMinutes;
    return timeBlocks.filter((tb) => {
      if (!tb.daysOfWeek.includes(dayOfWeek)) return false;
      // Check if already excepted for this date
      if (tb.exceptions?.some(ex => date >= ex.startDate && date <= ex.endDate)) return false;
      const tbStart = toMinutes(tb.startTime);
      const tbEnd = toMinutes(tb.endTime);
      return eventStart < tbEnd && eventEnd > tbStart;
    });
  }, [timeBlocks, date, startTime, duration, customDurationMinutes]);

  const handlePauseBlock = (blockId: string) => {
    if (!timeBlocks || !onUpdateTimeBlocks) return;
    const updated = timeBlocks.map(tb => {
      if (tb.id !== blockId) return tb;
      const newException: TimeBlockException = { id: `exc-${Date.now()}`, startDate: date, endDate: date };
      return { ...tb, exceptions: [...(tb.exceptions ?? []), newException] };
    });
    onUpdateTimeBlocks(updated);
    setDismissedTbHints(prev => new Set(prev).add(blockId));
  };

  const toggleInvitee = (deviceId: string) => {
    setSelectedInvitees((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  };

  const handleSaveDefaults = () => {
    const newDefaults: CalendarEventDefaults = {
      duration,
      customDurationMinutes: duration === 'custom' ? customDurationMinutes : undefined,
      reminder,
      customReminderMinutes: reminder === 'custom' ? toCustomReminderMinutes(customReminderValue, customReminderUnit) : undefined,
      recurrence: recurrence === 'custom' ? 'none' : recurrence,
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
    if (existing) {
      // Update color of existing label
      const stamped = stampUpdatedAt({ ...existing, color });
      const updated = labels.map((l) => l.id === existing.id ? stamped : l);
      setLabels(updated);
      saveLabels(updated);
      broadcastLabelUpsert(stamped, 'update');
    } else {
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

  // Pflichtfelder: Titel, Datum, Start-Uhrzeit. Ohne Datum würde der Termin angelegt,
  // aber nirgends im Kalender auftauchen (309a / Audit 140) → wie Datenverlust.
  const canSave = title.trim().length > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && /^\d{2}:\d{2}$/.test(startTime);

  const handleSave = () => {
    if (!canSave) return;
    let rrule: string | undefined;
    // BYDAY nur bei WEEKLY-Wiederholung; in kanonischer Mo-erst-Reihenfolge + dedupliziert.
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
    const finalPriority: 'fixed' | 'flexible' = (!priorityTouched && overlappingBlocks.some((b) => blockTypeLocksPriority(effectiveBlockType(b))))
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
      shielded,
      // Privacy-Shield Voll (1179) — nur persistieren wenn shielded aktiv ist;
      // sonst stale-Whitelists am ungeschützten Termin vermeiden.
      shieldedRecipients: shielded ? shieldedRecipients : undefined,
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
              onClick={() => { setRecurrenceScope('one'); if (instanceDate) setDate(instanceDate); }}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeOne')}
            </button>
            <button
              onClick={() => { setRecurrenceScope('future'); if (instanceDate) setDate(instanceDate); }}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeFuture')}
            </button>
            <button
              onClick={() => { setRecurrenceScope('all'); if (initial?.date) setDate(initial.date); }}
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
        <input aria-label={t('calendar.eventTitle')}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('calendar.eventTitle')}
          autoFocus
          className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent mb-4"
        />

        {/* Date + Time + Bis (End) */}
        <div className="grid grid-cols-3 gap-2 mb-4">
          <div>
            <label className="text-xs text-fg-muted font-bold mb-1 block">{t('calendar.date')}</label>
            <input aria-label={t('calendar.date')}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
            />
          </div>
          <div>
            <label className="text-xs text-fg-muted font-bold mb-1 block">{t('calendar.time')}</label>
            <input aria-label={t('calendar.time')}
              type="text"
              inputMode="numeric"
              placeholder="hh:mm"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                const formatted = formatTimeInput(e.target.value);
                if (formatted) setStartTime(formatted);
              }}
              disabled={duration === "allday"}
              className="w-full px-3 py-2.5 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-40 tabular-nums"
            />
          </div>
          <div className="relative" ref={endDropdownRef}>
            <label className="text-xs text-fg-muted font-bold mb-1 block">{t('calendar.endTime')}</label>
            <div className="flex items-center">
              <input aria-label={t('calendar.endTime')}
                type="text"
                inputMode="numeric"
                placeholder="hh:mm"
                value={duration === "allday"
                  ? t('calendar.allDay')
                  : customEndTimeInput || addMinutesToTime(startTime, durationMinutes(duration, customDurationMinutes))}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomEndTimeInput(val);
                }}
                onBlur={(e) => {
                  const formatted = formatTimeInput(e.target.value);
                  if (formatted) {
                    setCustomEndTimeInput(formatted);
                    const mins = timeDiffMinutes(startTime, formatted);
                    if (mins > 0) {
                      setDuration("custom");
                      setCustomDurationMinutes(mins);
                    }
                  } else {
                    setCustomEndTimeInput("");
                  }
                }}
                onFocus={(e) => {
                  if (!customEndTimeInput && duration !== "allday") {
                    setCustomEndTimeInput(addMinutesToTime(startTime, durationMinutes(duration, customDurationMinutes)));
                  }
                  e.target.select();
                }}
                disabled={duration === "allday"}
                className="w-full px-3 py-2.5 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-40 tabular-nums"
              />
              <button
                type="button"
                onClick={() => setShowEndDropdown((p) => !p)}
                aria-label="Dauer wählen"
                aria-expanded={showEndDropdown}
                className="ms-1 p-2 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 shrink-0"
              >
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
            {showEndDropdown && (
              <div className="absolute z-50 top-full end-0 min-w-[13rem] mt-1 bg-surface border border-line rounded-xl shadow-xl overflow-hidden max-h-72 overflow-y-auto">
                {durationOptionMins.map((mins) => {
                  const isCustom = !BUILTIN_DURATION_MINUTES.includes(mins);
                  const active = selectedDurationMins === mins;
                  return (
                    <div key={mins} className="flex items-center">
                      <button
                        type="button"
                        onClick={() => selectDurationMins(mins)}
                        className={`flex-1 min-w-0 px-3 py-2 text-sm text-start hover:bg-surface-2 flex items-center justify-between ${
                          active ? "text-accent font-bold" : "text-fg-muted"
                        }`}
                      >
                        <span className="truncate">+{fmtDurationMins(mins)}</span>
                        <span className="text-fg-muted tabular-nums shrink-0 ps-2">{addMinutesToTime(startTime, mins)}</span>
                      </button>
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() => removeDurationPreset(mins)}
                          aria-label={t('common.delete')}
                          className="p-2 text-fg-muted hover:text-danger hover:bg-surface-2 shrink-0 focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {/* Eigene Dauer hinzufügen (Support #73) */}
                <div className="flex items-center gap-2 px-3 py-2 border-t border-line">
                  <input
                    aria-label={t('calendar.addOwnDuration')}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1440}
                    placeholder={t('calendar.addOwnDuration')}
                    value={newDurationInput}
                    onChange={(e) => setNewDurationInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDurationPreset(); } }}
                    className="w-20 px-2 py-1.5 rounded-lg bg-background border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
                  />
                  <span className="text-xs text-fg-muted">{t('calendar.minShort')}</span>
                  <button
                    type="button"
                    onClick={addDurationPreset}
                    aria-label={t('calendar.addDuration')}
                    className="ms-auto flex items-center justify-center min-w-[44px] min-h-[36px] px-2 rounded-lg bg-accent hover:bg-accent text-accent-fg focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDuration("allday");
                    setCustomEndTimeInput("");
                    setShowEndDropdown(false);
                  }}
                  className={`w-full px-3 py-2 text-sm text-start hover:bg-surface-2 border-t border-line ${
                    duration === "allday" ? "text-accent font-bold" : "text-fg-muted"
                  }`}
                >
                  {t('calendar.allDay')}
                </button>
              </div>
            )}
          </div>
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
                    next[idx] = { ...r, preset };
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
                    <input aria-label={t('calendar.reminderCustomValue')}
                      type="number"
                      min={1}
                      max={999}
                      value={r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).value : 15}
                      onChange={(e) => {
                        const val = Math.max(1, parseInt(e.target.value) || 1);
                        const unit = r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).unit : 'minutes';
                        const next = [...eventReminders];
                        next[idx] = { ...r, customMinutes: toCustomReminderMinutes(val, unit) };
                        setEventReminders(next);
                      }}
                      className="w-16 px-2 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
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
                <button
                  onClick={() => setEventReminders(prev => prev.filter((_, i) => i !== idx))}
                  aria-label={t('common.delete')}
                  className="p-1.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger shrink-0"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <button
            onClick={() => setEventReminders(prev => [...prev, { preset: '10min' }])}
            className="text-xs text-accent hover:text-accent font-medium"
          >
            + {t('calendar.bdAddReminder')}
          </button>
        </SectionPill>
        </div>

        <div>
        {/* Recurrence Pill */}
        <SectionPill
          label={t('calendar.recurrence')}
          summary={recurrenceSummary(recurrence, customRecInterval, customRecUnit, t, { mode: recEnd, count: recCount, until: recUntil })}
          isOpen={openSection === 'recurrence'}
          onToggle={() => toggleSection('recurrence')}
        >
          <div className="flex flex-wrap gap-2 mb-3">
            {RECURRENCES.map((r) => (
              <button
                key={r.value}
                onClick={() => setRecurrence(r.value)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                  recurrence === r.value ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
                }`}
              >
                {t(r.labelKey)}
              </button>
            ))}
            <button
              onClick={() => setRecurrence('custom')}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                recurrence === 'custom' ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
              }`}
            >
              {t('calendar.recurCustom')}
            </button>
          </div>
          {recurrence === 'custom' && (
            <div className="flex items-center gap-2">
              <input aria-label={t('calendar.recurrenceIntervalValue')}
                type="number"
                min={1}
                max={999}
                value={customRecInterval}
                onChange={(e) => setCustomRecInterval(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-20 px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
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
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('calendar.recurWeekdays')}>
                {BYDAY_ORDER.map((code, i) => {
                  const active = selectedWeekdays.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedWeekdays((prev) =>
                        active ? prev.filter((c) => c !== code) : [...prev, code],
                      )}
                      className={`min-w-[44px] min-h-[44px] px-3 rounded-full text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
                      }`}
                    >
                      {weekdaysShort[i]}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {recurrence !== 'none' && (
            <div className="mt-3">
              <p className="text-xs font-bold text-fg-muted mb-2">{t('calendar.recurEnd')}</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('calendar.recurEnd')}>
                {([
                  { value: 'never', labelKey: 'calendar.recurEndNever' },
                  { value: 'count', labelKey: 'calendar.recurEndAfter' },
                  { value: 'until', labelKey: 'calendar.recurEndOn' },
                ] as const).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={recEnd === opt.value}
                    onClick={() => setRecEnd(opt.value)}
                    className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      recEnd === opt.value ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>
              {recEnd === 'count' && (
                <div className="mt-3 flex items-center gap-2">
                  <input aria-label={t('calendar.recurEndCountLabel')}
                    type="number"
                    min={1}
                    max={999}
                    value={recCount}
                    onChange={(e) => setRecCount(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-20 px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
                  />
                  <span className="text-sm text-fg-muted">{t('calendar.recurEndCountSuffix')}</span>
                </div>
              )}
              {recEnd === 'until' && (
                <div className="mt-3">
                  <input aria-label={t('calendar.recurEndUntilLabel')}
                    type="date"
                    min={date}
                    value={recUntil}
                    onChange={(e) => setRecUntil(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark]"
                  />
                </div>
              )}
            </div>
          )}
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
          {/* Color picker: preset colors + free hex input */}
          <div className="flex items-center gap-3 mb-3">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setColor(c.id)}
                aria-label={t(c.nameKey)}
                aria-pressed={color === c.id}
                className={`w-8 h-8 rounded-full ${c.bg} transition-all ${
                  color === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110` : "opacity-60 hover:opacity-100"
                }`}
              />
            ))}
            <div className="relative">
              <input
                type="color"
                value={color.startsWith("#") ? color : "#3b82f6"}
                onChange={(e) => setColor(e.target.value)}
                className="w-8 h-8 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                aria-label={t('calendar.colorPickerTitle')}
                title={t('calendar.colorPickerTitle')}
              />
              {color.startsWith("#") && (
                <div className="absolute -top-1 -end-1 w-3 h-3 bg-accent rounded-full border border-line" />
              )}
            </div>
          </div>

          {/* Label name */}
          <input aria-label={t('calendar.labelNamePlaceholder')}
            type="text"
            value={labelText}
            onChange={(e) => setLabelText(e.target.value)}
            placeholder={t('calendar.labelNamePlaceholder')}
            className="w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent mb-3"
          />

          {/* Saved labels */}
          {labels.length > 0 && (
            <div>
              <p className="text-xs text-fg-muted font-bold mb-1.5">{t('calendar.savedLabels')}</p>
              <div className="flex flex-wrap gap-1.5">
                {labels.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => handleSelectLabel(l)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                      labelText === l.name ? "bg-surface-2 text-fg" : "bg-surface text-fg-muted hover:bg-surface-2"
                    }`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${l.color.startsWith("#") ? "" : getColor(l.color).bg}`}
                      style={l.color.startsWith("#") ? { backgroundColor: l.color } : undefined}
                    />
                    {l.name}
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteLabel(l.id); }}
                      aria-label={t('common.delete')}
                      className="ms-0.5 text-fg-muted hover:text-danger"
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  </button>
                ))}
              </div>
            </div>
          )}
        </SectionPill>

        {/* Invitees */}
        {contacts.length > 0 && (
          <div className="mb-4">
            <label className="text-xs text-fg-muted font-bold mb-2 block">{t('calendar.invitees')}</label>
            {selectedInvitees.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {selectedInvitees.map((id) => {
                  const c = contacts.find((ct) => ct.deviceId === id);
                  return (
                    <span key={id} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-icon-violet-soft text-icon-violet text-xs font-medium">
                      {pickerName(id, c?.displayName)}
                      <button onClick={() => toggleInvitee(id)} aria-label={t('common.delete')} className="hover:text-fg"><X size={12} aria-hidden="true" /></button>
                    </span>
                  );
                })}
              </div>
            )}
            <button
              onClick={() => setShowInviteePicker(!showInviteePicker)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-surface text-fg-muted hover:text-fg transition-colors"
            >
              <UserPlus size={14} /> {t('calendar.addInvitees')}
            </button>
            <AnimatePresence>
              {showInviteePicker && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden mt-2"
                >
                  <div className="max-h-40 overflow-y-auto space-y-1 bg-surface rounded-xl p-2">
                    {contacts.map((c) => {
                      const selected = selectedInvitees.includes(c.deviceId);
                      return (
                        <button
                          key={c.deviceId}
                          onClick={() => toggleInvitee(c.deviceId)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                            selected ? "bg-icon-violet-soft text-icon-violet" : "text-fg-muted hover:bg-surface-2"
                          }`}
                        >
                          <span className="truncate">{pickerName(c.deviceId, c.displayName)}</span>
                          {selected && <Check size={14} className="text-icon-violet shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Address */}
        <input aria-label={t('calendar.addressOptional')}
          type="text"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={t('calendar.addressOptional')}
          className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent mb-3"
        />

        {/* Note */}
        <textarea aria-label={t('calendar.noteOptional')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('calendar.noteOptional')}
          rows={2}
          className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent mb-4 resize-none"
        />

        {/* Zeitblock overlap hint (Weg A) — nur fuer nicht-unterbrechbare Bloecke (siehe Doku 5.10.2) */}
        {overlappingBlocks.filter(tb => !tb.isInterruptible && !dismissedTbHints.has(tb.id)).map(tb => (
          <div key={tb.id} className="mb-3 p-3 rounded-xl bg-warning-soft border border-warning/30 text-sm">
            <p className="text-warning mb-2">{t('calendar.tbHintInBlock', { name: tb.name })}</p>
            <div className="flex gap-2">
              <button
                onClick={() => handlePauseBlock(tb.id)}
                className="flex-1 py-1.5 rounded-lg bg-warning-soft hover:bg-warning-soft text-warning text-xs font-bold transition-colors"
              >
                {t('calendar.tbHintPause')}
              </button>
              <button
                onClick={() => setDismissedTbHints(prev => new Set(prev).add(tb.id))}
                className="flex-1 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold transition-colors"
              >
                {t('calendar.tbHintIgnore')}
              </button>
            </div>
          </div>
        ))}

        {/* Priority-Pille (Welle D / 1080b) — fest vs. flexibel bei Konflikt */}
        {(() => {
          const autoFixed = !priorityTouched && overlappingBlocks.some((b) => blockTypeLocksPriority(effectiveBlockType(b)));
          const effective: 'fixed' | 'flexible' = autoFixed ? 'fixed' : priority;
          return (
            <div className="mb-3 px-4 py-2.5 rounded-xl bg-surface border border-line">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-fg-muted">{t('calendar.priorityLabel')}</span>
                {autoFixed && <span className="text-[10px] text-warning font-bold">{t('calendar.priorityAutoFixed')}</span>}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setPriority('fixed'); setPriorityTouched(true); }}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    effective === 'fixed' ? "bg-danger text-danger-fg" : "bg-surface-2 text-fg-muted hover:bg-surface-2"
                  }`}
                >
                  <Lock size={12} className="inline me-1" />
                  {t('calendar.priorityFixed')}
                </button>
                <button
                  type="button"
                  onClick={() => { setPriority('flexible'); setPriorityTouched(true); }}
                  className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    effective === 'flexible' ? "bg-accent text-accent-fg" : "bg-surface-2 text-fg-muted hover:bg-surface-2"
                  }`}
                >
                  {t('calendar.priorityFlexible')}
                </button>
              </div>
              <p className="text-[11px] text-fg-muted mt-2">{t('calendar.priorityHint')}</p>
            </div>
          );
        })()}

        {/* Privat-Toggle (Privacy-Shield Lite) — Termin lebt nur lokal, kein Teilen an Räume oder Eingeladene */}
        <button
          type="button"
          onClick={() => setShielded((s) => !s)}
          className={`w-full mb-3 px-4 py-3 rounded-xl border text-sm transition-colors flex items-start gap-3 text-start ${
            shielded
              ? "bg-icon-violet-soft border-icon-violet/30 text-icon-violet"
              : "bg-surface border-line text-fg-muted hover:bg-surface-2"
          }`}
        >
          <div className="flex items-center justify-center w-9 h-5 rounded-full shrink-0 mt-0.5 relative" style={{ background: shielded ? "rgba(168,85,247,0.35)" : "#374151" }}>
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-fg transition-all ${shielded ? "end-0.5" : "start-0.5"}`} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 font-bold">
              <EyeOff size={14} />
              {t('calendar.shieldedToggle')}
            </div>
            <p className="text-xs text-fg-muted mt-0.5">
              {t('calendar.shieldedDesc')}
            </p>
          </div>
        </button>

        {/* Privacy-Shield Voll (1179) — Whitelist berechtigter Empfänger.
            Quelle ist die Eingeladenen-Liste (selectedInvitees). Auswahl undefined =
            Lite-Verhalten (nichts versendet). Auswahl [] = alle bekommen
            blocked-only („Geblockt"-Marker), niemand sieht Title/Ort. */}
        {shielded && selectedInvitees.length > 0 && (
          <div className="mb-3 p-3 rounded-xl border border-icon-violet/30 bg-icon-violet-soft">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div>
                <p className="text-xs font-bold text-icon-violet">{t('calendar.shieldedRecipientsTitle')}</p>
                <p className="text-[11px] text-fg-muted mt-0.5">{t('calendar.shieldedRecipientsDesc')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShieldedRecipients((cur) => (cur === undefined ? [] : undefined))}
                className={`text-[11px] font-bold px-2 py-1 rounded-full shrink-0 ${
                  shieldedRecipients === undefined
                    ? 'bg-surface-2 text-fg-muted'
                    : 'bg-icon-violet-soft text-icon-violet'
                }`}
              >
                {shieldedRecipients === undefined ? t('calendar.shieldedRecipientsActivate') : t('calendar.shieldedRecipientsActive')}
              </button>
            </div>
            {shieldedRecipients !== undefined && (
              <div className="space-y-1">
                {selectedInvitees.map((id) => {
                  const c = contacts.find((ct) => ct.deviceId === id);
                  const checked = shieldedRecipients.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() =>
                        setShieldedRecipients((prev) => {
                          const set = prev ?? [];
                          return set.includes(id) ? set.filter((x) => x !== id) : [...set, id];
                        })
                      }
                      className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                        checked ? 'bg-icon-violet-soft text-icon-violet' : 'text-fg-muted hover:bg-surface-2'
                      }`}
                    >
                      <span className="truncate">{pickerName(id, c?.displayName)}</span>
                      {checked && <Check size={14} className="text-icon-violet shrink-0" />}
                    </button>
                  );
                })}
                {shieldedRecipients.length === 0 && (
                  <p className="text-[11px] text-warning mt-1">{t('calendar.shieldedRecipientsAllBlocked')}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Save Event */}
        <Button onClick={handleSave} disabled={!canSave} block className="font-bold mb-3">
          {initial && !isDuplicate ? t('common.save') : t('calendar.createEvent')}
        </Button>

        {/* Save as Default */}
        <button
          onClick={handleSaveDefaults}
          className="w-full py-2.5 rounded-xl bg-surface border border-line text-fg-muted font-medium text-xs hover:bg-surface-2 hover:text-fg transition-colors flex items-center justify-center gap-2"
        >
          {showDefaultsSaved ? (
            <>
              <Check size={14} className="text-accent" />
              <span className="text-accent">{t('calendar.defaultsSaved')}</span>
            </>
          ) : (
            <>
              <Save size={14} />
              {t('calendar.saveAsDefault')}
            </>
          )}
        </button>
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

function EventDetailModal({
  event, instanceDate, onClose, onEdit, onDuplicate, onDelete, onRsvp, onKeepRevoked, onDeleteRevoked,
}: {
  event: CalendarEvent;
  instanceDate?: string | null;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate?: () => void;
  onDelete: (scope?: RecurrenceScope) => void;
  onRsvp?: (eventId: string, status: InviteStatus) => void;
  /** 817h: „Behalten"/„Löschen" auf einer zurückgezogenen Einladung (Termin-Rückzug). */
  onKeepRevoked?: (eventId: string) => void;
  onDeleteRevoked?: (eventId: string) => void;
}) {
  const { t } = useTranslation();
  const MONTHS = t('calendar.months', { returnObjects: true }) as string[];
  // Bei Klick auf eine Serien-Instanz: Datum + Confirm-Scope beziehen sich auf das Klick-Datum, nicht das Master-Datum.
  const displayDateStr = instanceDate ?? event.date;
  const isSeriesInstance = !!(event.rrule && instanceDate && instanceDate !== event.date);
  const [showConfirm, setShowConfirm] = useState(false);
  const c = getColor(event.color);
  const dateObj = parseDate(displayDateStr);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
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
        <div className={`w-full h-1.5 rounded-full ${colorBgClass(event.color)} mb-4`} style={colorStyle(event.color)} />

        <h2 className="text-xl font-bold text-fg mb-1 flex items-center gap-2">
          {event.title}
          {event.shielded && (
            <span title={t('calendar.shieldedHint')}>
              <EyeOff size={14} className="text-icon-violet shrink-0" />
            </span>
          )}
        </h2>
        <p className="text-sm text-fg-muted mb-4">
          {dateObj.getDate()}. {MONTHS[dateObj.getMonth()]} {dateObj.getFullYear()}
          {event.duration !== "allday" && ` | ${t('calendar.atTime', { time: event.startTime })}`}
        </p>

        <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
          <Clock size={14} />
          <span>
            {event.duration === "allday"
              ? t('calendar.allDay')
              : `${event.startTime} – ${addMinutesToTime(event.startTime, durationMinutes(event.duration, event.customDurationMinutes))}`}
          </span>
        </div>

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

        {event.address && (
          <div className="flex items-start gap-2 text-sm text-fg-muted mt-3 p-3 rounded-xl bg-surface">
            <span className="shrink-0">📍</span>
            <span className="whitespace-pre-wrap break-words">{event.address}</span>
          </div>
        )}

        {event.note && (
          <p className="text-sm text-fg-muted mt-3 p-3 rounded-xl bg-surface whitespace-pre-wrap break-words">{event.note}</p>
        )}

        {/* Invitees display */}
        {event.invitees && event.invitees.length > 0 && (
          <div className="mt-3">
            <p className="text-xs text-fg-muted font-bold mb-1.5">{t('calendar.invitees')}</p>
            <div className="space-y-1">
              {event.invitees.map((inv) => (
                <div key={inv.deviceId} className="flex items-center gap-2 text-sm">
                  <span className={`w-2 h-2 rounded-full ${
                    inv.status === "accepted" ? "bg-accent" :
                    inv.status === "declined" ? "bg-danger" :
                    inv.status === "maybe" ? "bg-warning" : "bg-surface-2"
                  }`} />
                  <span className="text-fg-muted">{pickerName(inv.deviceId, inv.displayName)}</span>
                  <span className="text-xs text-fg-muted">{t(`calendar.rsvp${inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}`)}</span>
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
            <div className="flex gap-2">
              <button onClick={() => onRsvp(event.id.replace("invite-", ""), "accepted")}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-accent-soft hover:bg-accent-soft text-accent text-xs font-bold transition-colors">
                <Check size={14} /> {t('calendar.rsvpAccept')}
              </button>
              <button onClick={() => onRsvp(event.id.replace("invite-", ""), "maybe")}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-warning-soft hover:bg-warning-soft text-warning text-xs font-bold transition-colors">
                <HelpCircle size={14} /> {t('calendar.rsvpMaybe')}
              </button>
              <button onClick={() => onRsvp(event.id.replace("invite-", ""), "declined")}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-danger-soft hover:bg-danger-soft text-danger text-xs font-bold transition-colors">
                <XCircle size={14} /> {t('calendar.rsvpDecline')}
              </button>
            </div>
          </div>
        )}

        {onDuplicate && isDraggableOwnEvent(event.id) && (
          <Button variant="secondary" onClick={onDuplicate} block className="mt-6 font-bold">
            <Copy size={16} aria-hidden="true" /> {t('calendar.duplicate')}
          </Button>
        )}

        <div className={`flex gap-3 ${onDuplicate && isDraggableOwnEvent(event.id) ? "mt-3" : "mt-6"}`}>
          <Button variant="secondary" onClick={onEdit} className="flex-1 font-bold">
            <Edit2 size={16} /> {t('common.edit')}
          </Button>
          {!showConfirm ? (
            <Button
              onClick={() => setShowConfirm(true)}
              className="flex-1 bg-danger-soft hover:bg-danger-soft text-danger focus-visible:ring-danger font-bold"
            >
              <Trash2 size={16} /> {t('common.delete')}
            </Button>
          ) : isSeriesInstance ? null : (
            <Button variant="danger" onClick={() => onDelete()} className="flex-1 animate-pulse font-bold">
              {t('calendar.confirmDelete')}
            </Button>
          )}
        </div>

        {/* Serien-Lösch-Auswahl: Bei Instanz einer wiederkehrenden Serie den Scope vor dem Löschen wählen. */}
        {showConfirm && isSeriesInstance && (
          <div className="mt-4 p-3 rounded-xl bg-surface border border-line">
            <p className="text-xs font-bold text-fg-muted mb-2">{t('calendar.recurDeletePrompt')}</p>
            <div className="flex flex-col gap-2">
              <Button
                size="sm"
                onClick={() => onDelete('one')}
                block
                className="bg-danger-soft hover:bg-danger-soft text-danger focus-visible:ring-danger text-xs font-bold"
              >
                {t('calendar.recurScopeOne')}
              </Button>
              <Button
                size="sm"
                onClick={() => onDelete('future')}
                block
                className="bg-danger-soft hover:bg-danger-soft text-danger focus-visible:ring-danger text-xs font-bold"
              >
                {t('calendar.recurScopeFuture')}
              </Button>
              <Button variant="danger" size="sm" onClick={() => onDelete('all')} block className="text-xs font-bold">
                {t('calendar.recurScopeAll')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowConfirm(false)}
                block
                className="text-fg-muted hover:text-fg-muted text-xs font-normal"
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}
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
    label: pickerName(c.deviceId, c.displayName),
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
  dnd, onChange, inputClass,
}: {
  dnd: DoNotDisturbSettings;
  onChange: (dnd: DoNotDisturbSettings) => void;
  inputClass: string;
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

  const labelFor = (id: string) => entries.find(e => e.id === id)?.label ?? id;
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
          className={`min-h-[38px] flex flex-wrap gap-1.5 p-1.5 rounded-lg border border-line bg-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-icon-violet ${pickerOpen ? 'border-icon-violet' : ''}`}
          onClick={() => setPickerOpen(!pickerOpen)}
        >
          {selected.length === 0 && (
            <span className="text-xs text-fg-muted px-1 py-1">{t('calendar.dndContactsPlaceholder')}</span>
          )}
          {selected.map((id) => (
            <span key={id} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
              kindFor(id) === 'list' ? 'bg-icon-violet-soft text-icon-violet' : 'bg-accent-soft text-accent'
            }`}>
              {kindFor(id) === 'list' && <Users size={10} aria-hidden="true" />}
              {labelFor(id)}
              <button onClick={(e) => { e.stopPropagation(); removeEntry(id); }} aria-label={t('common.delete')} className="hover:text-fg ms-0.5">
                <X size={10} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>

        {/* Dropdown picker */}
        {pickerOpen && (
          <div className="mt-1 rounded-lg border border-line bg-background overflow-hidden max-h-48 flex flex-col">
            <input aria-label={t('calendar.dndContactsPlaceholder')}
              type="text"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder={t('calendar.dndContactsPlaceholder')}
              className="w-full bg-surface border-b border-line px-2 py-1.5 text-xs text-fg outline-none"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
            <div className="overflow-y-auto flex-1">
              {filtered.length === 0 && (
                <p className="text-xs text-fg-muted text-center py-3">—</p>
              )}
              {filtered.map((e) => {
                const isSelected = selected.includes(e.id);
                return (
                  <button
                    key={e.id}
                    onClick={(ev) => { ev.stopPropagation(); toggleEntry(e.id); }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs text-start transition-colors ${
                      isSelected ? 'bg-icon-violet-soft text-icon-violet' : 'text-fg-muted hover:bg-surface'
                    }`}
                  >
                    {e.kind === 'list' && <Users size={12} className="text-icon-violet shrink-0" />}
                    <span className="flex-1 truncate">{e.label}</span>
                    {isSelected && <Check size={12} className="text-icon-violet shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Benachrichtigungsmodus */}
      <div>
        <label className="text-xs text-fg-muted mb-1 block">{t('calendar.dndNotificationMode')}</label>
        <div className="flex gap-1.5">
          {modes.map((m) => (
            <button
              key={m.value}
              onClick={() => onChange({ ...dnd, notificationMode: m.value })}
              className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                dnd.notificationMode === m.value ? "bg-icon-violet-solid text-white" : "bg-surface text-fg-muted hover:text-fg"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Sortable Block Item (Drag & Drop + Expandable Edit) ─────────────────

function SortableBlockItem({
  block, index, weekdays, weekdayIndices, onRemove, onUpdate, inputClass,
  blockTypeDefs, onManageTypes,
}: {
  block: TimeBlock; index: number; weekdays: string[]; weekdayIndices: number[];
  onRemove: (id: string) => void;
  onUpdate: (updated: TimeBlock) => void;
  inputClass: string;
  blockTypeDefs: BlockTypeDef[];
  onManageTypes: () => void;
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
  const [editDnd, setEditDnd] = useState<DoNotDisturbSettings>(
    block.doNotDisturb ?? { enabled: false, allowedContacts: [], notificationMode: 'silent' }
  );
  const [showDnd, setShowDnd] = useState(editDnd.enabled);
  const [editReminders, setEditReminders] = useState<TimeBlockReminder[]>(block.reminders ?? []);
  const [showReminders, setShowReminders] = useState(editReminders.length > 0);
  const [editColor, setEditColor] = useState(block.color ?? "blue");
  const [editBlockType, setEditBlockType] = useState<string>(effectiveBlockType(block));

  const toggleEditDay = (d: number) => {
    setEditDays((prev) => prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]);
  };

  const saveEdit = () => {
    if (!editName.trim() || editDays.length === 0) return;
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
      doNotDisturb: showDnd ? { ...editDnd, enabled: true } : undefined,
      reminders: editReminders.length > 0 ? editReminders : undefined,
      exceptions: editExceptions.length > 0 ? editExceptions : undefined,
      color: editColor,
    });
    setExpanded(false);
  };

  const tbc = tbColor(block.color);

  return (
    <div ref={setNodeRef} style={{ ...style, ...(tbc.style.borderColor ? { borderColor: tbc.style.borderColor, backgroundColor: tbc.style.backgroundColor } : {}) }} className={`rounded-xl border ${block.color?.startsWith("#") ? "" : `${tbc.bg} ${tbc.border}`} overflow-hidden`}>
      {/* Collapsed header */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={expanded ? t('common.close') : t('common.edit')}
        className="flex items-center gap-2 p-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => setExpanded(!expanded)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded(!expanded);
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
            <span className="truncate">{block.name} | {formatDays(block.daysOfWeek, weekdays)} {block.startTime}–{block.endTime} | {block.isInterruptible ? t('calendar.interruptibleYes') : t('calendar.interruptibleNo')}</span>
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
          <button onClick={(e) => { e.stopPropagation(); onRemove(block.id); }} aria-label={t('common.delete')} className="p-1 text-fg-muted hover:text-danger">
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Expanded edit form */}
      {expanded && (
        <div className="border-t border-line p-4 space-y-3">
          {/* Name */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.blockName')}</label>
            <input aria-label={t('calendar.blockNamePlaceholder')} type="text" value={editName} onChange={(e) => setEditName(e.target.value)}
              placeholder={t('calendar.blockNamePlaceholder')} className={inputClass} />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <button type="button" onClick={onManageTypes}
                className="flex items-center gap-1 text-xs text-accent hover:text-accent focus-visible:ring-2 focus-visible:ring-accent rounded px-1">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </button>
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
            <div className="flex items-center gap-2">
              {COLORS.map((c) => (
                <button key={c.id} type="button" onClick={() => setEditColor(c.id)}
                  aria-label={t(c.nameKey)} aria-pressed={editColor === c.id}
                  className={`w-7 h-7 rounded-full ${c.bg} transition-all ${
                    editColor === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110` : "opacity-60 hover:opacity-100"
                  }`} />
              ))}
              <div className="relative">
                <input type="color" value={editColor.startsWith("#") ? editColor : "#3b82f6"}
                  onChange={(e) => setEditColor(e.target.value)}
                  className="w-7 h-7 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                  aria-label={t('calendar.colorPickerTitle')} title={t('calendar.colorPickerTitle')} />
                {editColor.startsWith("#") && (
                  <div className="absolute -top-1 -end-1 w-2.5 h-2.5 bg-accent rounded-full border border-line" />
                )}
              </div>
            </div>
          </div>

          {/* Weekday chips */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <div className="flex flex-wrap gap-1.5">
              {weekdayIndices.map((i) => (
                <button key={i} onClick={() => toggleEditDay(i)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                    editDays.includes(i) ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
                  }`}>
                  {weekdays[i]}
                </button>
              ))}
            </div>
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-fg-muted mb-1 block">{t('calendar.from')}</label>
              <input aria-label={t('calendar.from')} type="time" value={editStart} onChange={(e) => setEditStart(e.target.value)} onFocus={(e) => e.target.select()} className={inputClass} />
            </div>
            <div>
              <label className="text-xs text-fg-muted mb-1 block">{t('calendar.to')}</label>
              <input aria-label={t('calendar.to')} type="time" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} onFocus={(e) => e.target.select()} className={inputClass} />
            </div>
          </div>

          {/* Puffer — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setShowBuffer(!showBuffer)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                showBuffer ? "bg-warning-soft text-warning" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Timer size={14} />
                {t('calendar.bufferPill')} ▸ {editBufferBefore || editBufferAfter
                  ? [editBufferBefore && `${editBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, editBufferAfter && `${editBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
                  : t('calendar.bufferNone')}
              </span>
              {showBuffer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showBuffer && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')} (min)</label>
                    <input aria-label={t('calendar.bufferBefore')} type="number" min="0" value={editBufferBefore} onChange={(e) => setEditBufferBefore(e.target.value)}
                      placeholder="0" className={inputClass} />
                  </div>
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferName')}</label>
                    <input aria-label={t('calendar.bufferNamePlaceholder')} type="text" value={editBufferBeforeName} onChange={(e) => setEditBufferBeforeName(e.target.value)}
                      placeholder={t('calendar.bufferNamePlaceholder')} className={inputClass} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')} (min)</label>
                    <input aria-label={t('calendar.bufferAfter')} type="number" min="0" value={editBufferAfter} onChange={(e) => setEditBufferAfter(e.target.value)}
                      placeholder="0" className={inputClass} />
                  </div>
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferName')}</label>
                    <input aria-label={t('calendar.bufferNamePlaceholder')} type="text" value={editBufferAfterName} onChange={(e) => setEditBufferAfterName(e.target.value)}
                      placeholder={t('calendar.bufferNamePlaceholder')} className={inputClass} />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Unterbrechbar — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setShowInterruptible(!showInterruptible)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                showInterruptible ? "bg-accent-soft text-accent" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Clock size={14} />
                {t('calendar.interruptiblePill')} ▸ {editInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
              </span>
              {showInterruptible ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showInterruptible && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={editInterruptible} onChange={setEditInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
            )}
          </div>

          {/* Urlaub / Auszeit — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setShowVacation(!showVacation)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                showVacation ? "bg-icon-teal-soft text-icon-teal" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Palmtree size={14} aria-hidden="true" />
                {t('calendar.vacationPill')}{editExceptions.length > 0 ? ` ▸ ${editExceptions.length}` : ""}
              </span>
              {showVacation ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showVacation && (
              <div className="px-3 pb-3 pt-2 bg-surface">
                <p className="text-xs text-fg-muted mb-2">{t('calendar.vacationHint')}</p>
                {editExceptions.length === 0 && (
                  <p className="text-xs text-fg-muted italic mb-1">{t('calendar.noVacation')}</p>
                )}
                {editExceptions.map((ex) => (
                  <div key={ex.id} className="flex items-center gap-2 mb-1">
                    <span className="text-xs text-fg-muted">
                      {ex.startDate === ex.endDate
                        ? ex.startDate.split("-").reverse().join(".")
                        : `${ex.startDate.split("-").reverse().join(".")} – ${ex.endDate.split("-").reverse().join(".")}`}
                    </span>
                    <button onClick={() => setEditExceptions(prev => prev.filter(e => e.id !== ex.id))}
                      aria-label={t('common.delete')}
                      className="p-0.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger">
                      <X size={12} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => {
                    const today = new Date().toISOString().slice(0, 10);
                    setEditExceptions(prev => [...prev, { id: `exc-${Date.now()}`, startDate: today, endDate: today }]);
                  }}
                  className="text-xs text-accent hover:text-accent font-medium"
                >
                  + {t('calendar.addVacation')}
                </button>
                {/* Inline date editors for vacation ranges */}
                {editExceptions.map((ex, idx) => (
                  <div key={`edit-${ex.id}`} className="grid grid-cols-2 gap-2 mt-1">
                    <div>
                      <label className="text-xs text-fg-muted block">{t('calendar.exceptionFrom')}</label>
                      <input aria-label={t('calendar.exceptionFrom')} type="date" value={ex.startDate}
                        onChange={(e) => {
                          const next = [...editExceptions];
                          next[idx] = { ...ex, startDate: e.target.value, endDate: ex.endDate < e.target.value ? e.target.value : ex.endDate };
                          setEditExceptions(next);
                        }}
                        className={inputClass} />
                    </div>
                    <div>
                      <label className="text-xs text-fg-muted block">{t('calendar.exceptionTo')}</label>
                      <input aria-label={t('calendar.exceptionTo')} type="date" value={ex.endDate} min={ex.startDate}
                        onChange={(e) => {
                          const next = [...editExceptions];
                          next[idx] = { ...ex, endDate: e.target.value };
                          setEditExceptions(next);
                        }}
                        className={inputClass} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Do Not Disturb — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => { setShowDnd(!showDnd); if (!showDnd) setEditDnd(prev => ({ ...prev, enabled: true })); }}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                showDnd ? "bg-icon-violet-soft text-icon-violet" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                {showDnd ? <BellOff size={14} /> : <Bell size={14} />}
                {t('calendar.dndLabel')} {showDnd ? t('calendar.dndActive') : t('calendar.dndOff')}
              </span>
              {showDnd ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showDnd && (
              <div className="px-3 pb-3 bg-surface">
                <DndSettingsForm dnd={editDnd} onChange={setEditDnd} inputClass={inputClass} />
              </div>
            )}
          </div>

          {/* Reminders — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setShowReminders(!showReminders)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                showReminders ? "bg-accent-soft text-accent" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Bell size={14} />
                {t('calendar.reminder')} · {tbReminderSummary(editReminders, t)}
              </span>
              {showReminders ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showReminders && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-2">
                {editReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...editReminders];
                        next[idx] = { ...r, preset };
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
                      <input aria-label={t('calendar.reminderCustomValue')}
                        type="number"
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(e) => {
                          const next = [...editReminders];
                          next[idx] = { ...r, customMinutes: parseInt(e.target.value, 10) || 15 };
                          setEditReminders(next);
                        }}
                        className="w-20 px-2 py-2 bg-surface rounded-lg text-sm text-fg border border-line outline-none"
                      />
                    )}
                    <button onClick={() => setEditReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}
                      className="p-1.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger">
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => setEditReminders(prev => [...prev, { preset: '10min' }])}
                  className="text-xs text-accent hover:text-accent font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </button>
              </div>
            )}
          </div>

          {/* Save button */}
          <Button
            size="sm"
            onClick={saveEdit}
            disabled={!editName.trim() || editDays.length === 0}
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
  defs, onPersist, onClose, inputClass,
}: {
  defs: BlockTypeDef[];
  onPersist: (def: BlockTypeDef) => void;
  onClose: () => void;
  inputClass: string;
}) {
  const { t } = useTranslation();
  // null = Liste; "__new__" = neuer Typ; sonst = ID des bearbeiteten Typs.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("briefcase");
  const [color, setColor] = useState("blue");
  const [locksPriority, setLocksPriority] = useState(false);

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
        <button onClick={onClose} aria-label={t('common.close')} className="p-1 rounded-full hover:bg-surface-2 text-fg-muted hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent">
          <X size={18} aria-hidden="true" />
        </button>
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
                <button onClick={() => startEdit(d)} aria-label={t('common.edit')} className="p-1.5 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent">
                  <PenLine size={14} aria-hidden="true" />
                </button>
                {!d.builtin && (
                  <button onClick={() => remove(d)} aria-label={t('common.delete')} className="p-1.5 rounded-lg text-fg-muted hover:text-danger hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-danger">
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
          <button onClick={startNew}
            className="w-full mt-2 py-2 rounded-xl border border-dashed border-line text-sm font-bold text-fg-muted hover:text-fg hover:border-line focus-visible:ring-2 focus-visible:ring-accent flex items-center justify-center gap-1.5">
            <Plus size={14} aria-hidden="true" /> {t('calendar.addType')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Name */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.typeName')}</label>
            <div className="relative">
              <span className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2 text-fg-muted">
                <CurrentIcon size={16} aria-hidden="true" />
              </span>
              <input aria-label={t('calendar.typeName')} type="text" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={t('calendar.typeNamePlaceholder')} className={`${inputClass} ps-8`} />
            </div>
          </div>

          {/* Icon-Auswahl */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.typeIcon')}</label>
            <div className="grid grid-cols-8 gap-1.5 max-h-40 overflow-y-auto p-1">
              {BLOCK_TYPE_ICON_KEYS.map((key) => {
                const Ico = blockTypeIconComponent(key);
                const active = icon === key;
                return (
                  <button key={key} type="button" onClick={() => setIcon(key)}
                    aria-label={key} aria-pressed={active}
                    className={`flex items-center justify-center h-11 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-accent ${
                      active ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg hover:bg-surface-2"
                    }`}>
                    <Ico size={18} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Farbe */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <div className="flex items-center flex-wrap gap-2">
              {COLORS.map((c) => (
                <button key={c.id} type="button" onClick={() => setColor(c.id)}
                  aria-label={t(c.nameKey)} aria-pressed={color === c.id}
                  className={`w-7 h-7 rounded-full ${c.bg} transition-all focus-visible:ring-2 focus-visible:ring-accent ${
                    color === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110` : "opacity-60 hover:opacity-100"
                  }`} />
              ))}
            </div>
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
  blocks, onSave, onClose,
}: {
  blocks: TimeBlock[];
  onSave: (blocks: TimeBlock[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  const [editing, setEditing] = useState<TimeBlock[]>([...blocks]);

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
  const [addColor, setAddColor] = useState("blue");
  const [addBlockType, setAddBlockType] = useState<string>('work');

  // Maus/Stift greifen nach 5 px Weg; die Tastatur-Bedienung steckt fest in
  // `SortableList` (Griff fokussieren, Leertaste greift, Pfeile verschieben).
  const blockDragActivation = { distance: 5 };

  const toggleDay = (d: number) => {
    setAddDays((prev) => prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]);
  };

  const addBlock = () => {
    if (!addName.trim() || addDays.length === 0) return;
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
      doNotDisturb: addShowDnd ? { ...addDnd, enabled: true } : undefined,
      reminders: addReminders.length > 0 ? addReminders : undefined,
      exceptions: addExceptions.length > 0 ? addExceptions : undefined,
      color: addColor,
    };
    const next = [...editing, newBlock];
    setEditing(next);
    onSave(next);
    setAddName(""); setAddDays([]); setAddStart("09:00"); setAddEnd("17:00");
    setAddInterruptible(false); setAddBufferBefore(""); setAddBufferBeforeName("");
    setAddBufferAfter(""); setAddBufferAfterName("");
    setAddDnd({ enabled: false, allowedContacts: [], notificationMode: 'silent' });
    setAddShowDnd(false); setAddReminders([]); setAddExceptions([]); setAddShowBuffer(false);
    setAddShowInterruptible(false); setAddShowVacation(false); setAddColor("blue"); setAddBlockType('work');
  };

  // Jede bestätigte Änderung (Block-Speichern, Hinzufügen, Entfernen, Umsortieren)
  // wird sofort persistiert — es gibt keinen separaten „Speichern"-Knopf mehr, der
  // nichts tut. Auch keinen Fuß-Knopf: der hervorgehobene Knopf ist die Haupt-Aktion
  // (0.1.8), und Schließen ist keine. Verlassen wird über X, Zurück, Esc, Klick daneben.
  const updateBlock = (updated: TimeBlock) => {
    const next = editing.map((b) => b.id === updated.id ? updated : b);
    setEditing(next);
    onSave(next);
  };

  const removeBlock = (id: string) => {
    const next = editing.filter((b) => b.id !== id);
    setEditing(next);
    onSave(next);
  };

  const handleReorder = (from: number, to: number) => {
    const next = moveItem(editing, from, to);
    setEditing(next);
    onSave(next);
  };

  const inputClass = "w-full bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-fg [color-scheme:dark]";

  const renderAddBlockForm = (closeForm: () => void) => (
        <SettingsCard className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-fg-muted font-bold uppercase">{t('calendar.addTimeBlock')}</p>
            <button onClick={closeForm} aria-label={t('common.close')} className="p-1 rounded-full hover:bg-surface-2 text-fg-muted hover:text-fg-muted">
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          {/* Name */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.blockName')}</label>
            <input aria-label={t('calendar.blockNamePlaceholder')} type="text" value={addName} onChange={(e) => setAddName(e.target.value)}
              placeholder={t('calendar.blockNamePlaceholder')}
              className={inputClass} />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <button type="button" onClick={() => setShowTypeManager(true)}
                className="flex items-center gap-1 text-xs text-accent hover:text-accent focus-visible:ring-2 focus-visible:ring-accent rounded px-1">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </button>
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
            <div className="flex items-center gap-2">
              {COLORS.map((c) => (
                <button key={c.id} type="button" onClick={() => setAddColor(c.id)}
                  aria-label={t(c.nameKey)} aria-pressed={addColor === c.id}
                  className={`w-7 h-7 rounded-full ${c.bg} transition-all ${
                    addColor === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110` : "opacity-60 hover:opacity-100"
                  }`} />
              ))}
              <div className="relative">
                <input type="color" value={addColor.startsWith("#") ? addColor : "#3b82f6"}
                  onChange={(e) => setAddColor(e.target.value)}
                  className="w-7 h-7 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                  aria-label={t('calendar.colorPickerTitle')} title={t('calendar.colorPickerTitle')} />
                {addColor.startsWith("#") && (
                  <div className="absolute -top-1 -end-1 w-2.5 h-2.5 bg-accent rounded-full border border-line" />
                )}
              </div>
            </div>
          </div>

          {/* Weekday chips */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_INDICES.map((i) => (
                <button key={i} onClick={() => toggleDay(i)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                    addDays.includes(i) ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:text-fg"
                  }`}>
                  {WEEKDAYS_SHORT[i]}
                </button>
              ))}
            </div>
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-fg-muted mb-1 block">{t('calendar.from')}</label>
              <input aria-label={t('calendar.from')} type="time" value={addStart} onChange={(e) => setAddStart(e.target.value)} onFocus={(e) => e.target.select()} className={inputClass} />
            </div>
            <div>
              <label className="text-xs text-fg-muted mb-1 block">{t('calendar.to')}</label>
              <input aria-label={t('calendar.to')} type="time" value={addEnd} onChange={(e) => setAddEnd(e.target.value)} onFocus={(e) => e.target.select()} className={inputClass} />
            </div>
          </div>

          {/* Puffer — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setAddShowBuffer(!addShowBuffer)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                addShowBuffer ? "bg-warning-soft text-warning" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Timer size={14} />
                {t('calendar.bufferPill')} ▸ {addBufferBefore || addBufferAfter
                  ? [addBufferBefore && `${addBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, addBufferAfter && `${addBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
                  : t('calendar.bufferNone')}
              </span>
              {addShowBuffer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {addShowBuffer && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')} (min)</label>
                    <input aria-label={t('calendar.bufferBefore')} type="number" min="0" value={addBufferBefore} onChange={(e) => setAddBufferBefore(e.target.value)}
                      placeholder="0" className={inputClass} />
                  </div>
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferName')}</label>
                    <input aria-label={t('calendar.bufferNamePlaceholder')} type="text" value={addBufferBeforeName} onChange={(e) => setAddBufferBeforeName(e.target.value)}
                      placeholder={t('calendar.bufferNamePlaceholder')} className={inputClass} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')} (min)</label>
                    <input aria-label={t('calendar.bufferAfter')} type="number" min="0" value={addBufferAfter} onChange={(e) => setAddBufferAfter(e.target.value)}
                      placeholder="0" className={inputClass} />
                  </div>
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferName')}</label>
                    <input aria-label={t('calendar.bufferNamePlaceholder')} type="text" value={addBufferAfterName} onChange={(e) => setAddBufferAfterName(e.target.value)}
                      placeholder={t('calendar.bufferNamePlaceholder')} className={inputClass} />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Unterbrechbar — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setAddShowInterruptible(!addShowInterruptible)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                addShowInterruptible ? "bg-accent-soft text-accent" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Clock size={14} />
                {t('calendar.interruptiblePill')} ▸ {addInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
              </span>
              {addShowInterruptible ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {addShowInterruptible && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={addInterruptible} onChange={setAddInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
            )}
          </div>

          {/* Urlaub / Auszeit — collapsible pill for new block */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setAddShowVacation(!addShowVacation)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                addShowVacation ? "bg-icon-teal-soft text-icon-teal" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Palmtree size={14} aria-hidden="true" />
                {t('calendar.vacationPill')}{addExceptions.length > 0 ? ` ▸ ${addExceptions.length}` : ""}
              </span>
              {addShowVacation ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {addShowVacation && (
              <div className="px-3 pb-3 pt-2 bg-surface">
                <p className="text-xs text-fg-muted mb-2">{t('calendar.vacationHint')}</p>
                {addExceptions.length === 0 && (
                  <p className="text-xs text-fg-muted italic mb-1">{t('calendar.noVacation')}</p>
                )}
                {addExceptions.map((ex) => (
                  <div key={ex.id} className="flex items-center gap-2 mb-1">
                    <span className="text-xs text-fg-muted">
                      {ex.startDate === ex.endDate
                        ? ex.startDate.split("-").reverse().join(".")
                        : `${ex.startDate.split("-").reverse().join(".")} – ${ex.endDate.split("-").reverse().join(".")}`}
                    </span>
                    <button onClick={() => setAddExceptions(prev => prev.filter(e => e.id !== ex.id))}
                      aria-label={t('common.delete')}
                      className="p-0.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger">
                      <X size={12} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => {
                    const today = new Date().toISOString().slice(0, 10);
                    setAddExceptions(prev => [...prev, { id: `exc-${Date.now()}`, startDate: today, endDate: today }]);
                  }}
                  className="text-xs text-accent hover:text-accent font-medium"
                >
                  + {t('calendar.addVacation')}
                </button>
                {addExceptions.map((ex, idx) => (
                  <div key={`edit-${ex.id}`} className="grid grid-cols-2 gap-2 mt-1">
                    <div>
                      <label className="text-xs text-fg-muted block">{t('calendar.exceptionFrom')}</label>
                      <input aria-label={t('calendar.exceptionFrom')} type="date" value={ex.startDate}
                        onChange={(e) => {
                          const next = [...addExceptions];
                          next[idx] = { ...ex, startDate: e.target.value, endDate: ex.endDate < e.target.value ? e.target.value : ex.endDate };
                          setAddExceptions(next);
                        }}
                        className={inputClass} />
                    </div>
                    <div>
                      <label className="text-xs text-fg-muted block">{t('calendar.exceptionTo')}</label>
                      <input aria-label={t('calendar.exceptionTo')} type="date" value={ex.endDate} min={ex.startDate}
                        onChange={(e) => {
                          const next = [...addExceptions];
                          next[idx] = { ...ex, endDate: e.target.value };
                          setAddExceptions(next);
                        }}
                        className={inputClass} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Do Not Disturb — collapsible pill for new block */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => { setAddShowDnd(!addShowDnd); if (!addShowDnd) setAddDnd(prev => ({ ...prev, enabled: true })); }}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                addShowDnd ? "bg-icon-violet-soft text-icon-violet" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                {addShowDnd ? <BellOff size={14} /> : <Bell size={14} />}
                {t('calendar.dndLabel')} {addShowDnd ? t('calendar.dndActive') : t('calendar.dndOff')}
              </span>
              {addShowDnd ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {addShowDnd && (
              <div className="px-3 pb-3 bg-surface">
                <DndSettingsForm dnd={addDnd} onChange={setAddDnd} inputClass={inputClass} />
              </div>
            )}
          </div>

          {/* Reminders — collapsible pill */}
          <div className="rounded-xl border border-line overflow-hidden">
            <button
              onClick={() => setAddShowReminders(!addShowReminders)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium transition-colors ${
                addShowReminders ? "bg-accent-soft text-accent" : "bg-surface text-fg-muted hover:text-fg-muted"
              }`}
            >
              <span className="flex items-center gap-2">
                <Bell size={14} />
                {t('calendar.reminder')} · {tbReminderSummary(addReminders, t)}
              </span>
              {addShowReminders ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {addShowReminders && (
              <div className="px-3 pb-3 pt-2 bg-surface space-y-2">
                {addReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...addReminders];
                        next[idx] = { ...r, preset };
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
                      <input aria-label={t('calendar.reminderCustomValue')}
                        type="number"
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(e) => {
                          const next = [...addReminders];
                          next[idx] = { ...r, customMinutes: parseInt(e.target.value, 10) || 15 };
                          setAddReminders(next);
                        }}
                        className="w-20 px-2 py-2 bg-surface rounded-lg text-sm text-fg border border-line outline-none"
                      />
                    )}
                    <button onClick={() => setAddReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}
                      className="p-1.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger">
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => setAddReminders(prev => [...prev, { preset: '10min' }])}
                  className="text-xs text-accent hover:text-accent font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </button>
              </div>
            )}
          </div>

          <button onClick={() => { addBlock(); closeForm(); }}
            disabled={!addName.trim() || addDays.length === 0}
            className="w-full py-2 rounded-xl bg-surface-2 hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed text-fg text-sm font-bold transition-colors">
            + {t('calendar.addTimeBlock')}
          </button>
        </SettingsCard>
  );

  return (
    <EntityManagerSheet
      title={t('calendar.timeBlocks')}
      addLabel={t('calendar.addTimeBlock')}
      onClose={onClose}
      hint={editing.length > 0 ? t('calendar.priorityHint') : undefined}
      renderAddForm={renderAddBlockForm}
    >
      {editing.length === 0 && (
        <p className="text-sm text-fg-muted text-center py-4">{t('calendar.noTimeBlocks')}</p>
      )}
      <SortableList items={editing.map((b) => b.id)} onReorder={handleReorder} activation={blockDragActivation}>
        {editing.map((b, i) => (
          <SortableBlockItem key={b.id} block={b} index={i} weekdays={WEEKDAYS_SHORT} weekdayIndices={WEEKDAY_INDICES} onRemove={removeBlock} onUpdate={updateBlock} inputClass={inputClass}
            blockTypeDefs={blockTypeDefs} onManageTypes={() => setShowTypeManager(true)} />
        ))}
      </SortableList>
      {showTypeManager && (
        <BlockTypeManager
          defs={blockTypeDefs}
          onPersist={persistBlockType}
          onClose={() => setShowTypeManager(false)}
          inputClass={inputClass}
        />
      )}
    </EntityManagerSheet>
  );
}

// ── Birthday Manager (1148e) ────────────────────────────────────────────────

function parseBirthdayDE(str: string): { day: number; month: number; year?: number } | null {
  const parts = str.split('.');
  if (parts.length < 2) return null;
  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parts[2] ? parseInt(parts[2], 10) : undefined;
  if (isNaN(day) || isNaN(month) || day < 1 || day > 31 || month < 1 || month > 12) return null;
  return { day, month, year: year && !isNaN(year) ? year : undefined };
}

function birthdayToMMDD(day: number, month: number): string {
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function computeBirthdayAgeInfo(bd: CalendarBirthday): string | null {
  if (!bd.year) return null;
  const now = new Date();
  const [mm, dd] = bd.date.split('-').map((s) => parseInt(s, 10));
  const thisYearDate = new Date(now.getFullYear(), mm - 1, dd);
  // Strikt `>`: am Geburtstag selbst ist er nicht mehr „in Zukunft", die Person
  // hat heute Geburtstag und ist damit das neue Alter (§5.47).
  const isFuture = thisYearDate > new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const turnsNow = now.getFullYear() - bd.year;
  const currentAge = isFuture ? turnsNow - 1 : turnsNow;
  const nextAge = isFuture ? turnsNow : turnsNow + 1;
  return `${currentAge} Jahre · wird ${nextAge}`;
}

const BIRTHDAY_REMINDER_INPUT_CLASS =
  "w-full px-3 py-2 bg-surface rounded-lg text-sm text-fg border border-line focus:border-icon-pink focus:ring-1 focus:ring-icon-pink outline-none transition-colors";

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
    if (
      isNaN(year) || isNaN(month) || isNaN(day) ||
      month < 1 || month > 12 || day < 1 || day > 31
    ) return;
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
        <input aria-label={t('calendar.bdNamePlaceholder')}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('calendar.bdNamePlaceholder')}
          className={BIRTHDAY_REMINDER_INPUT_CLASS}
          autoFocus={autoFocusName}
        />
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-1 block">{t('calendar.date')}</label>
        <input aria-label={t('calendar.date')}
          type="date"
          value={dateStr}
          onChange={(e) => setDateStr(e.target.value)}
          className={BIRTHDAY_REMINDER_INPUT_CLASS}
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
        <input aria-label={t('calendar.notePlaceholder')}
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('calendar.notePlaceholder')}
          className={BIRTHDAY_REMINDER_INPUT_CLASS}
        />
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-2 block">{t('calendarSettings.bdColor')}</label>
        <div className="flex flex-wrap gap-2 items-center">
          {COLORS.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setColor(c.id)}
              className={`w-9 h-9 rounded-full ${c.bg} transition-transform ${color === c.id ? `ring-2 ring-offset-2 ring-offset-gray-900 ${c.ring}` : 'hover:scale-110'}`}
              aria-label={t(c.nameKey)}
              aria-pressed={color === c.id}
            />
          ))}
          <div className="relative">
            <input
              type="color"
              value={color.startsWith('#') ? color : '#ec4899'}
              onChange={(e) => setColor(e.target.value)}
              className="w-9 h-9 rounded-full cursor-pointer border-2 border-line"
              aria-label={t('calendar.colorPickerTitle')}
              title={t('calendar.colorPickerTitle')}
            />
            {color.startsWith('#') && (
              <div className="absolute -top-1 -end-1 w-3 h-3 bg-accent rounded-full border border-line" />
            )}
          </div>
        </div>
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
                onChange={(preset) => setReminders(prev => prev.map((old, i) => i === idx ? { ...old, preset } : old))}
                ariaLabel={t('calendar.reminder')}
                className="flex-1"
                options={REMINDER_PRESETS.map(p => ({
                  value: p.value as BirthdayReminderPreset,
                  label: p.label,
                }))}
              />
              {r.preset === 'custom' && (
                <input aria-label={t('calendar.reminderCustomValue')}
                  type="number"
                  min={1}
                  value={r.customMinutes ?? 60}
                  onChange={(e) => setReminders(prev => prev.map((old, i) => i === idx ? { ...old, customMinutes: parseInt(e.target.value, 10) || 60 } : old))}
                  className="w-20 px-2 py-2 bg-surface rounded-lg text-sm text-fg border border-line outline-none"
                />
              )}
              <button onClick={() => setReminders(prev => prev.filter((_, i) => i !== idx))} aria-label={t('common.delete')} className="p-1.5 rounded-full hover:bg-surface text-fg-muted hover:text-danger">
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            onClick={() => setReminders(prev => [...prev, { preset: '1day' }])}
            className="text-xs text-icon-pink hover:text-icon-pink font-medium"
          >
            + {t('calendar.bdAddReminder')}
          </button>
        </div>
      </div>

      <button
        onClick={handleSave}
        disabled={!name.trim() || !dateStr}
        className="w-full py-3 rounded-xl bg-icon-pink-solid text-white font-bold text-sm hover:bg-icon-pink-solid transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        <Check size={16} />
        {submitLabel}
      </button>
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
        <input aria-label={t('calendar.bdSearchContacts')}
          type="text"
          value={importFilter}
          onChange={(e) => setImportFilter(e.target.value)}
          placeholder={t('calendar.bdSearchContacts')}
          className={`${BIRTHDAY_REMINDER_INPUT_CLASS} flex-1`}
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
            <button
              onClick={selectAll}
              className="text-xs text-icon-pink hover:text-icon-pink font-medium mb-1"
            >
              {t('calendar.bdSelectAll')}
            </button>
            {filteredContacts.map(({ contact, parsed }) => {
              const selected = selectedContactIds.has(contact.id);
              return (
                <button
                  key={contact.id}
                  onClick={() => toggleContact(contact.id)}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl transition-colors text-start ${
                    selected ? 'bg-icon-pink-soft ring-1 ring-icon-pink' : 'bg-surface hover:bg-surface-2'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    selected ? 'border-icon-pink bg-icon-pink-solid' : 'border-line'
                  }`}>
                    {selected && <Check size={12} className="text-fg" />}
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

      <button
        onClick={handleImport}
        disabled={selectedContactIds.size === 0}
        className="w-full py-3 rounded-xl bg-icon-pink-solid text-white font-bold text-sm hover:bg-icon-pink-solid transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {t('calendar.bdImportBtn', { count: selectedContactIds.size })}
      </button>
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
    const ageInfo = computeBirthdayAgeInfo(bd);
    const [mm, dd] = bd.date.split('-');
    const dateLabel = `${dd}.${mm}.${bd.year ?? ''}`.replace(/\.$/, '');
    const colorPreset = COLORS.find(c => c.id === bd.color);
    const dotStyle = bd.color?.startsWith('#') ? { backgroundColor: bd.color } : undefined;
    const dotClass = colorPreset?.dot ?? (bd.color ? '' : 'bg-icon-pink-solid');
    return (
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass}`}
          style={dotStyle}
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
            preview={renderPreview(bd)}
            defaultOpen={bd.id === defaultOpenId}
            onDelete={() => onDelete(bd.id)}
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
      <div className="flex gap-1 bg-surface rounded-xl p-1">
        <button
          onClick={() => setTab('import')}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
            tab === 'import' ? 'bg-icon-pink-solid text-white' : 'text-fg-muted hover:text-fg'
          }`}
        >
          <Import size={14} />
          {t('calendar.bdImport')}
        </button>
        <button
          onClick={() => setTab('manual')}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
            tab === 'manual' ? 'bg-icon-pink-solid text-white' : 'text-fg-muted hover:text-fg'
          }`}
        >
          <PenLine size={14} />
          {t('calendar.bdManual')}
        </button>
      </div>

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
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 30, stiffness: 350 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-background rounded-t-3xl border-t border-line p-5 pb-[calc(1.25rem_+_env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold flex items-center gap-2 text-danger">
            <AlertTriangle size={18} />
            {t('calendar.conflictModalTitle')}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Schliessen"><X size={18} aria-hidden="true" /></Button>
        </div>

        {altProposals.length > 0 && (
          <div className="mb-4">
            <div className="text-xs font-bold text-fg-muted uppercase mb-2">{t('calendar.altInboxTitle')}</div>
            <div className="space-y-2">
              {altProposals.map((p) => (
                <div key={p.proposalId} className="rounded-xl bg-warning-soft border border-warning/30 p-3">
                  <div className="text-xs text-warning font-bold mb-1">
                    {p.kind === 'counter' ? t('calendar.altKindCounter') : t('calendar.altKindDecline')} — {p.fromName}
                  </div>
                  {p.kind === 'counter' && p.counterDate && p.counterStartTime && (
                    <div className="text-sm text-fg">
                      {p.counterDate} · {p.counterStartTime}
                      {p.counterDurationMinutes ? ` (${p.counterDurationMinutes} Min)` : ''}
                    </div>
                  )}
                  {p.note && <div className="text-xs text-fg-muted mt-1">{p.note}</div>}
                  <div className="flex gap-2 mt-2">
                    {p.kind === 'counter' && (
                      <button
                        onClick={() => onApplyIncomingAlt(p)}
                        className="px-3 py-1.5 rounded-lg bg-accent hover:bg-accent/90 text-accent-fg text-xs font-bold"
                      >
                        {t('calendar.altApply')}
                      </button>
                    )}
                    <button
                      onClick={() => onDismissIncomingAlt(p)}
                      className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold"
                    >
                      {t('calendar.altDismiss')}
                    </button>
                  </div>
                </div>
              ))}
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
            const proposeOpenFor = proposeFor?.key === c.key ? proposeFor.ev : null;

            return (
              <div key={c.key} className="rounded-xl bg-surface border border-line p-3">
                <div className="text-[10px] font-bold uppercase text-danger mb-1">{kindLabel(c.kind)} · {c.date}</div>
                <div className="text-sm text-fg">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold truncate">{c.a.title}</span>
                    <span className="tabular-nums text-fg-muted text-xs shrink-0">{c.a.startTime} ({eventPriority(c.a)})</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold truncate">{c.b.title}</span>
                    <span className="tabular-nums text-fg-muted text-xs shrink-0">{c.b.startTime} ({eventPriority(c.b)})</span>
                  </div>
                </div>
                <p className="text-[11px] text-fg-muted italic mt-2">{advice}</p>

                {!proposeOpenFor && (
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    <button
                      onClick={() => onAccept(c)}
                      className="px-3 py-1.5 rounded-lg bg-accent hover:bg-accent/90 text-accent-fg text-xs font-bold"
                    >
                      {t('calendar.conflictActionAccept')}
                    </button>
                    {hasActionableTarget && (
                      <Button
                        size="sm"
                        onClick={() => onDecline(c, suggestedTarget)}
                        className="bg-danger hover:bg-danger/90 focus-visible:ring-danger text-xs font-bold"
                      >
                        {t('calendar.conflictActionDecline')}
                      </Button>
                    )}
                    {hasActionableTarget && (
                      <Button
                        size="sm"
                        onClick={() => openPropose(c, suggestedTarget)}
                        className="bg-accent text-xs font-bold"
                      >
                        {t('calendar.conflictActionPropose')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onIgnore(c)}
                      className="bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold"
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
                      <input aria-label={t('calendar.date')}
                        type="date"
                        value={propDate}
                        onChange={(e) => setPropDate(e.target.value)}
                        className="px-2 py-1.5 rounded-lg bg-surface border border-line text-fg text-xs [color-scheme:dark]"
                      />
                      <input aria-label={t('calendar.time')}
                        type="text"
                        inputMode="numeric"
                        placeholder="hh:mm"
                        value={propStart}
                        onChange={(e) => setPropStart(e.target.value)}
                        onFocus={(e) => e.target.select()}
                        onBlur={(e) => {
                          const f = formatTimeInput(e.target.value);
                          if (f) setPropStart(f);
                        }}
                        className="px-2 py-1.5 rounded-lg bg-surface border border-line text-fg text-xs tabular-nums"
                      />
                      <input aria-label={t('calendar.duration')}
                        type="number"
                        min={5}
                        max={1440}
                        step={5}
                        value={propDuration}
                        onChange={(e) => setPropDuration(Math.max(5, parseInt(e.target.value) || 60))}
                        className="px-2 py-1.5 rounded-lg bg-surface border border-line text-fg text-xs tabular-nums"
                      />
                    </div>
                    <textarea aria-label={t('calendar.conflictProposeNote')}
                      value={propNote}
                      onChange={(e) => setPropNote(e.target.value)}
                      placeholder={t('calendar.conflictProposeNote')}
                      className="w-full px-2 py-1.5 rounded-lg bg-surface border border-line text-fg text-xs resize-none"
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
                        className="bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold"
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
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        className="w-full sm:max-w-md bg-background border border-icon-pink/30 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 flex items-center justify-between bg-icon-pink-soft border-b border-icon-pink/30">
          <h2 className="text-base font-bold text-icon-pink">{t('calendar.proposal.title')}</h2>
          <button onClick={onClose} aria-label={t('common.close')} className="text-icon-pink hover:text-fg p-1 rounded-full">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <label className="block">
            <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldTitle')}</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('calendar.proposal.placeholderTitle')}
              className="mt-1 w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:border-icon-pink outline-none"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldDate')}</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:border-icon-pink outline-none [color-scheme:dark]"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldStartTime')}</span>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                onFocus={(e) => e.target.select()}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:border-icon-pink outline-none [color-scheme:dark]"
              />
            </label>
          </div>
          <div>
            <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldDuration')}</span>
            <div className="mt-1 grid grid-cols-4 gap-2">
              {(["30min", "1h", "2h", "allday"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDuration(d)}
                  className={`px-2 py-2 rounded-lg text-xs font-medium transition-colors ${
                    duration === d
                      ? "bg-icon-pink-solid text-white"
                      : "bg-surface text-fg-muted hover:bg-surface-2"
                  }`}
                >
                  {t(`calendar.proposal.duration.${d}`)}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldNote')}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('calendar.proposal.placeholderNote')}
              rows={2}
              className="mt-1 w-full px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:border-icon-pink outline-none resize-none"
            />
          </label>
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
        <div className="px-5 py-3 bg-background border-t border-line flex gap-2 justify-end">
          <button onClick={onClose} className="px-3 py-2 rounded-lg bg-surface hover:bg-surface-2 text-fg-muted text-xs font-bold">
            {t('common.cancel')}
          </button>
          <button
            onClick={submit}
            disabled={!canSubmit}
            className="px-4 py-2 rounded-lg bg-icon-pink-solid hover:bg-icon-pink-solid disabled:bg-icon-pink-soft disabled:cursor-not-allowed text-white text-xs font-bold"
          >
            {t('calendar.proposal.send')}
          </button>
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
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-background border border-icon-pink/30 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 flex items-center justify-between bg-icon-pink-soft border-b border-icon-pink/30">
          <h2 className="text-base font-bold text-icon-pink">{t('calendar.proposal.inboxTitle')}</h2>
          <button onClick={onClose} aria-label={t('common.close')} className="text-icon-pink hover:text-fg p-1 rounded-full">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-3 overflow-y-auto">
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
                  {t('calendar.proposal.fromChild', { name: entry.childName ?? entry.childDeviceId })}
                </div>
                {entry.note && (
                  <p className="text-xs text-fg-muted bg-background rounded-lg p-2 border border-line">{entry.note}</p>
                )}
                {!isDeclining ? (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => onApprove(entry)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-accent hover:bg-accent text-accent-fg text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Check size={14} />
                      {t('calendar.proposal.approve')}
                    </button>
                    <button
                      onClick={() => { setDeclineFor(entry.proposalId); setDeclineNote(""); }}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <XCircle size={14} />
                      {t('calendar.proposal.decline')}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1 border-t border-line">
                    <textarea aria-label={t('calendar.proposal.declinePlaceholder')}
                      value={declineNote}
                      onChange={(e) => setDeclineNote(e.target.value)}
                      placeholder={t('calendar.proposal.declinePlaceholder')}
                      rows={2}
                      className="w-full px-2 py-1.5 rounded-lg bg-background border border-line text-fg text-xs resize-none focus:border-icon-pink outline-none"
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
                        className="bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs font-bold"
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
