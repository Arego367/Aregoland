/**
 * TaskEditorModal — voller CRUD-Editor für Tasks (Alltag-Modul).
 *
 * Eine eigene Seite unter dem einen App-Kopf (0.1.1, 3694), seit 4390 gebaut
 * wie „Neuer Termin" (0.1.113 „second round"): offen stehen die Gruppen
 * „Wann" (Titel, Fälligkeitsdatum, Wiederholen) und „Wer & Was" (Einladen,
 * Beschreibung), alles Seltene liegt in EINER Karte „Weitere Angaben"
 * (Priorität · Erinnerung · Liste · Farbe · Zeitblock · Wartet auf …). Unten
 * fest ein Knopf „Aufgabe erstellen", nie gesperrt — ohne Titel heißt die
 * Aufgabe „Aufgabe". Kein Zahnrad, keine Einstellung der Karten mehr.
 *
 * Wird von DayView geöffnet sowohl beim Anlegen ("+ Aufgabe", "+ Eintrag" einer Liste)
 * als auch beim Tap auf eine bestehende Aufgabe oder ein Listen-Item.
 *
 * Recurrence-Hinweis: braucht ein Fälligkeitsdatum als Anker — wenn keins gesetzt
 * ist, steht der Schalter „Wiederholen" grau, und die Regel wird beim Speichern
 * verworfen.
 */

import { type EditorTaskPhoto } from "./task-photos";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { getAttachment, newAttachmentId } from "@/app/lib/group-attachments";
import { DEFAULT_REMINDER_MINUTES, newReminderRow, ruleToRow, savedTaskReminders, type ReminderChoice, type ReminderRow } from "./task-reminder-rows";
import { loadPersistedChats } from "@/app/lib/chats";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { appLocale } from "@/app/lib/clock-format";
import { useContext, useEffect, useState, useMemo } from "react";
import { ColumnPageOpenContext, ColumnSlotContext, useColumnPage, useColumnPageSlot } from "./column-slot";
import { createPortal } from "react-dom";
import SelectField from "./SelectField";
import { useDraft } from "@/app/hooks/use-draft";
import { useTranslation } from "@/i18n/react";
import { ownDisplayName, resolvePeerLabel } from "@/app/lib/app-helpers";
import {
  X,
  Trash2,
  Lock,
  CornerDownRight,
  ChevronRight,
  CalendarDays,
  ListChecks,
  SquareCheck,
  Sparkles,
  Users,
  Plus,
  SlidersHorizontal,
  Camera,
  Copy,
  Check,
} from "lucide-react";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import type {
  Task,
  TaskList,
  TaskReminder,
  TaskDependency,
  TimeBlock,
  CalendarEvent,
} from "@/app/types";
import {
  clampTaskPriority,
  TASK_PRIORITY_MIN,
  TASK_PRIORITY_MAX,
  TASK_PRIORITY_DEFAULT,
} from "@/app/types";
import {
  effectiveTaskPriority,
  taskDependencies,
  isCalendarEventPast,
  ownDeviceIds,
} from "@/app/lib/tasks";
import { isRRuleEditableInForm, rruleLabel } from "@/app/lib/rrule";
import { eventDatesInRange } from "@/app/lib/event-span";
import Button from "./Button";
import CollapsibleSection, { SectionRow } from "./CollapsibleSection";
import { FormGroup, FormPart, FormHead } from "./FormGroup";
import RepeatPart, { repeatFollowAnchor, repeatFromRRule, repeatToRRule, repeatUntilError, type RepeatValue } from "./RepeatPart";
import Badge from "./Badge";
import AddEntryButton from "./AddEntryButton";
import TextField from "./TextField";
import NumberField from "./NumberField";
import EventColorField from "./EventColorField";
import ChoicePills from "./ChoicePills";
import SettingRow from "./SettingRow";
import SectionTile from "./SectionTile";
import HelpLink from "./HelpLink";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import { shortColorName, toEventColor } from "@/app/lib/event-colors";
import NoticeBox from "./NoticeBox";
import TaskListEditorModal, { type TaskListEditorPatch } from "./TaskListEditorModal";
import { onePerPerson, togglePerson } from "@/app/lib/person-picker";
import { TaskSendingLine } from "./SendingLine";
import { useViewerCandidates } from "./GroupVisibilityPart";
import PeoplePart, { SELF_ROW, type PersonRow } from "./PeoplePart";
import { taskViewOnly } from "@/app/lib/task-invitations";

export interface TaskEditorPatch {
  /** 4698: a house task's points (only with `house.rewardActive`). */
  rewardPoints?: number;
  /** 4698 (0.1.119): every photo the task keeps — new ones with their picture. */
  photos?: EditorTaskPhoto[];
  title: string;
  dueDate?: string;
  listId?: string;
  description?: string;
  color?: string;
  reminder?: TaskReminder;
  /** 4894: every reminder row (the appointment's way); `reminder` is its first due-date row. */
  reminders?: TaskReminder[];
  recurrence?: string;
  /** DeviceIds, mit denen die Aufgabe geteilt wird (1108d). */
  invitedMemberIds?: string[];
  /** Blocker-Liste „Wartet auf …" (1155b → 805). `null` = alle entfernen,
   *  `undefined` = unverändert. */
  dependsOn?: TaskDependency[] | null;
  /** Multi-Tap-Schalter (1155b). Nur sinnvoll bei `recurrence`. */
  allowMultiTap?: boolean;
  /** 5267: „Wie oft am Tag" with „Mehrmals am Tag erledigen" on. */
  timesPerDay?: number;
  /** 5267: the „Bis" time HH:MM with „Muss bis zu einer Uhrzeit erledigt sein" on (needs `dueDate`). */
  dueTime?: string;
  /** 5267x: „Abwechselnd erledigen" — the order, the first one starts (only with a series). */
  turns?: { order: string[] };
  /** Zeitblock-Zuordnung (5.58) — TimeBlock-ID oder `undefined` = kein Block. */
  timeBlockId?: string;
  /** Priorität 1–10 (803). Höher = wichtiger; 5 = neutral. */
  priority?: number;
  /** „mit Prio"-Schalter (803). Nur sinnvoll bei `recurrence`. */
  priorityEscalation?: boolean;
  /** Freigabe-Schalter „Erledigung muss ich bestätigen" (5.60). Nur sinnvoll
   *  bei geteilten Aufgaben ohne `recurrence` — sonst verworfen. */
  requiresApproval?: boolean;
  /** Macht der Ersteller selbst mit (5.65)? `false` = er stellt die Aufgabe nur
   *  (bleibt Urheber `invitedBy`), ist aber kein Erlediger. Nur bei geteilten
   *  Aufgaben; Default `true` (unverändertes Verhalten). */
  includeSelf?: boolean;
  /** 4115t: the Kreis group the task was made in (kept on the task). */
  groupId?: string;
  /** 4894: a house task's „Für alle im Haus sichtbar" (only with `house`). */
  visibleToAll?: boolean;
  /**
   * 4115t: group members who are not invited but may see the task, view only
   * (one id per person). `undefined` = none.
   */
  viewerIds?: string[];
}

/** 5267: a blocker made here („Vorher …") or a linked one („Wartet auf …"); no narrowing on purpose. */
const isDraftBlocker = (b: BlockerEntry): boolean => b.kind === 'draft';

export interface ContactPickerEntry {
  deviceId: string;
  /**
   * Der Name, der als Mitglieds-Name GESPEICHERT und mit der Aufgabe/Liste
   * VERSCHICKT wird — ohne meinen rein lokalen Spitznamen (732).
   */
  displayName: string;
  /**
   * 732 (Forgejo #70): Was im Picker ANGEZEIGT wird — hier gewinnt mein
   * eigener lokaler Spitzname. Fehlt er, gilt `displayName`.
   */
  label?: string;
}

interface Props {
  initial: Task | null;
  defaultDueDate?: string;
  defaultListId?: string;
  /** Vorbelegte Mitglieder beim NEU-Anlegen (z.B. Kreis-Mitglieder) — abwählbar. */
  defaultInvitedMemberIds?: string[];
  /**
   * Vorbelegung für „Ich mache selbst mit" beim NEU-Anlegen (5.66) — kommt aus
   * der Kreis-Zuweisung, in der ich mich schon ausgetragen habe. Default an.
   */
  defaultIncludeSelf?: boolean;
  /** 4115t: the Kreis group a NEW task is made in (an existing one carries `groupId`). */
  defaultGroupId?: string;
  /**
   * 4698 (0.1.119): the line above the people of „Wer & was" — where they come
   * from („Aus deinen Kontakten", „Nur Mitglieder von …").
   */
  peopleHint?: string;
  /**
   * 4698 (0.1.119): the window for a house task — a house task holds title,
   * due date, repetition, its people, description and, where the house has
   * rewards, its points; what it cannot hold is not offered.
   */
  house?: { rewardActive: boolean; rewardPoints: number; name?: string; visibleToAll?: boolean };
  lists: TaskList[];
  /** Zeitblöcke für die Zuordnungs-Auswahl (5.58). Alle Blöcke wählbar — auch
   *  nicht-unterbrechbare wie Arbeit oder Schlaf. Ohne Prop kein Picker. */
  timeBlocks?: TimeBlock[];
  /** Eigene deviceId — wird beim Speichern in `invitedMembers` aufgenommen,
   *  damit der Sender selbst eigene Stati pflegen kann (1108d). */
  myDeviceId?: string;
  /** Verfügbare Kontakte für den Mitglieder-Picker (1108d) — EINE ZEILE JE
   *  MENSCH, nicht je Gerät (`contactPersonRows`, 1967b). Die Aufgabe meint den
   *  Menschen, so wie der Termin seit 1645k. */
  contacts?: ContactPickerEntry[];
  /**
   * Whether two device ids are provably the same person — comes with the rows
   * (`contactPersonRows().samePerson`, 1967b) and is NOT optional: a caller who
   * forgot it would silently lose the fold, and the picker would be back to one
   * row per device. A stored selection can still carry a sibling id from before
   * the fold, so the choice is compared through this, never with `===`.
   */
  samePerson: (a: string, b: string) => boolean;
  /** Alle Tasks (für Blocker-Picker + Sub-Aufgaben-Liste, 1155b). */
  allTasks?: Task[];
  /** Termine als Blocker-Quellen (805) — „Wartet auf Termin X". Ohne Prop
   *  bietet der Picker keine Termine an. */
  calendarEvents?: CalendarEvent[];
  /** Schnell-Anlage (805): legt beim SPEICHERN einen neuen Eintrag an (Titel +
   *  optionale Ziel-Liste) und liefert ihn zurück — der Editor verknüpft ihn
   *  als Blocker. Der Parent kapselt dabei seine Mitglieder-Vererbung für
   *  geteilte Listen. Ohne Callback keine Schnell-Anlage-Zeile. */
  onCreateBlockerTask?: (draft: { title: string; listId?: string }) => Task | undefined;
  /**
   * Neue Liste aus diesem Dialog heraus (Support #103). Der Editor zeigt die
   * vorhandene Anlege-Maske als gestapeltes Blatt und wählt die zurückgegebene
   * Liste anschließend aus. Der Aufrufer legt an und kapselt dabei seinen
   * Einladungs-Pfad. Ohne Callback kein Anlege-Knopf.
   */
  onCreateTaskList?: (input: TaskListEditorPatch) => TaskList | undefined;
  /**
   * Neuer Zeitblock aus diesem Dialog heraus (Support #103). Anders als bei der
   * Liste öffnet hier der AUFRUFER die Maske: der Zeitblock-Editor lebt in
   * `CalendarScreen`, und das rendert diesen Dialog — ein Import wäre ein Ring.
   * Sobald der Block steht, meldet der Aufrufer seine Id über `onCreated`
   * zurück, und der Editor wählt ihn aus. Ohne Callback kein Anlege-Knopf.
   */
  onCreateTimeBlock?: (onCreated: (blockId: string) => void) => void;
  /** Fügt eine Sub-Aufgabe zum aktuellen Task hinzu (Parent-Component-Pfad).
   *  Nur sinnvoll, wenn `initial` gesetzt ist und kein Sub-/Listen-Item. */
  onAddSubtask?: (title: string) => void;
  /** Öffnet eine Sub-Aufgabe im Editor (Parent-Component-Pfad, 1155b). */
  onOpenSubtask?: (sub: Task) => void;
  /** True, wenn die Aufgabe von jemand anderem eingeladen wurde — Mitglieder-
   *  Picker bleibt sichtbar (Stati anschauen), Edits sind aber gesperrt. */
  readOnly?: boolean;
  /** The one app header's account menu (0.1.1) — the editor is a page of its own (3694). */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  /** „Mehr zu Aufgaben" at the end of the page; without it the help link shows nothing. */
  onOpenHelp?: () => void;
  onSave: (input: TaskEditorPatch) => void;
  /**
   * 4894 (card 0.1.119): „Duplizieren" — the page turns into „Neue Aufgabe"
   * with everything filled in, and „Aufgabe erstellen" hands the copy here.
   * Without it there is no „Duplizieren".
   */
  onSaveAsNew?: (input: TaskEditorPatch) => void;
  onDelete?: () => void;
  onClose: () => void;
}


function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Minuten seit Mitternacht → "HH:MM" für die Uhrzeit-Form des Eingabefelds (0.1.37). */
function minutesToHHMM(m: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.floor(m)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/** "HH:MM" → Minuten seit Mitternacht (0–1439). */
function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(":").map((p) => parseInt(p, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return DEFAULT_REMINDER_MINUTES;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

type TFn = (key: string, opts?: Record<string, unknown>) => string;

function reminderChoiceLabel(row: ReminderRow, t: TFn): string {
  switch (row.choice) {
    case "day1": return t("calendar.rem1day");
    case "week1": return t("day.reminderWeekBefore");
    case "custom": return t("calendar.customReminderValue", {
      value: Math.max(1, Math.floor(row.customN)),
      unit: t(row.customUnit === "weeks" ? "calendar.unitWeeks" : "calendar.unitDays"),
    });
    case "date": return row.date ? new Date(`${row.date}T00:00:00`).toLocaleDateString(appLocale()) : t("day.reminderOnDate");
    default: return t("day.reminderOnDue");
  }
}

// ── Blocker-Picker (1155b → 805: mehrere Einträge + Termin-Quellen) ─────────

/**
 * Editor-Sicht auf einen Blocker („Wartet auf …"):
 *  - `task`: bestehende Aufgabe / Listen-Eintrag mit Count-/Zeit-Schwelle
 *  - `event`: Termin — erfüllt, sobald er vorbei ist
 *  - `draft`: noch nicht angelegter Eintrag (Schnell-Anlage „Hammer bei
 *    Bauhaus") — wird erst beim Speichern über `onCreateBlockerTask` real.
 */
type BlockerEntry =
  | {
      kind: 'task';
      sourceTaskId: string;
      mode: 'COUNT' | 'TIME';
      threshold: number;
      intervalDays: number;
      lastResolvedAt?: string;
    }
  | { kind: 'event'; sourceEventId: string; sourceEventDate?: string }
  | { kind: 'draft'; draftId: string; title: string; listId?: string };

const DEFAULT_TRIGGER_COUNT = 1;
const DEFAULT_TRIGGER_DAYS = 30;

function dependenciesToBlockers(deps: TaskDependency[] | undefined): BlockerEntry[] {
  const out: BlockerEntry[] = [];
  // Dedupe pro Quelle — doppelte Einträge auf dieselbe Quelle (Sync-/Bestand-
  // Kanten) sind bei UND-Logik bedeutungslos und würden React-Keys kollidieren.
  const seen = new Set<string>();
  for (const dep of deps ?? []) {
    if (dep.sourceEventId) {
      if (seen.has(`e:${dep.sourceEventId}`)) continue;
      seen.add(`e:${dep.sourceEventId}`);
      out.push({
        kind: 'event',
        sourceEventId: dep.sourceEventId,
        sourceEventDate: dep.sourceEventDate,
      });
    } else if (dep.sourceTaskId) {
      if (seen.has(`t:${dep.sourceTaskId}`)) continue;
      seen.add(`t:${dep.sourceTaskId}`);
      const timeMode = dep.intervalDays != null && dep.intervalDays > 0;
      out.push({
        kind: 'task',
        sourceTaskId: dep.sourceTaskId,
        mode: timeMode ? 'TIME' : 'COUNT',
        threshold: dep.threshold ?? DEFAULT_TRIGGER_COUNT,
        intervalDays: timeMode ? dep.intervalDays! : DEFAULT_TRIGGER_DAYS,
        lastResolvedAt: dep.lastResolvedAt,
      });
    }
  }
  return out;
}

function blockerToDependency(b: BlockerEntry): TaskDependency | null {
  if (b.kind === 'event') {
    return { sourceEventId: b.sourceEventId, sourceEventDate: b.sourceEventDate };
  }
  if (b.kind === 'task') {
    if (b.mode === 'TIME') {
      return {
        sourceTaskId: b.sourceTaskId,
        intervalDays: Math.max(1, Math.floor(b.intervalDays)),
        lastResolvedAt: b.lastResolvedAt,
      };
    }
    return {
      sourceTaskId: b.sourceTaskId,
      threshold: Math.max(1, Math.floor(b.threshold)),
      lastResolvedAt: b.lastResolvedAt,
    };
  }
  return null; // Drafts löst handleSave über onCreateBlockerTask auf.
}

/**
 * Die eine Flaeche fuer JEDE Blocker-Zeile — aufklappend oder nicht (0.1.36).
 * Bewusst eine Konstante: traegt eine der beiden Bauarten eine andere Klasse,
 * ist genau das Zwei-Bauarten-Problem zurueck, das die geteilte Zeilen-
 * Grundlage loesen soll.
 */
const BLOCKER_ROW_CLASS = "rounded-xl bg-surface border border-line overflow-hidden";

const noop = () => {};

/** The one id a multi-select change added or removed. */
const changedId = (before: string[], after: string[]) =>
  after.find((id) => !before.includes(id)) ?? before.find((id) => !after.includes(id));


export default function TaskEditorModal({
  initial,
  defaultDueDate,
  defaultListId,
  defaultInvitedMemberIds,
  defaultIncludeSelf,
  defaultGroupId,
  peopleHint,
  house,
  lists,
  timeBlocks,
  myDeviceId,
  contacts,
  samePerson,
  allTasks,
  calendarEvents,
  onCreateBlockerTask,
  onCreateTaskList,
  onCreateTimeBlock,
  onAddSubtask,
  onOpenSubtask,
  readOnly,
  onOpenProfile = noop,
  onOpenQRCode = noop,
  onOpenSettings = noop,
  onOpenHelp,
  onSave,
  onSaveAsNew,
  onDelete,
  onClose,
}: Props) {
  const columnPage = useColumnPage("task");
  const pageSlot = useColumnPageSlot("task");
  // 4873ag: a list made from here stands as the next column, not over this page.
  const listColumn = useColumnPage("list");
  const { t } = useTranslation();
  // Support #91: Bei einer NEUEN Aufgabe überleben Titel und Beschreibung das
  // Schließen des Editors und einen Neuaufbau der Oberfläche. Beim Bearbeiten
  // einer bestehenden Aufgabe bewusst nicht: dort steht der Text schon in der
  // Aufgabe, und ein wiederhergestellter Entwurf würde später als NEUE Aufgabe
  // landen (Dopplung).
  const draftKey = initial ? null : "task-new";
  const [title, setTitle, clearTitleDraft] = useDraft(draftKey ? `${draftKey}-title` : null, initial?.title ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? defaultDueDate ?? "");
  const [listId, setListId] = useState(initial?.listId ?? defaultListId ?? "");
  // Zeitblock-Zuordnung (5.58). Zeigt der gespeicherte Wert auf einen
  // gelöschten Block, bleibt er als Platzhalter-Option erhalten, bis der Nutzer
  // manuell neu wählt (gleiches Muster wie der Block-Typ-Selector, 5.10.7).
  const [timeBlockId, setTimeBlockId] = useState(initial?.timeBlockId ?? "");
  // Anlege-Maske für eine neue Liste (Support #103) — liegt als gestapeltes
  // Blatt über diesem Dialog, damit die halb ausgefüllte Aufgabe stehen bleibt.
  const [creatingList, setCreatingList] = useState(false);
  // 4873ag: the list made from here is Alltag's level 3 (0.1.120).
  const notePageOpen = useContext(ColumnPageOpenContext);
  useEffect(() => {
    notePageOpen?.("list", creatingList);
    return () => notePageOpen?.("list", false);
  }, [creatingList, notePageOpen]);
  // 4698: a house task's points.
  const [rewardPoints, setRewardPoints] = useState<number>(() => house?.rewardPoints ?? 0);
  // 4698 (0.1.119): „Fotos (optional)" — kept ones by reference, new ones with their picture.
  const [photos, setPhotos] = useState<EditorTaskPhoto[]>(() =>
    (initial?.photos ?? []).map((ph) => ({ attachmentId: ph.attachmentId, mime: ph.mime })),
  );
  const [description, setDescription, clearDescriptionDraft] = useDraft(
    draftKey ? `${draftKey}-description` : null,
    initial?.description ?? "",
  );
  const [color, setColor] = useState<string>(initial?.color ?? "");
  // 4894 (card 0.1.119): reminders as the appointment's — several rows, each
  // with its own time. A new task starts with one „Am Fälligkeitstag", 09:00.
  const [reminderRows, setReminderRows] = useState<ReminderRow[]>(() =>
    initial
      ? (initial.reminders?.length ? initial.reminders : initial.reminder ? [initial.reminder] : []).map(ruleToRow)
      : [newReminderRow()],
  );
  // Wiederholung wie beim Termin (4390, Q682): Schalter, „Alle [n] [Einheit]",
  // Wochentage, „Endet". Eine Regel, die die Felder nicht ausdrücken können
  // (von einem anderen Gerät), bleibt, wie sie ist — gezeigt, nicht umgebaut.
  const rruleLocked = !!initial?.recurrence && !isRRuleEditableInForm(initial.recurrence);
  const [repeat, setRepeat] = useState<RepeatValue>(() =>
    repeatFromRRule(rruleLocked ? undefined : initial?.recurrence, initial?.dueDate ?? defaultDueDate ?? ""));
  // Multi-Tap-Schalter (1155b). Default seit 1161d = aus — Opt-in, jeder muss es
  // bei einer wiederkehrenden Aufgabe ausdrücklich einschalten.
  const [allowMultiTap, setAllowMultiTap] = useState<boolean>(
    initial?.allowMultiTap ?? false,
  );
  // 5267 (card 0.1.119, Fassung 3): „Weitere Angaben" holds only switches;
  // what belongs to a switch shows while it is on. A saved task opens with
  // the switches on that match what it carries. A switch turned off keeps its
  // field here (on again, it is back) — saving drops what stands under it.
  const [timesPerDay, setTimesPerDay] = useState<number>(Math.max(2, initial?.timesPerDay ?? 2));
  const [dueTimeOn, setDueTimeOn] = useState<boolean>(!!initial?.dueTime);
  const [dueTime, setDueTime] = useState<string>(initial?.dueTime ?? "18:00");
  const [priorityOn, setPriorityOn] = useState<boolean>(
    clampTaskPriority(initial?.priority) !== TASK_PRIORITY_DEFAULT || !!initial?.priorityEscalation,
  );
  const [listOn, setListOn] = useState<boolean>(!!(initial?.listId ?? defaultListId));
  // 5267x „Abwechselnd erledigen": the switch and who starts (the order follows the picked people).
  const [turnsOn, setTurnsOn] = useState<boolean>(!!initial?.turns?.order?.length);
  const [turnsFirst, setTurnsFirst] = useState<string>(initial?.turns?.order?.[0] ?? "");
  // Priorität 1–10 (803). Fehlendes Feld = neutraler Mittelwert 5.
  const [priority, setPriority] = useState<number>(clampTaskPriority(initial?.priority));
  // „mit Prio" (803): Opt-in — verpasste Fälligkeitstermine heben die Priorität.
  const [priorityEscalation, setPriorityEscalation] = useState<boolean>(
    initial?.priorityEscalation ?? false,
  );
  // Aktuell wirksame (eskalierte) Priorität der Bestandsaufgabe — nur als
  // Transparenz-Hinweis, wenn sie über der Basis liegt.
  const escalatedPriority = initial ? effectiveTaskPriority(initial) : clampTaskPriority(undefined);
  // Blocker-Picker-State (1155b → 805): Liste statt Einzel-Trigger. Bestand
  // (Einzelobjekt aus Alt-Replikaten) normalisiert `taskDependencies`.
  const [blockers, setBlockers] = useState<BlockerEntry[]>(() =>
    dependenciesToBlockers(initial ? taskDependencies(initial) : undefined),
  );
  // Schnell-Anlage-Entwurf (805): Titel + Ziel ('' = freistehende Aufgabe).
  const [blockerDraftTitle, setBlockerDraftTitle] = useState("");
  const [blockerDraftListId, setBlockerDraftListId] = useState("");
  // 5267: „Hängt von etwas ab" and its three switches.
  const [timeBlockOn, setTimeBlockOn] = useState<boolean>(!!initial?.timeBlockId);
  const [waitsOn, setWaitsOn] = useState<boolean>(() => blockers.some((b) => b.kind !== 'draft'));
  const [beforeOn, setBeforeOn] = useState<boolean>(false);
  const [dependsOnAny, setDependsOnAny] = useState<boolean>(() => timeBlockOn || waitsOn);
  // Inline-„+ Sub-Aufgabe"-Entwurf (1155b). Leerer String = Eingabe nicht aktiv.
  const [subDraft, setSubDraft] = useState<string>("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // „Ich" konto-weit (2944 e5): dieses Gerät und meine verknüpften. Am Zweitgerät
  // steht meine Mitglieds-Zeile evtl. unter der Kennung des Erstgeräts — sie ist
  // trotzdem ICH (kein Mitglied im Picker, Selbst-Teilnahme an).
  const ownIds = useMemo(() => {
    const own = ownDeviceIds();
    if (myDeviceId) own.add(myDeviceId);
    return own;
  }, [myDeviceId]);
  const isMine = (id: string | undefined) => !!id && ownIds.has(id);
  // Mitglieder-Picker (1108d) — initial befüllt aus invitedMembers (ohne mich);
  // beim Neu-Anlegen greift die optionale Vorbelegung (Kreis-Mitglieder).
  const initialMemberIds = initial
    ? (initial.invitedMembers ?? [])
        .filter((m) => !isMine(m.deviceId))
        .map((m) => m.deviceId)
    : (defaultInvitedMemberIds ?? []).filter((id) => !isMine(id));
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [requiresApproval, setRequiresApproval] = useState<boolean>(
    initial?.requiresApproval ?? false,
  );
  // „Ich mache selbst mit" (5.66): beim Bearbeiten aus dem Bestand ableiten (bin
  // ich Teilnehmer?), beim Neu-Anlegen greift die Vorbelegung aus der Kreis-
  // Zuweisung, sonst Default an — abwählbar wie jedes Mitglied.
  const [includeSelf, setIncludeSelf] = useState<boolean>(() =>
    initial?.invitedMembers && myDeviceId
      ? initial.invitedMembers.some((m) => isMine(m.deviceId))
      : defaultIncludeSelf !== false,
  );
  // ── „Für alle in der Gruppe sichtbar" (4894, replaces the viewer list of 4115t) ──
  // On: every member of the group who does not get the task sees it (view
  // only, the viewers of 4115t); off: only who gets it. Default on.
  const groupId = initial?.groupId ?? defaultGroupId;
  const viewerCandidates = useViewerCandidates(groupId, memberIds, samePerson);
  const [visibleToAll, setVisibleToAll] = useState<boolean>(() =>
    // a saved task: on when it had viewers, or nobody was left to view it
    house ? house.visibleToAll !== false
      : initial ? (initial.viewers?.length ?? 0) > 0 || viewerCandidates.ids.length === 0 : true,
  );
  const pickedViewers = groupId && visibleToAll ? viewerCandidates.ids : [];
  // Where the people come from — „Alle aus <Gruppe/Haus>", the visibility line.
  const placeName = useMemo(
    () => house?.name ?? (groupId ? loadPersistedChats().find((c) => c.id === groupId)?.name : undefined),
    [house?.name, groupId],
  );
  // 4894: „Duplizieren" turns this page into „Neue Aufgabe" with everything kept.
  const [copyMode, setCopyMode] = useState(false);
  const editing = !!initial && !copyMode;
  const availableContacts = contacts ?? [];
  // Geteilte Aufgabe (817g): beim Löschen ehrlich sagen, dass die Mitglieder nur
  // gefragt werden — die Aufgabe verschwindet nicht bei ihnen.
  const sharedMemberCount = (initial?.invitedMembers ?? [])
    .filter((m) => !isMine(m.deviceId)).length;

  // 5267x: the people who take turns — me when I take part, then the picked ones;
  // the order starts with „Wer fängt an".
  const turnPeople = [...new Set([...(includeSelf && myDeviceId ? [myDeviceId] : []), ...memberIds])];
  const turnStart = turnPeople.includes(turnsFirst) ? turnsFirst : turnPeople[0] ?? "";
  const turnOrder = turnStart ? [...turnPeople.slice(turnPeople.indexOf(turnStart)), ...turnPeople.slice(0, turnPeople.indexOf(turnStart))] : [];
  const turnsAvailable = !!groupId && !house && turnPeople.length >= 2;
  const canRecur = !!dueDate;
  const isRecurring = canRecur && (rruleLocked || repeat.on);
  const untilError = canRecur && !rruleLocked
    ? repeatUntilError(repeat, dueDate, t, "day.recurEndUntilBeforeDue")
    : null;
  /** The due date moved: the preset weekday of the repetition follows it. */
  const changeDueDate = (next: string) => {
    setRepeat((prev) => repeatFollowAnchor(prev, dueDate, next));
    setDueDate(next);
  };

  // Erinnerung braucht — wie die Wiederholung — das Fälligkeitsdatum als Anker.
  // Ohne Datum wird sie beim Speichern verworfen, sonst bliebe beim Datum-Löschen
  // eine tote Erinnerung gespeichert, die nie auslösen kann (164b).
  // A row that counts from the due date waits for one (4894); a row on its
  // own day needs none. The rules that can fire are the ones saved.
  const canRemind = !!dueDate;
  const savedReminders = savedTaskReminders(reminderRows, canRemind);
  const reminderWantsDue = !canRemind && reminderRows.some((r) => r.choice !== "date");

  // Blocker-Quellen Aufgaben/Listen-Einträge (1155b): alle Tasks außer der
  // aktuelle Task und dessen eigene Subs (Anti-Loop). Eingeladene Tasks werden
  // ausgeblendet — deren `completedDates` reflektieren nur den lokalen
  // Member-Status.
  // Keine Kreise (2944 e14): eine Aufgabe, die — direkt oder über weitere
  // Blocker — selbst auf DIESE wartet, kann nicht ihr Blocker sein. Sonst warteten
  // beide aufeinander und blieben für immer unsichtbar (`isTaskVisible`).
  const triggerSources = useMemo<{ task: Task; list: TaskList | undefined }[]>(() => {
    if (!allTasks) return [];
    const selfId = initial?.id;
    const listById = new Map(lists.map((l) => [l.id, l] as const));
    const depsOf = new Map<string, string[]>();
    for (const t of allTasks) {
      depsOf.set(t.id, taskDependencies(t).map((d) => d.sourceTaskId).filter((x): x is string => !!x));
    }
    const waitsOnSelf = (startId: string): boolean => {
      if (!selfId) return false;
      const seen = new Set<string>();
      const stack = [startId];
      while (stack.length) {
        const id = stack.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        for (const dep of depsOf.get(id) ?? []) {
          // Vorkommen-Kennungen (`master@datum`) zählen über den Master.
          const depId = dep.split("@")[0];
          if (depId === selfId) return true;
          stack.push(depId);
        }
      }
      return false;
    };
    return allTasks
      .filter((t) => t.id !== selfId)
      .filter((t) => !(selfId && t.parentTaskId === selfId))
      .filter((t) => !waitsOnSelf(t.id))
      .filter((t) => !t.invitedBy || ownIds.has(t.invitedBy))
      .map((t) => ({ task: t, list: t.listId ? listById.get(t.listId) : undefined }))
      .sort((a, b) => (a.task.title || "").localeCompare(b.task.title || ""));
  }, [allTasks, initial?.id, lists, ownIds]);

  // Blocker-Quellen Termine (805): kommende Termine ab heute (LOKALES Datum —
  // Termine leben in lokaler Wanduhrzeit), bei Serien das nächste noch nicht
  // beendete Vorkommen (das wird in `sourceEventDate` festgehalten). Bereits
  // beendete Termine wären als Blocker sofort erfüllt und bleiben draußen —
  // auch heutige, deren Endzeit schon vorbei ist (`isCalendarEventPast`).
  const eventChoices = useMemo<{ event: CalendarEvent; date: string }[]>(() => {
    if (!calendarEvents) return [];
    const now = new Date();
    const m = now.getMonth() + 1;
    const dd = now.getDate();
    const today = `${now.getFullYear()}-${m < 10 ? "0" : ""}${m}-${dd < 10 ? "0" : ""}${dd}`;
    const horizonMs = Date.parse(`${today}T00:00:00Z`) + 400 * 86_400_000;
    const horizon = new Date(horizonMs).toISOString().slice(0, 10);
    const out: { event: CalendarEvent; date: string }[] = [];
    for (const ev of calendarEvents) {
      // Wiederholung UND Spanne (5.4.4) in einem — sonst fehlte eine Schulung,
      // die gestern begann und heute noch läuft.
      const next = eventDatesInRange(ev, today, horizon).find((d) => !isCalendarEventPast(ev, d));
      if (next) out.push({ event: ev, date: next });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || (a.event.title || "").localeCompare(b.event.title || ""));
  }, [calendarEvents]);

  // Anzeige-Label eines Blockers — Task-Quellen auch außerhalb der wählbaren
  // `triggerSources` auflösen (Bestand kann z.B. auf eingeladene Tasks zeigen).
  const blockerLabel = (b: BlockerEntry): string => {
    if (b.kind === 'draft') return b.title;
    if (b.kind === 'event') {
      const ev = calendarEvents?.find((e) => e.id === b.sourceEventId);
      if (!ev) return t("day.editorBlockerEventGone");
      const date = b.sourceEventDate ?? ev.date;
      return `${ev.title} — ${new Date(`${date}T00:00:00`).toLocaleDateString(appLocale())}`;
    }
    const source = allTasks?.find((s) => s.id === b.sourceTaskId);
    if (!source) return t("day.editorBlockerEventGone");
    const list = source.listId ? lists.find((l) => l.id === source.listId) : undefined;
    return list
      ? t("day.editorTriggerSourceListPrefix", { list: list.title, title: source.title })
      : source.title;
  };

  // Sub-Aufgaben (1155b): nur für Top-Level-Aufgaben außerhalb von Listen, und nur
  // im Bearbeiten-Modus (eine ID braucht's). Subs eines Subs sind per CRUD-Regel
  // unmöglich → für Sub-Aufgaben selbst auch versteckt.
  // A house task holds no sub-tasks (4851e): the section and its hint stay away.
  const showSubtaskSection =
    !copyMode && !!initial?.id && !initial.parentTaskId && !initial.listId;
  const subtasks = useMemo<Task[]>(() => {
    if (!showSubtaskSection || !allTasks) return [];
    return allTasks
      .filter((t) => t.parentTaskId === initial!.id)
      .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  }, [showSubtaskSection, allTasks, initial]);

  // Picking a row picks the PERSON: unpicking drops every id of hers, including
  // one a selection from before the fold still carries (1967b).
  const toggleMember = (deviceId: string) => {
    setMemberIds((prev) => togglePerson(prev, deviceId, samePerson));
  };

  const handleSave = () => {
    // Eingeladene Aufgaben sind inhaltlich gesperrt — nur der Sender darf den
    // Inhalt ändern (1108d, 5.41). Status pflegt der Empfänger über den eigenen
    // Pfad (Haken/Snooze), nicht über diesen Editor. Guard verhindert, dass ein
    // fremder Stand per LWW alle Mitglieder überschreibt (163b).
    if (readOnly) return;
    // Nie gesperrt (4390, Q683): ohne Titel heißt sie „Aufgabe". Nur ein
    // falsches Ende der Wiederholung hält an — es steht rot an seinem Feld.
    if (untilError) return;
    const trimmed = title.trim() || t("day.taskUntitled");
    const recurrence = !canRecur ? undefined : rruleLocked ? initial?.recurrence : repeatToRRule(repeat);
    // Blocker auflösen (805): Drafts werden erst JETZT über den Parent angelegt
    // — bricht der Nutzer den Editor vorher ab, ist nichts entstanden.
    const resolvedDeps: TaskDependency[] = [];
    for (const b of blockers) {
      // 5267: only what stands under a switch that is on.
      if (!dependsOnAny || (b.kind === 'draft' ? !beforeOn : !waitsOn)) continue;
      if (b.kind === 'draft') {
        const created = onCreateBlockerTask?.({ title: b.title, listId: b.listId });
        if (created) resolvedDeps.push({ sourceTaskId: created.id, threshold: 1 });
        continue;
      }
      const dep = blockerToDependency(b);
      if (dep) resolvedDeps.push(dep);
    }
    // Entwurf VOR `onSave` abschließen: `onSave` schließt das Modal, und ein
    // State-Setzer danach liefe auf einer bereits ausgehängten Komponente ins
    // Leere — der abgeschickte Text stünde beim nächsten Öffnen wieder da.
    clearTitleDraft();
    clearDescriptionDraft();
    // 4894: a copy is a new task — „Aufgabe erstellen" hands it to the creator.
    const save = copyMode && onSaveAsNew ? onSaveAsNew : onSave;
    save({
      photos,
      ...(house ? { rewardPoints } : {}),
      title: trimmed,
      dueDate: dueDate || undefined,
      listId: (listOn && listId) || undefined,
      description: description.trim() || undefined,
      color: color || undefined,
      // The first plain due-date row also as the one `reminder` older devices read.
      reminder: savedReminders.reminder,
      reminders: savedReminders.reminders,
      recurrence,
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
      dependsOn: resolvedDeps.length > 0 ? resolvedDeps : null,
      // 5267: with and without repeat; without one only with its count.
      allowMultiTap: house ? undefined : recurrence ? allowMultiTap : allowMultiTap || undefined,
      timesPerDay: allowMultiTap && !house ? Math.max(2, Math.round(timesPerDay)) : undefined,
      dueTime: dueTimeOn && dueDate && !house && /^\d{2}:\d{2}$/.test(dueTime) ? dueTime : undefined,
      turns: recurrence && turnsOn && turnOrder.length >= 2 ? { order: turnOrder } : undefined,
      timeBlockId: (dependsOnAny && timeBlockOn && timeBlockId) || undefined,
      priority: priorityOn ? clampTaskPriority(priority) : TASK_PRIORITY_DEFAULT,
      priorityEscalation: recurrence && priorityOn && priorityEscalation ? true : undefined,
      // Freigabe nur bei geteilten Aufgaben (5.60) — sonst verworfen (Muster
      // allowMultiTap): ohne Mitglieder gibt es niemanden, der melden könnte.
      // Wiederkehrend ist erlaubt: dann schwebt/gilt jedes Vorkommen für sich (11.24).
      requiresApproval:
        memberIds.length > 0 && requiresApproval ? true : undefined,
      // Selbst-Teilnahme nur bei geteilten Aufgaben relevant (5.65).
      includeSelf: memberIds.length > 0 ? includeSelf : undefined,
      // 4115t: the group it was made in, and who of it sees it besides the
      // members — with „Für alle in der Gruppe sichtbar" every one not
      // invited (4894), else none.
      groupId,
      viewerIds: pickedViewers.length > 0 ? pickedViewers : undefined,
      // 4894: a house task carries its switch itself (fan-out, node, receive rule).
      ...(house ? { visibleToAll } : {}),
    });
  };

  // 4894 (card 0.1.119): „Duplizieren" — the same page as „Neue Aufgabe", all
  // filled in, „ (Kopie)" after the title; nothing is saved before „Aufgabe
  // erstellen". The photos become the copy's own (new ids, the same picture),
  // or deleting one task would take the other's pictures along.
  const [copying, setCopying] = useState(false);
  const handleDuplicate = async () => {
    if (copying) return;
    setCopying(true);
    const own: EditorTaskPhoto[] = [];
    for (const ph of photos) {
      const dataUrl = ph.dataUrl ?? (await getAttachment(ph.attachmentId).catch(() => null))?.dataUrl;
      if (dataUrl) own.push({ attachmentId: newAttachmentId(), mime: ph.mime, dataUrl });
    }
    setPhotos(own);
    setTitle(`${title.trim() || t("day.taskUntitled")} ${t("calendar.copySuffix")}`);
    setCopyMode(true);
    setCopying(false);
  };

  const handleAddSubtask = () => {
    const trimmed = subDraft.trim();
    if (!trimmed || !onAddSubtask) return;
    onAddSubtask(trimmed);
    setSubDraft("");
  };

  // ── Blocker-Handler (805) ──────────────────────────────────────────────────

  const addBlockerFromSelect = (value: string) => {
    if (value.startsWith('task:')) {
      const sourceTaskId = value.slice(5);
      setBlockers((prev) =>
        // Guard gegen Doppel-Adds: dieselbe Quelle zweimal aus der Liste
        // gegriffen fügt sie nicht zweimal ein. (Beim früheren nativen Select
        // war er zusätzlich nötig, weil dort schon die Pfeiltasten-Navigation
        // pro Schritt ein change-Event feuerte; das Auswahl-Feld meldet erst
        // beim Bestätigen.)
        prev.some((b) => b.kind === 'task' && b.sourceTaskId === sourceTaskId)
          ? prev
          : [
              ...prev,
              {
                kind: 'task',
                sourceTaskId,
                mode: 'COUNT',
                threshold: DEFAULT_TRIGGER_COUNT,
                intervalDays: DEFAULT_TRIGGER_DAYS,
              },
            ],
      );
    } else if (value.startsWith('event:')) {
      const sourceEventId = value.slice(6);
      const choice = eventChoices.find((c) => c.event.id === sourceEventId);
      if (!choice) return;
      setBlockers((prev) =>
        prev.some((b) => b.kind === 'event' && b.sourceEventId === sourceEventId)
          ? prev
          : [
              ...prev,
              {
                kind: 'event',
                sourceEventId,
                // Nur Serien halten ihr Vorkommen fest — einmalige Termine lesen ihr
                // Datum live vom Event, damit eine Verschiebung mitwandert.
                sourceEventDate: choice.event.rrule ? choice.date : undefined,
              },
            ],
      );
    }
  };

  const removeBlocker = (idx: number) => {
    setBlockers((prev) => prev.filter((_, i) => i !== idx));
  };

  const addBlockerDraft = () => {
    const trimmed = blockerDraftTitle.trim();
    if (!trimmed) return;
    setBlockers((prev) => [
      ...prev,
      {
        kind: 'draft',
        draftId: crypto.randomUUID(),
        title: trimmed,
        listId: blockerDraftListId || undefined,
      },
    ]);
    setBlockerDraftTitle("");
  };

  // Schon verknüpfte Quellen aus dem Add-Select ausblenden (kein Doppel-Blocker).
  const usedTaskIds = new Set(
    blockers.flatMap((b) => (b.kind === 'task' ? [b.sourceTaskId] : [])),
  );
  const usedEventIds = new Set(
    blockers.flatMap((b) => (b.kind === 'event' ? [b.sourceEventId] : [])),
  );
  const selectableTaskSources = triggerSources.filter((e) => !usedTaskIds.has(e.task.id));
  const selectableEventChoices = eventChoices.filter((c) => !usedEventIds.has(c.event.id));

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !readOnly) handleSave();
    if (e.key === "Escape") onClose();
  };

  // „Weitere Angaben" — the one card, closed when the page opens (4390, like 4115).
  const [moreOpen, setMoreOpen] = useState(false);

  // Zeitblock only when a block exists or one can be made here (5.58); read
  // only, only when the task names one that still stands.
  const timeBlockAvailable = readOnly
    ? !!timeBlockId && !!timeBlocks?.some((b) => b.id === timeBlockId)
    : !!(timeBlocks && timeBlocks.length > 0) || !!timeBlockId || !!onCreateTimeBlock;
  const memberName = (id: string) => {
    const c = availableContacts.find((ct) => samePerson(ct.deviceId, id));
    // 1187: `||` statt `??` (ein Kontakt ohne Namen liefert den leeren String).
    return c?.label || c?.displayName || resolvePeerLabel(id);
  };
  const turnName = (id: string) => (myDeviceId && id === myDeviceId ? ownDisplayName() : memberName(id));
  const memberPersons = onePerPerson(memberIds, samePerson);
  // The picker rows that stand for a picked person — a stored id of a sibling
  // device marks its person's row (1967b).
  const pickedRows = availableContacts
    .filter((c) => memberIds.some((id) => samePerson(id, c.deviceId)))
    .map((c) => c.deviceId);

  // Einladen as for the appointment: only when there is somebody to invite —
  // or, read only, somebody invited to show.
  const inviteAvailable = availableContacts.length > 0 || memberPersons.length > 0;

  // ── „Für wen" (4894): me as the first row, ticked like anybody else ──
  // Read only, the rows are who got it (the contacts of the viewer may not
  // hold the sender's people).
  const peopleRows: PersonRow[] = [
    { value: SELF_ROW, label: t("day.peopleSelfRow", { name: ownDisplayName() }), short: t("day.peopleYou") },
    ...(readOnly
      ? memberPersons.map((id) => ({ value: id, label: memberName(id), short: memberName(id) }))
      : availableContacts.map((c) => ({ value: c.deviceId, label: c.label ?? c.displayName, short: c.label ?? c.displayName }))),
  ];
  const peoplePicked = [...(includeSelf || memberIds.length === 0 ? [SELF_ROW] : []), ...(readOnly ? memberPersons : pickedRows)];
  const changePeople = (next: string[]) => {
    // No task for nobody: the list keeps one tick (`requireOne`); me alone
    // is an own task.
    setIncludeSelf(next.includes(SELF_ROW));
    const nextRows = next.filter((id) => id !== SELF_ROW);
    // „Alle auswählen" changes many rows at once, one tap one row.
    const added = nextRows.filter((id) => !pickedRows.includes(id));
    const removed = pickedRows.filter((id) => !nextRows.includes(id));
    if (added.length + removed.length === 0) return;
    if (added.length + removed.length === 1) {
      const id = changedId(pickedRows, nextRows);
      if (id) toggleMember(id);
      return;
    }
    setMemberIds((prev) => {
      let out = prev.filter((x) => !removed.some((r) => samePerson(r, x)));
      for (const id of added) out = togglePerson(out, id, samePerson);
      return out;
    });
  };

  const priorityLabel = (p: number) =>
    p === TASK_PRIORITY_MIN
      ? t("day.editorPriorityLowest", { value: p })
      : p === TASK_PRIORITY_DEFAULT
        ? t("day.editorPriorityNormal", { value: p })
        : p === TASK_PRIORITY_MAX
          ? t("day.editorPriorityHighest", { value: p })
          : `${p}`;

  /**
   * 5267: the closed line of „Weitere Angaben" — the names of the switches
   * that are on, nothing when none.
   */
  const moreSummary = [
    ...(isRecurring ? [t("day.editorSumRepeat")] : []),
    ...(dueTimeOn && dueDate && !house ? [t("day.editorSumDueTime", { time: dueTime })] : []),
    ...(priorityOn ? [t("day.taskCard.priority")] : []),
    ...(allowMultiTap && !house ? [t("day.editorSumTimesPerDay", { n: Math.max(2, Math.round(timesPerDay)) })] : []),
    ...(dependsOnAny ? [t("day.editorSumDepends")] : []),
    ...(listOn ? [t("day.taskCard.list")] : []),
  ].join(" · ");


  const formBody = (
    <>
        {readOnly && (
          <div className="flex items-start gap-2 px-4 py-3 rounded-xl bg-surface border border-line text-sm text-fg-muted">
            <Lock size={16} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
            {/* 4115t: a viewer has no own tick either — the hint says so. */}
            <span>{t(taskViewOnly(initial) ? "day.editorViewerHint" : "day.editorReadOnlyHint")}</span>
          </div>
        )}

        {/* ── Wann: title, due date, the repetition (4390) ── */}
        <FormGroup title={t("calendar.form.groupWhen")}>
          <TextField
            label={t("day.editorTitle")}
            value={title}
            onChange={setTitle}
            placeholder={t("day.taskPlaceholder")}
            autoFocus
            disabled={readOnly}
          />
          <TextField
            form="date"
            label={t("day.taskCard.dueDate")}
            value={dueDate}
            onChange={changeDueDate}
            disabled={readOnly}
          />
          {/* 5267: „Erinnerung" stands here, always visible. */}
          <FormPart>
            <FormHead>{t("day.taskCard.reminder")}</FormHead>
            <ReminderRowsField
              rows={reminderRows}
              onChange={setReminderRows}
              readOnly={!!readOnly}
              wantsDue={reminderWantsDue}
            />
          </FormPart>
        </FormGroup>

        {/* ── Für wen (4894): one row that opens, me in the list, the visibility ── */}
        {inviteAvailable && (
          <FormGroup title={t("day.taskGroupFor")}>
            {peopleHint && !readOnly && <p className="text-xs text-fg-muted">{peopleHint}</p>}
            {/* 2755 (0.1.68): the line above the picker — only the owner sees
                it. It reads what was SENT, so the saved members. */}
            {editing && initial && myDeviceId && !readOnly && (
              <TaskSendingLine
                object="task"
                id={initial.id}
                members={(initial.invitedMembers ?? []).map((m) => m.deviceId)}
                myDeviceId={myDeviceId}
              />
            )}
            <PeoplePart
              rows={peopleRows}
              picked={peoplePicked}
              onChange={changePeople}
              placeName={groupId || house ? placeName : undefined}
              readOnly={!!readOnly}
            />
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Lock size={12} aria-hidden="true" />
                {t("day.editorMembersReadOnly")}
              </div>
            )}
            {/* „Für alle in der Gruppe sichtbar" / „… im Haus …" (4894) — only
                the owner chooses. In a group who else sees it never travels;
                a house task carries the switch. */}
            {/* 5267x „Abwechselnd erledigen" — from two picked people, a group series. */}
            {turnsAvailable && !readOnly && (
              <>
                <SettingRow
                  title={t("day.turnsSwitch")}
                  description={t("day.turnsSwitchHint")}
                  checked={turnsOn}
                  onChange={setTurnsOn}
                />
                {turnsOn && (isRecurring ? (
                  <>
                    <SelectField
                      ariaLabel={t("day.turnsFirst")}
                      label={t("day.turnsFirst")}
                      value={turnStart}
                      onChange={setTurnsFirst}
                      options={turnPeople.map((id) => ({ value: id, label: turnName(id) }))}
                    />
                    <p className="text-xs text-fg-muted">
                      {t("day.turnsAfter", {
                        names: turnOrder.slice(1).map(turnName).join(t("day.turnsThen")),
                        first: turnName(turnOrder[0]),
                      })}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-fg-muted">{t("day.turnsNeedRepeat")}</p>
                ))}
              </>
            )}
            {(groupId || house) && !readOnly && (
              <SettingRow
                title={t(house ? "day.taskVisibleHouse" : "day.taskVisibleGroup")}
                description={visibleToAll
                  ? t("day.taskVisibleOn", { name: placeName ?? t("kreis.areaGroupTasks") })
                  : t("day.taskVisibleOff")}
                checked={visibleToAll}
                onChange={setVisibleToAll}
              />
            )}
            {/* Freigabe (5.60) — only when somebody besides me gets it; at the
                recipient shown, but locked: his report must be confirmed. */}
            {(memberIds.length > 0 || initial?.requiresApproval) && (
              <SettingRow
                title={t("day.editorRequiresApproval")}
                description={readOnly ? t("day.editorRequiresApprovalReadOnlyHint") : undefined}
                checked={requiresApproval}
                onChange={setRequiresApproval}
                disabled={readOnly}
              />
            )}
          </FormGroup>
        )}

        {/* ── Was: description, photos ── */}
        <FormGroup title={t("day.taskGroupWhat")}>
          <FormPart first>
            <TextField
              form="multiline"
              label={t("day.descriptionOptional")}
              value={description}
              onChange={setDescription}
              rows={2}
              disabled={readOnly}
            />
          </FormPart>
          {(!readOnly || photos.length > 0) && (
            <FormPart>
              <TaskPhotosField photos={photos} onChange={setPhotos} readOnly={!!readOnly} />
            </FormPart>
          )}
          {/* 5267: „Farbe" stands here, always visible. */}
          {/* Farb-Auswahl (0.1.42). „Keine Farbe" bleibt eine eigene Wahl daneben. */}
          <FormPart>
            <FormHead>{t("day.taskCard.color")}</FormHead>
            <fieldset disabled={readOnly} className="contents">
              <div className="flex flex-col gap-2">
                {/* Leer = „Keine Farbe": dann ist KEIN Fleck gewählt (2847). */}
                <EventColorField
                  value={color}
                  onChange={setColor}
                  previewTitle={title.trim() || t("day.widget.neutralTask")}
                  ariaLabel={t("day.taskCard.color")}
                />
                <button
                  type="button"
                  onClick={() => setColor("")}
                  aria-pressed={color === ""}
                  className={`self-start min-h-[44px] px-4 rounded-full text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed ${
                    color === ""
                      ? "bg-accent-soft text-accent ring-1 ring-accent"
                      : "bg-surface-2 text-fg-muted hover:text-fg"
                  }`}
                >
                  {t("day.editorColorNone")}
                </button>
              </div>
            </fieldset>
          </FormPart>
        </FormGroup>

        {/* 4698: a house task's points, where the house has rewards. */}
        {house?.rewardActive && (
          <div className="rounded-2xl bg-warning-soft border border-warning/30 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-warning">
              <span aria-hidden="true">⭐</span>
              <span className="text-xs font-semibold">{t("spaces.roomTasks.fieldReward")}</span>
            </div>
            <NumberField
              ariaLabel={t("spaces.roomTasks.fieldReward")}
              min={0}
              value={rewardPoints}
              onChange={(n) => setRewardPoints(Math.max(0, Math.floor(n ?? 0)))}
              unit={t("spaces.roomTasks.fieldRewardSuffix")}
              className="w-40"
              disabled={readOnly}
            />
            <p className="text-[11px] text-fg-muted leading-relaxed">{t("spaces.roomTasks.fieldRewardHint")}</p>
          </div>
        )}

        {/* ── Weitere Angaben: what is rarely touched, in ONE card (Aras 4390a) ── */}
        {/* 4894: the house gets „Weitere Angaben" too — Erinnerung, Priorität,
            Farbe travel with it; Liste, Zeitblock, Wartet auf … are each
            viewer's own (4894u, kept on this device only). */}
        {<CollapsibleSection
          variant="card"
          title={t("calendar.form.more")}
          subtitle={moreSummary}
          leading={<SectionTile icon={SlidersHorizontal} tone="indigo" />}
          isOpen={moreOpen}
          onToggle={() => setMoreOpen((v) => !v)}
        >
          <div className="p-3 space-y-3">
            {/* 5267 (Fassung 3): only switches; what belongs to one shows while it is on. */}
            {/* Wiederholen (Q682) — the repeat part with its own switch, moved here. */}
            <FormPart first>
              {rruleLocked && initial?.recurrence ? (
                <>
                  <FormHead>{t("day.taskCard.recurrence")}</FormHead>
                  <p className="text-sm text-fg">{rruleLabel(initial.recurrence, t)}</p>
                  {!canRecur && <p className="text-xs text-fg-muted">{t("day.editorRecurNeedsDueDate")}</p>}
                </>
              ) : (
                <fieldset disabled={readOnly} className="contents">
                  <RepeatPart
                    value={repeat}
                    onChange={setRepeat}
                    anchorDate={dueDate}
                    disabled={!canRecur}
                    disabledHint={t("day.editorRecurNeedsDueDate")}
                    untilError={untilError}
                  />
                </fieldset>
              )}
            </FormPart>

            {/* Muss bis zu einer Uhrzeit erledigt sein — on the due date; not for a house task (its record has no such field). */}
            {!house && !!dueDate && (
              <FormPart>
                <SettingRow
                  title={t("day.editorDueTimeSwitch")}
                  checked={dueTimeOn}
                  onChange={setDueTimeOn}
                  disabled={readOnly}
                />
                {dueTimeOn && (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-fg shrink-0">{t("day.editorDueTimeField")}</span>
                      <TextField
                        form="time"
                        ariaLabel={t("day.editorDueTimeField")}
                        value={dueTime}
                        onChange={setDueTime}
                        disabled={readOnly}
                        className="w-28 shrink-0"
                      />
                    </div>
                    <p className="text-xs text-fg-muted">{t("day.editorDueTimeHint")}</p>
                  </>
                )}
              </FormPart>
            )}

            {/* Priorität (803) — off = normal 5; with Wiederholen also „Wird wichtiger …". */}
            <FormPart>
              <SettingRow
                title={t("day.taskCard.priority")}
                checked={priorityOn}
                onChange={setPriorityOn}
                disabled={readOnly}
              />
              {priorityOn && (
                <>
                  <SelectField<number>
                    ariaLabel={t("day.taskCard.priority")}
                    value={priority}
                    onChange={(v) => setPriority(clampTaskPriority(v))}
                    disabled={readOnly}
                    options={Array.from(
                      { length: TASK_PRIORITY_MAX - TASK_PRIORITY_MIN + 1 },
                      (_, i) => TASK_PRIORITY_MIN + i,
                    ).map((p) => ({ value: p, label: priorityLabel(p) }))}
                  />
                  {escalatedPriority > clampTaskPriority(initial?.priority) && (
                    <p className="text-xs text-warning">
                      {t("day.editorPriorityEscalatedHint", { value: escalatedPriority })}
                    </p>
                  )}
                  {isRecurring && !house && (
                    <SettingRow
                      title={t("day.editorPriorityRises")}
                      description={t("day.editorPriorityRisesHint")}
                      checked={priorityEscalation}
                      onChange={setPriorityEscalation}
                      disabled={readOnly}
                    />
                  )}
                </>
              )}
            </FormPart>

            {/* Mehrmals am Tag erledigen (1155b) → „Wie oft am Tag" — with and without repeat (5267). */}
            {!house && (
              <FormPart>
                <SettingRow
                  title={t("day.editorMultiDay")}
                  description={t("day.editorMultiDayHint")}
                  checked={allowMultiTap}
                  onChange={setAllowMultiTap}
                  disabled={readOnly}
                />
                {allowMultiTap && (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-fg shrink-0">{t("day.editorTimesPerDay")}</span>
                    <NumberField
                      ariaLabel={t("day.editorTimesPerDay")}
                      min={2}
                      value={timesPerDay}
                      onChange={(n) => setTimesPerDay(Math.max(2, Math.round(n ?? 2)))}
                      disabled={readOnly}
                      className="w-20 shrink-0"
                    />
                  </div>
                )}
              </FormPart>
            )}

            {/* Hängt von etwas ab → Zeitblock (5.58) · Wartet auf (805) · Vorher anlegen (805). */}
            <FormPart>
              <SettingRow
                title={t("day.editorDependsSwitch")}
                description={t("day.editorDependsHint")}
                checked={dependsOnAny}
                onChange={setDependsOnAny}
                disabled={readOnly}
              />
              {dependsOnAny && (
                <div className="space-y-3 border-s-2 border-line ps-3">
                  {timeBlockAvailable && (
                    <>
                      <SettingRow
                        title={t("day.editorInTimeBlock")}
                        checked={timeBlockOn}
                        onChange={setTimeBlockOn}
                        disabled={readOnly}
                      />
                      {timeBlockOn && (
                        <>
                          {/* Anlegen steht NEBEN dem Feld, nicht darin (0.1.32 „Wählen und
                              Verwalten trennen"). */}
                          {!readOnly && onCreateTimeBlock && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => onCreateTimeBlock(setTimeBlockId)}
                              className="text-xs font-medium -ms-3"
                            >
                              <Plus size={12} aria-hidden="true" /> {t("calendar.addTimeBlock")}
                            </Button>
                          )}
                          <SelectField
                            ariaLabel={t("day.taskCard.timeBlock")}
                            value={timeBlockId}
                            onChange={setTimeBlockId}
                            disabled={readOnly}
                            options={[
                              { value: "", label: t("day.editorTimeBlockNone") },
                              ...(timeBlockId && !timeBlocks?.some((b) => b.id === timeBlockId)
                                ? [{ value: timeBlockId, label: t("day.editorTimeBlockMissing"), disabled: true }]
                                : []),
                              ...(timeBlocks ?? []).map((b) => ({
                                value: b.id,
                                label: `${b.name} · ${b.startTime}–${b.endTime}`,
                              })),
                            ]}
                          />
                        </>
                      )}
                    </>
                  )}
                  <SettingRow
                    title={t("day.editorWaitsOn")}
                    checked={waitsOn}
                    onChange={setWaitsOn}
                    disabled={readOnly}
                  />
                  {waitsOn && (
                    <>
                      {blockers.some((b) => b.kind !== 'draft') && (
                        <div className="space-y-1.5">
                            {blockers.map((b, idx) => {
                              if (isDraftBlocker(b)) return null;
                              const rowKey =
                                b.kind === 'draft'
                                  ? b.draftId
                                  : b.kind === 'task'
                                    ? `task-${b.sourceTaskId}`
                                    : `event-${b.sourceEventId}`;
                              const label = blockerLabel(b);
                              const icon =
                                b.kind === 'event' ? (
                                  <CalendarDays size={16} className="text-fg-muted" aria-hidden="true" />
                                ) : b.kind === 'draft' ? (
                                  <Sparkles size={16} className="text-accent" aria-hidden="true" />
                                ) : allTasks?.find((s) => s.id === b.sourceTaskId)?.listId ? (
                                  <ListChecks size={16} className="text-fg-muted" aria-hidden="true" />
                                ) : (
                                  <SquareCheck size={16} className="text-fg-muted" aria-hidden="true" />
                                );
                              // Freier Titel (0.1.36): der Entwurfs-Hinweis gehoert an den Namen.
                              const rowTitle = b.kind === 'draft' ? (
                                <span className="flex items-center gap-2 min-w-0">
                                  <span className="truncate text-sm font-semibold text-fg">{label}</span>
                                  <Badge tone="accent">{t("day.editorBlockerNewBadge")}</Badge>
                                </span>
                              ) : label;
                              const removeButton = readOnly ? undefined : (
                                <button
                                  type="button"
                                  onClick={() => removeBlocker(idx)}
                                  aria-label={t("day.editorBlockerRemove")}
                                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <X size={16} aria-hidden="true" />
                                </button>
                              );
                              return (
                                <div key={rowKey} className={BLOCKER_ROW_CLASS}>
                                  <SectionRow leading={icon} title={rowTitle} headerEnd={removeButton} />
                                  {b.kind === 'task' && (
                                    <div className="px-3 pb-3 space-y-2 border-t border-line pt-2">
                                      {/* Genau EINE aus zwei Möglichkeiten → Auswahl-Pillen (0.1.15). */}
                                      <fieldset disabled={readOnly} className="contents">
                                        <ChoicePills<'COUNT' | 'TIME'>
                                          ariaLabel={t("day.editorTrigger")}
                                          value={b.mode}
                                          onChange={(mode) =>
                                            setBlockers((prev) =>
                                              prev.map((p, i) =>
                                                i === idx && p.kind === 'task' ? { ...p, mode } : p,
                                              ),
                                            )
                                          }
                                          options={[
                                            { value: 'COUNT', label: t("day.editorTriggerModeCount") },
                                            { value: 'TIME', label: t("day.editorTriggerModeTime") },
                                          ]}
                                        />
                                      </fieldset>
                                      <div className="flex items-center gap-2">
                                        {b.mode === 'COUNT' ? (
                                          <>
                                            <NumberField
                                              ariaLabel={t("day.editorTriggerCountLabel")}
                                              min={1}
                                              value={b.threshold}
                                              onChange={(raw) =>
                                                setBlockers((prev) =>
                                                  prev.map((p, i) =>
                                                    i === idx && p.kind === 'task'
                                                      ? { ...p, threshold: Math.max(1, Math.round(raw ?? 1)) }
                                                      : p,
                                                  ),
                                                )
                                              }
                                              disabled={readOnly}
                                              className="w-24 shrink-0"
                                            />
                                            <span className="text-xs text-fg-muted">
                                              {t("day.editorTriggerCountLabel")}
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            <NumberField
                                              ariaLabel={t("day.editorTriggerDaysLabel")}
                                              min={1}
                                              value={b.intervalDays}
                                              onChange={(raw) =>
                                                setBlockers((prev) =>
                                                  prev.map((p, i) =>
                                                    i === idx && p.kind === 'task'
                                                      ? { ...p, intervalDays: Math.max(1, Math.round(raw ?? 1)) }
                                                      : p,
                                                  ),
                                                )
                                              }
                                              disabled={readOnly}
                                              className="w-24 shrink-0"
                                            />
                                            <span className="text-xs text-fg-muted">
                                              {t("day.editorTriggerDaysLabel")}
                                            </span>
                                          </>
                                        )}
                                      </div>
                                      <p className="text-xs text-accent italic">
                                        {b.mode === 'COUNT'
                                          ? t("day.editorTriggerPreviewCount", {
                                              count: Math.max(1, Math.floor(b.threshold)),
                                              source: label,
                                            })
                                          : t("day.editorTriggerPreviewDays", {
                                              days: Math.max(1, Math.floor(b.intervalDays)),
                                              source: label,
                                            })}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      )}
                        {/* Bestehende Aufgabe / Listen-Eintrag / Termin verknüpfen */}
                        {(selectableTaskSources.length > 0 || selectableEventChoices.length > 0) && (
                          <SelectField
                            value={null}
                            onChange={addBlockerFromSelect}
                            disabled={readOnly}
                            ariaLabel={t("day.editorBlockerAdd")}
                            placeholder={t("day.editorBlockerAdd")}
                            // 4894: searchable — the list shortens while typing.
                            search={{
                              placeholder: t("day.blockerSearch"),
                              noMatch: (query) => t("day.blockerSearchNone", { query }),
                            }}
                            options={[
                              ...selectableTaskSources.map(({ task, list }) => ({
                                value: `task:${task.id}`,
                                group: t("day.editorBlockerGroupTasks"),
                                label: list
                                  ? t("day.editorTriggerSourceListPrefix", { list: list.title, title: task.title })
                                  : task.title,
                              })),
                              ...selectableEventChoices.map(({ event, date }) => ({
                                value: `event:${event.id}`,
                                group: t("day.editorBlockerGroupEvents"),
                                label: `${event.title} — ${new Date(`${date}T00:00:00`).toLocaleDateString(appLocale())}`,
                              })),
                            ]}
                          />
                        )}
                    </>
                  )}
                  {onCreateBlockerTask && !readOnly && (
                    <>
                      <SettingRow
                        title={t("day.editorBeforeTask")}
                        description={t("day.editorBeforeTaskHint")}
                        checked={beforeOn}
                        onChange={setBeforeOn}
                      />
                      {beforeOn && (
                        <>
                          {blockers.some((b) => b.kind === 'draft') && (
                            <div className="space-y-1.5">
                                {blockers.map((b, idx) => {
                                  if (!isDraftBlocker(b)) return null;
                                  const rowKey =
                                    b.kind === 'draft'
                                      ? b.draftId
                                      : b.kind === 'task'
                                        ? `task-${b.sourceTaskId}`
                                        : `event-${b.sourceEventId}`;
                                  const label = blockerLabel(b);
                                  const icon =
                                    b.kind === 'event' ? (
                                      <CalendarDays size={16} className="text-fg-muted" aria-hidden="true" />
                                    ) : b.kind === 'draft' ? (
                                      <Sparkles size={16} className="text-accent" aria-hidden="true" />
                                    ) : allTasks?.find((s) => s.id === b.sourceTaskId)?.listId ? (
                                      <ListChecks size={16} className="text-fg-muted" aria-hidden="true" />
                                    ) : (
                                      <SquareCheck size={16} className="text-fg-muted" aria-hidden="true" />
                                    );
                                  // Freier Titel (0.1.36): der Entwurfs-Hinweis gehoert an den Namen.
                                  const rowTitle = b.kind === 'draft' ? (
                                    <span className="flex items-center gap-2 min-w-0">
                                      <span className="truncate text-sm font-semibold text-fg">{label}</span>
                                      <Badge tone="accent">{t("day.editorBlockerNewBadge")}</Badge>
                                    </span>
                                  ) : label;
                                  const removeButton = readOnly ? undefined : (
                                    <button
                                      type="button"
                                      onClick={() => removeBlocker(idx)}
                                      aria-label={t("day.editorBlockerRemove")}
                                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      <X size={16} aria-hidden="true" />
                                    </button>
                                  );
                                  return (
                                    <div key={rowKey} className={BLOCKER_ROW_CLASS}>
                                      <SectionRow leading={icon} title={rowTitle} headerEnd={removeButton} />
                                      {b.kind === 'task' && (
                                        <div className="px-3 pb-3 space-y-2 border-t border-line pt-2">
                                          {/* Genau EINE aus zwei Möglichkeiten → Auswahl-Pillen (0.1.15). */}
                                          <fieldset disabled={readOnly} className="contents">
                                            <ChoicePills<'COUNT' | 'TIME'>
                                              ariaLabel={t("day.editorTrigger")}
                                              value={b.mode}
                                              onChange={(mode) =>
                                                setBlockers((prev) =>
                                                  prev.map((p, i) =>
                                                    i === idx && p.kind === 'task' ? { ...p, mode } : p,
                                                  ),
                                                )
                                              }
                                              options={[
                                                { value: 'COUNT', label: t("day.editorTriggerModeCount") },
                                                { value: 'TIME', label: t("day.editorTriggerModeTime") },
                                              ]}
                                            />
                                          </fieldset>
                                          <div className="flex items-center gap-2">
                                            {b.mode === 'COUNT' ? (
                                              <>
                                                <NumberField
                                                  ariaLabel={t("day.editorTriggerCountLabel")}
                                                  min={1}
                                                  value={b.threshold}
                                                  onChange={(raw) =>
                                                    setBlockers((prev) =>
                                                      prev.map((p, i) =>
                                                        i === idx && p.kind === 'task'
                                                          ? { ...p, threshold: Math.max(1, Math.round(raw ?? 1)) }
                                                          : p,
                                                      ),
                                                    )
                                                  }
                                                  disabled={readOnly}
                                                  className="w-24 shrink-0"
                                                />
                                                <span className="text-xs text-fg-muted">
                                                  {t("day.editorTriggerCountLabel")}
                                                </span>
                                              </>
                                            ) : (
                                              <>
                                                <NumberField
                                                  ariaLabel={t("day.editorTriggerDaysLabel")}
                                                  min={1}
                                                  value={b.intervalDays}
                                                  onChange={(raw) =>
                                                    setBlockers((prev) =>
                                                      prev.map((p, i) =>
                                                        i === idx && p.kind === 'task'
                                                          ? { ...p, intervalDays: Math.max(1, Math.round(raw ?? 1)) }
                                                          : p,
                                                      ),
                                                    )
                                                  }
                                                  disabled={readOnly}
                                                  className="w-24 shrink-0"
                                                />
                                                <span className="text-xs text-fg-muted">
                                                  {t("day.editorTriggerDaysLabel")}
                                                </span>
                                              </>
                                            )}
                                          </div>
                                          <p className="text-xs text-accent italic">
                                            {b.mode === 'COUNT'
                                              ? t("day.editorTriggerPreviewCount", {
                                                  count: Math.max(1, Math.floor(b.threshold)),
                                                  source: label,
                                                })
                                              : t("day.editorTriggerPreviewDays", {
                                                  days: Math.max(1, Math.floor(b.intervalDays)),
                                                  source: label,
                                                })}
                                          </p>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                            </div>
                          )}
                        {/* Schnell-Anlage (805): das Feld mit Beschriftung auf eigener Zeile,
                            Ziel und „Hinzufügen" darunter (0.1.37). */}
                        {(
                          <div className="space-y-2">
                            <TextField
                              label={t("day.editorBlockerDraftLabel")}
                              value={blockerDraftTitle}
                              onChange={setBlockerDraftTitle}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addBlockerDraft();
                                }
                              }}
                              placeholder={t("day.editorBlockerDraftExample")}
                            />
                            <div className="flex items-center gap-2">
                              <SelectField
                                value={blockerDraftListId}
                                onChange={setBlockerDraftListId}
                                ariaLabel={t("day.editorBlockerDraftTarget")}
                                className="flex-1 min-w-0"
                                options={[
                                  { value: "", label: t("day.freestandingTasksTitle") },
                                  ...lists.map((l) => ({ value: l.id, label: l.title })),
                                ]}
                              />
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={addBlockerDraft}
                                disabled={!blockerDraftTitle.trim()}
                                className="shrink-0 text-fg-muted hover:bg-accent hover:text-accent-fg font-bold"
                              >
                                {t("day.editorBlockerDraftAdd")}
                              </Button>
                            </div>
                          </div>
                        )}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </FormPart>

            {/* Gehört in eine Liste (Aras' note on Q681); for a house task each viewer's own (4894u). */}
            <FormPart>
              <SettingRow
                title={t("day.editorInList")}
                checked={listOn}
                onChange={setListOn}
                disabled={readOnly}
              />
              {listOn && (
                <>
                {!readOnly && onCreateTaskList && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCreatingList(true)}
                    className="text-xs font-medium -ms-3"
                  >
                    <Plus size={12} aria-hidden="true" /> {t("day.listNew")}
                  </Button>
                )}
                <SelectField
                  ariaLabel={t("day.taskCard.list")}
                  value={listId}
                  onChange={setListId}
                  disabled={readOnly}
                  options={[
                    { value: "", label: t("day.editorListNone") },
                    ...lists.map((l) => ({ value: l.id, label: l.title })),
                  ]}
                />
                </>
              )}
            </FormPart>
          </div>
        </CollapsibleSection>}

        {/* Sub-Aufgaben (1155b) — nur für Top-Level-Aufgaben außerhalb von Listen */}
        {showSubtaskSection && (
          <div>
            <span className="text-xs text-fg-muted font-bold mb-1 block">
              {t("day.editorSubtasks")}
            </span>
            <p className="text-xs text-fg-muted mb-2">{t("day.editorSubtasksHint")}</p>
            {subtasks.length === 0 ? (
              <p className="text-xs text-fg-muted py-1">{t("day.editorSubtasksEmpty")}</p>
            ) : (
              <div className="space-y-1 mb-2">
                {subtasks.map((sub) => {
                  const done = sub.status === 'done';
                  return (
                    <div
                      key={sub.id}
                      className="flex items-center gap-2 ps-2 relative"
                    >
                      <CornerDownRight
                        size={14}
                        className="text-fg-muted shrink-0"
                        aria-hidden
                      />
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          done ? 'bg-accent' : 'bg-surface-2'
                        }`}
                        aria-hidden
                      />
                      <button
                        type="button"
                        onClick={() => onOpenSubtask?.(sub)}
                        disabled={!onOpenSubtask}
                        aria-label={`${t("day.editorSubtaskOpen")}: ${sub.title}`}
                        className={`flex-1 text-start text-sm truncate ${
                          done ? 'line-through text-fg-muted' : 'text-fg-muted'
                        } ${onOpenSubtask ? 'hover:text-accent' : 'cursor-default'}`}
                      >
                        {sub.title}
                      </button>
                      {onOpenSubtask && (
                        <ChevronRight size={14} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {!readOnly && onAddSubtask && (
              <div className="flex items-center gap-2">
                <TextField
                  ariaLabel={t("day.editorSubtaskPlaceholder")}
                  value={subDraft}
                  onChange={setSubDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  placeholder={t("day.editorSubtaskPlaceholder")}
                  className="flex-1 min-w-0"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleAddSubtask}
                  disabled={!subDraft.trim()}
                  className="text-fg-muted hover:bg-accent hover:text-accent-fg font-bold"
                >
                  {t("day.editorSubtaskAdd")}
                </Button>
              </div>
            )}
          </div>
        )}
        {!showSubtaskSection && !editing && !listId && (
          <p className="text-xs text-fg-muted italic">
            {t("day.editorSubtasksNeedSave")}
          </p>
        )}

        {/* Was die Schalter tun und worauf „Wartet auf …" wartet, sagt die
            Anleitung (0.1.34) — die Seite wiederholt es nicht (3694). */}
        <HelpLink
          file="5 Alltag Bedienung.md"
          section="Aufgaben & Listen anlegen, ändern, löschen"
          label={t("day.taskHelpMore")}
          onOpenHelp={onOpenHelp}
        />

        {/* Neue Liste aus dieser Seite heraus (Support #103). Gestapelte Seite
            (0.1.8 `layer="stacked"`, 3695): die halb ausgefüllte Aufgabe bleibt
            darunter stehen, und die angelegte Liste steht danach in ihr drin. */}
        {creatingList && onCreateTaskList && (
          <TaskListEditorModal
            initial={null}
            layer="stacked"
            myDeviceId={myDeviceId}
            contacts={contacts}
            samePerson={samePerson}
            onOpenProfile={onOpenProfile}
            onOpenQRCode={onOpenQRCode}
            onOpenSettings={onOpenSettings}
            onOpenHelp={onOpenHelp}
            onSave={(patch) => {
              const created = onCreateTaskList(patch);
              if (created) setListId(created.id);
              setCreatingList(false);
            }}
            onClose={() => setCreatingList(false)}
          />
        )}
        {/* 3276: Löschen fragt zweimal (0.1.8). */}
        {editing && initial && onDelete && (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            layer="stacked"
            title={t("day.taskDeleteTitle", { title: title.trim() || initial?.title || "" })}
            confirmLabel={t("day.editorDelete")}
            cancelLabel={t("common.cancel")}
            variant="delete"
            finalDescription={t(initial?.recurrence ? "day.taskDeleteFinalSeries" : "day.taskDeleteFinal")}
            onConfirm={onDelete}
          >
            {/* 4851e: a house task is the house's — deleting it removes it for
                every member (room_task_remove), nobody is asked. */}
            {house ? (
              <NoticeBox tone="warning" icon={<Users size={16} aria-hidden="true" />}>
                {t("day.editorHouseTaskDeleteHint")}
              </NoticeBox>
            ) : sharedMemberCount > 0 && (
              <NoticeBox tone="warning" icon={<Users size={16} aria-hidden="true" />}>
                {t("day.editorTaskDeleteSharedHint")}
              </NoticeBox>
            )}
          </ConfirmDialog>
        )}
    </>
  );

  // A page of its own under the one app header (3694, like the appointment page
  // 0.1.113). It hangs at the document, so it stands over whichever screen
  // opened it; that screen makes itself inert meanwhile (CalendarScreen).
  // Back — also the device's — closes it. No gear (4390, Q684).
  // 4873n (0.1.120): on a wide window the page stands as Alltag's second
  // column (the frame's slot), not over the screen; its head is then the
  // rightmost one and carries the profile picture.
  return createPortal(
    <ColumnSlotContext.Provider value={pageSlot}>
    <div
      className={columnPage
        ? "h-full min-h-0 flex flex-col bg-background text-fg font-sans"
        : "inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges"}
      data-task-page=""
      onKeyDown={handleKey}
      aria-hidden={(creatingList && !listColumn) || undefined}
      {...(creatingList && !listColumn ? ({ inert: "" } as unknown as { inert?: string }) : null)}
    >
      <AppHeader
        title={editing ? t("day.taskEdit") : t("day.taskNew")}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-3">
          {formBody}
        </div>
      </div>
      {/* The one main action stays in sight, outside the scrolling list, never
          disabled (4390, Q683); „Abbrechen" went — back does the same. Read
          only (somebody else's task): no button that only closes (0.1.8). */}
      {(!readOnly || (editing && onDelete)) && (
        <div className={`shrink-0 border-t border-line bg-background ${SCREEN_EDGE} py-3`}>
          {/* 4894 (Q774/Q780): „Aufgabe bearbeiten" — Löschen · Duplizieren in
              one row, „Speichern" full width under it, every one with icon and
              word (in one row the words do not fit at 390 px; so from 320). */}
          <div className="max-w-lg mx-auto flex flex-col gap-2">
            {editing && (onDelete || (onSaveAsNew && !readOnly)) && (
              <div className="flex items-center gap-2">
                {onDelete && (
                  <Button
                    variant="secondary"
                    onClick={() => setConfirmDelete(true)}
                    className="flex-1 text-danger hover:bg-danger-soft"
                  >
                    <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
                  </Button>
                )}
                {onSaveAsNew && !readOnly && (
                  <Button variant="secondary" onClick={() => void handleDuplicate()} disabled={copying} className="flex-1">
                    <Copy size={16} aria-hidden="true" /> {t("calendar.duplicate")}
                  </Button>
                )}
              </div>
            )}
            {!readOnly && (
              <Button onClick={handleSave} block className="font-bold">
                {editing ? (
                  <><Check size={16} aria-hidden="true" /> {t("day.editorSave")}</>
                ) : t("day.taskCreate")}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
    </ColumnSlotContext.Provider>,
    columnPage ?? document.body,
  );
}

/** „Fotos (optional)" (4698): the photos side by side, each with „Entfernen", then the way to add one. */
function TaskPhotosField({ photos, onChange, readOnly }: {
  photos: EditorTaskPhoto[];
  onChange: (next: EditorTaskPhoto[]) => void;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <div className="w-full">
      <p className="block mb-1.5 text-sm font-medium text-fg">{t("day.taskPhotosLabel")}</p>
      {photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {photos.map((ph) => (
            <div key={ph.attachmentId} className="flex flex-col items-center gap-1">
              <EditorPhotoThumb photo={ph} />
              {!readOnly && (
                <Button variant="secondary" size="sm" onClick={() => onChange(photos.filter((x) => x.attachmentId !== ph.attachmentId))}>
                  {t("day.taskPhotoRemove")}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {!readOnly && (
        <label className="mt-2 inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-surface border border-line border-dashed text-sm text-fg-muted cursor-pointer hover:text-fg focus-within:ring-2 focus-within:ring-accent">
          <Camera size={16} aria-hidden="true" />
          {busy ? t("day.approvalPhotoCompressing") : photos.length > 0 ? t("day.taskPhotoAnother") : t("day.taskPhotoAdd")}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setBusy(true);
              try {
                const dataUrl = await compressPhotoToDataUrl(file);
                onChange([...photos, { attachmentId: newAttachmentId(), mime: "image/jpeg", dataUrl }]);
              } catch { /* an unreadable picture adds nothing */ }
              setBusy(false);
            }}
          />
        </label>
      )}
    </div>
  );
}

function EditorPhotoThumb({ photo }: { photo: EditorTaskPhoto }) {
  const stored = useAttachmentDataUrl(photo.dataUrl ? undefined : photo.attachmentId);
  const url = photo.dataUrl ?? stored.url;
  return url
    ? <img src={url} alt="" className="w-20 h-20 rounded-lg object-cover shrink-0" />
    : <span className="w-20 h-20 rounded-lg bg-surface-2 shrink-0" aria-hidden="true" />;
}

// ── „Für wen" (4894, card 0.1.119) ─────────────────────────────────────────

// ── „Erinnerung" rows (4894) ────────────────────────────────────────────────

/**
 * One row per reminder: the choice (0.1.32, `flex-1 min-w-0`) · its time
 * (`w-24`) · × „Entfernen"; „Eigene" adds a second line (number, Tage/Wochen,
 * „vorher"), „An einem bestimmten Tag" a date. Then „Erinnerung hinzufügen"
 * (0.1.49). A row that counts from the due date without one says so.
 */
function ReminderRowsField({ rows, onChange, readOnly, wantsDue }: {
  rows: ReminderRow[];
  onChange: (next: ReminderRow[]) => void;
  readOnly: boolean;
  wantsDue: boolean;
}) {
  const { t } = useTranslation();
  const patch = (key: string, p: Partial<ReminderRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const choices: { value: ReminderChoice; label: string }[] = [
    { value: "due", label: t("day.reminderOnDue") },
    { value: "day1", label: t("calendar.rem1day") },
    { value: "week1", label: t("day.reminderWeekBefore") },
    { value: "custom", label: t("calendar.remCustom") },
    { value: "date", label: t("day.reminderOnDate") },
  ];
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.key} className="space-y-2">
          <div className="flex items-center gap-2">
            <SelectField<ReminderChoice>
              value={r.choice}
              onChange={(choice) => patch(r.key, { choice })}
              ariaLabel={t("day.taskCard.reminder")}
              className="flex-1 min-w-0"
              disabled={readOnly}
              options={choices}
            />
            <TextField
              form="time"
              ariaLabel={t("day.reminderTime")}
              value={minutesToHHMM(r.minutes)}
              onChange={(next) => patch(r.key, { minutes: hhmmToMinutes(next) })}
              disabled={readOnly}
              className="w-28 shrink-0"
            />
            {!readOnly && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                aria-label={t("day.taskPhotoRemove")}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
          {r.choice === "custom" && (
            <div className="flex items-center gap-2">
              <NumberField
                ariaLabel={t("calendar.reminderCustomValue")}
                min={1}
                max={999}
                value={r.customN}
                onChange={(raw) => patch(r.key, { customN: Math.max(1, Math.round(raw ?? 1)) })}
                disabled={readOnly}
                className="w-20 shrink-0"
              />
              <SelectField<"days" | "weeks">
                value={r.customUnit}
                onChange={(customUnit) => patch(r.key, { customUnit })}
                ariaLabel={t("calendar.reminderCustomValue")}
                className="w-auto"
                disabled={readOnly}
                options={[
                  { value: "days", label: t("calendar.unitDays") },
                  { value: "weeks", label: t("calendar.unitWeeks") },
                ]}
              />
              <span className="text-sm text-fg-muted">{t("day.reminderBefore")}</span>
            </div>
          )}
          {r.choice === "date" && (
            <TextField
              form="date"
              ariaLabel={t("day.reminderOnDate")}
              value={r.date}
              onChange={(date) => patch(r.key, { date })}
              disabled={readOnly}
            />
          )}
        </div>
      ))}
      {wantsDue && <p className="text-xs text-fg-muted">{t("day.editorReminderNeedsDueDate")}</p>}
      {!readOnly && (
        <AddEntryButton
          size="sm"
          label={t("calendar.bdAddReminder")}
          onClick={() => onChange([...rows, newReminderRow()])}
        />
      )}
    </div>
  );
}
