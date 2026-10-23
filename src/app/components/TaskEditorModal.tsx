/**
 * TaskEditorModal — voller CRUD-Editor für Tasks (Alltag-Modul).
 *
 * Sheet-Modal von unten. Felder:
 *   - Titel (Pflicht), Fälligkeitsdatum, Liste, Beschreibung (Sub b, 1108b)
 *   - Farbe, Erinnerung, Wiederholung (Sub c, 1108c) — analog Termin-Editor
 *
 * Wird von DayView geöffnet sowohl beim Anlegen ("+ Aufgabe", "+ Eintrag" einer Liste)
 * als auch beim Tap auf eine bestehende Aufgabe oder ein Listen-Item.
 *
 * Recurrence-Hinweis: braucht ein Fälligkeitsdatum als Anker — wenn keins gesetzt
 * ist, wird die Recurrence-Auswahl ausgegraut und beim Speichern verworfen.
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher
 * eigenes Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt
 * zentrale Tokens.
 */

import { appLocale } from "@/app/lib/clock-format";
import { useState, useMemo, useId } from "react";
import SelectField from "./SelectField";
import { useDraft } from "@/app/hooks/use-draft";
import { useTranslation } from "@/i18n/react";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import {
  X,
  Trash2,
  UserPlus,
  Check,
  Lock,
  CornerDownRight,
  ChevronRight,
  CalendarDays,
  ListChecks,
  SquareCheck,
  Sparkles,
  Users,
  Plus,
} from "lucide-react";
import { BottomSheet, ConfirmDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import type {
  Task,
  TaskList,
  TaskReminder,
  TaskInvitedMember,
  TaskDependency,
  TimeBlock,
  CalendarEvent,
} from "@/app/types";
import {
  reminderMinuteOfDay,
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
import { buildRRule, parseRRule } from "@/app/lib/rrule";
import { eventDatesInRange } from "@/app/lib/event-span";
import Button from "./Button";
import CollapsibleSection, { SectionRow } from "./CollapsibleSection";
import Badge from "./Badge";
import TextField from "./TextField";
import NumberField from "./NumberField";
import ColorPicker from "./ColorPicker";
import Toggle, { ToggleTrack } from "./Toggle";
import ChoicePills from "./ChoicePills";
import { toPaletteTone } from "@/app/lib/palette-color";
import NoticeBox from "./NoticeBox";
import TaskListEditorModal, { type TaskListEditorPatch } from "./TaskListEditorModal";
import { onePerPerson, togglePerson } from "@/app/lib/person-picker";
import { TaskSendingLine } from "./SendingLine";

export interface TaskEditorPatch {
  title: string;
  dueDate?: string;
  listId?: string;
  description?: string;
  color?: string;
  reminder?: TaskReminder;
  recurrence?: string;
  /** DeviceIds, mit denen die Aufgabe geteilt wird (1108d). */
  invitedMemberIds?: string[];
  /** Blocker-Liste „Wartet auf …" (1155b → 805). `null` = alle entfernen,
   *  `undefined` = unverändert. */
  dependsOn?: TaskDependency[] | null;
  /** Multi-Tap-Schalter (1155b). Nur sinnvoll bei `recurrence`. */
  allowMultiTap?: boolean;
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
}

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
  /** True wenn als Akkordeon-Inhalt im Aufgaben-Manager (5.45) gerendert — keine
   *  eigene Modal-Hülle, kein Auto-Focus, keine Header/X. */
  inline?: boolean;
  onSave: (input: TaskEditorPatch) => void;
  onDelete?: () => void;
  onClose: () => void;
}

// Reminder-Uhrzeit (ab 485): statt fester Offsets stellt der Nutzer die genaue
// Uhrzeit am Fälligkeitstag ein. Default ist 09:00 = 540 Minuten.
const DEFAULT_REMINDER_MINUTES = 9 * 60;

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

type RecurFreq = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

function recurrenceToState(rrule: string | undefined): { freq: RecurFreq; interval: number } {
  if (!rrule) return { freq: 'NONE', interval: 1 };
  const parsed = parseRRule(rrule);
  if (!parsed) return { freq: 'NONE', interval: 1 };
  return { freq: parsed.freq as RecurFreq, interval: parsed.interval || 1 };
}

function stateToRecurrence(freq: RecurFreq, interval: number): string | undefined {
  if (freq === 'NONE') return undefined;
  return buildRRule({ freq, interval: Math.max(1, Math.floor(interval)) });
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

export default function TaskEditorModal({
  initial,
  defaultDueDate,
  defaultListId,
  defaultInvitedMemberIds,
  defaultIncludeSelf,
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
  inline,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const { t } = useTranslation();
  // Feld-Ids — die sichtbaren Beschriftungen haengen per `htmlFor` daran.
  const fieldId = useId();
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
  const [description, setDescription, clearDescriptionDraft] = useDraft(
    draftKey ? `${draftKey}-description` : null,
    initial?.description ?? "",
  );
  const [color, setColor] = useState<string>(initial?.color ?? "");
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(!!initial?.reminder);
  const [reminderMinutes, setReminderMinutes] = useState<number>(
    initial?.reminder ? reminderMinuteOfDay(initial.reminder) : DEFAULT_REMINDER_MINUTES,
  );
  const initialRecur = recurrenceToState(initial?.recurrence);
  const [recurFreq, setRecurFreq] = useState<RecurFreq>(initialRecur.freq);
  const [recurInterval, setRecurInterval] = useState<number>(initialRecur.interval);
  // Multi-Tap-Schalter (1155b). Default seit 1161d = aus — Opt-in, jeder muss es
  // bei einer wiederkehrenden Aufgabe ausdrücklich einschalten.
  const [allowMultiTap, setAllowMultiTap] = useState<boolean>(
    initial?.allowMultiTap ?? false,
  );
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
  // Welche Task-Blocker-Reihe zeigt gerade ihre Schwellen-Einstellung? (Index)
  const [expandedBlocker, setExpandedBlocker] = useState<number | null>(null);
  // Schnell-Anlage-Entwurf (805): Titel + Ziel ('' = freistehende Aufgabe).
  const [blockerDraftTitle, setBlockerDraftTitle] = useState("");
  const [blockerDraftListId, setBlockerDraftListId] = useState("");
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
  const [showMemberPicker, setShowMemberPicker] = useState(false);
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
  const memberStatus = useMemo(() => {
    const map = new Map<string, TaskInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.deviceId, m);
    return map;
  }, [initial]);
  // The badge is drawn for a person, the entry stands under the id she was
  // invited under — those are the same id in the normal case and not after a
  // fold, so the fallback asks per person (1967b).
  const memberStatusOf = (id: string): TaskInvitedMember | undefined =>
    memberStatus.get(id)
    ?? (initial?.invitedMembers ?? []).find((m) => samePerson(m.deviceId, id));
  const availableContacts = contacts ?? [];
  // Geteilte Aufgabe (817g): beim Löschen ehrlich sagen, dass die Mitglieder nur
  // gefragt werden — die Aufgabe verschwindet nicht bei ihnen.
  const sharedMemberCount = (initial?.invitedMembers ?? [])
    .filter((m) => !isMine(m.deviceId)).length;

  const canRecur = !!dueDate;
  const effectiveRecurFreq: RecurFreq = canRecur ? recurFreq : 'NONE';
  const isRecurring = effectiveRecurFreq !== 'NONE';

  // Erinnerung braucht — wie die Wiederholung — das Fälligkeitsdatum als Anker.
  // Ohne Datum wird sie beim Speichern verworfen, sonst bliebe beim Datum-Löschen
  // eine tote Erinnerung gespeichert, die nie auslösen kann (164b).
  const canRemind = !!dueDate;
  const effectiveReminderEnabled = canRemind && reminderEnabled;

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
  const showSubtaskSection =
    !!initial?.id && !initial.parentTaskId && !initial.listId;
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
    const trimmed = title.trim();
    if (!trimmed) return;
    const recurrence = stateToRecurrence(effectiveRecurFreq, recurInterval);
    // Blocker auflösen (805): Drafts werden erst JETZT über den Parent angelegt
    // — bricht der Nutzer den Editor vorher ab, ist nichts entstanden.
    const resolvedDeps: TaskDependency[] = [];
    for (const b of blockers) {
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
    onSave({
      title: trimmed,
      dueDate: dueDate || undefined,
      listId: listId || undefined,
      description: description.trim() || undefined,
      color: color || undefined,
      reminder: effectiveReminderEnabled
        ? { atMinutes: reminderMinutes, channel: 'push' }
        : undefined,
      recurrence,
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
      dependsOn: resolvedDeps.length > 0 ? resolvedDeps : null,
      allowMultiTap: recurrence ? allowMultiTap : undefined,
      timeBlockId: timeBlockId || undefined,
      priority: clampTaskPriority(priority),
      priorityEscalation: recurrence && priorityEscalation ? true : undefined,
      // Freigabe nur bei geteilten Aufgaben (5.60) — sonst verworfen (Muster
      // allowMultiTap): ohne Mitglieder gibt es niemanden, der melden könnte.
      // Wiederkehrend ist erlaubt: dann schwebt/gilt jedes Vorkommen für sich (11.24).
      requiresApproval:
        memberIds.length > 0 && requiresApproval ? true : undefined,
      // Selbst-Teilnahme nur bei geteilten Aufgaben relevant (5.65).
      includeSelf: memberIds.length > 0 ? includeSelf : undefined,
    });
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
    setExpandedBlocker(null);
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

  const formBody = (
    <>
        {readOnly && (
          <div className="mb-4 flex items-start gap-2 px-4 py-3 rounded-xl bg-surface border border-line text-sm text-fg-muted">
            <Lock size={16} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
            <span>{t("day.editorReadOnlyHint")}</span>
          </div>
        )}
        <TextField
          label={t("day.editorTitle")}
          value={title}
          onChange={setTitle}
          placeholder={t("day.taskPlaceholder")}
          autoFocus={!inline}
          disabled={readOnly}
        />

        <TextField
          form="date"
          label={t("day.editorDueDate")}
          value={dueDate}
          onChange={setDueDate}
          disabled={readOnly}
          className="mt-4"
        />

        {/* Priorität 1–10 (803) — höher = wichtiger, sortiert die Alltag-Anzeige. */}
        <div className="mt-4">
          <label htmlFor={`${fieldId}-priority`} className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorPriority")}
          </label>
          <SelectField<number>
            id={`${fieldId}-priority`}
            value={priority}
            onChange={(v) => setPriority(clampTaskPriority(v))}
            disabled={readOnly}
            options={Array.from(
              { length: TASK_PRIORITY_MAX - TASK_PRIORITY_MIN + 1 },
              (_, i) => TASK_PRIORITY_MIN + i,
            ).map((p) => ({
              value: p,
              label:
                p === TASK_PRIORITY_MIN
                  ? t("day.editorPriorityLowest", { value: p })
                  : p === TASK_PRIORITY_DEFAULT
                    ? t("day.editorPriorityNormal", { value: p })
                    : p === TASK_PRIORITY_MAX
                      ? t("day.editorPriorityHighest", { value: p })
                      : `${p}`,
            }))}
          />
          {escalatedPriority > clampTaskPriority(initial?.priority) && (
            <p className="text-xs text-warning mt-1">
              {t("day.editorPriorityEscalatedHint", { value: escalatedPriority })}
            </p>
          )}
        </div>

        {/* Zeitblock-Zuordnung (5.58) — die Aufgabe weiß, in welchem Block sie
            liegt; der Tag kommt aus dem Fälligkeitsdatum. Alle Blöcke wählbar,
            auch nicht-unterbrechbare (Arbeit, Schlaf). Sichtbar auch ohne
            Blöcke, solange eine (verwaiste) Zuordnung besteht — sonst wäre sie
            nicht mehr lösbar. Bei readOnly (empfangene geteilte Aufgabe) nur,
            wenn die ID lokal auflösbar ist: die Block-ID des Senders ist hier
            bedeutungslos und würde fälschlich als „Gelöschter Zeitblock"
            stehen (Zeitblöcke sind privat, die UI blendet Fremd-IDs aus). */}
        {(readOnly
          ? !!timeBlockId && !!timeBlocks?.some((b) => b.id === timeBlockId)
          : !!(timeBlocks && timeBlocks.length > 0) || !!timeBlockId || !!onCreateTimeBlock) && (
          <div className="mt-4">
            {/* Anlegen steht NEBEN dem Feld, nicht darin: die aufgeklappte Liste
                bleibt eine reine Auswahl-Liste (0.1.32 „Wählen und Verwalten
                trennen") — dasselbe Muster wie „Typen verwalten" am Block-Typ
                (5.10.7). Ohne den Knopf wäre der erste Zeitblock aus dem
                Aufgaben-Dialog heraus gar nicht anlegbar. */}
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${fieldId}-timeblock`} className="text-xs text-fg-muted font-bold block">
                {t("day.editorTimeBlock")}
              </label>
              {!readOnly && onCreateTimeBlock && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onCreateTimeBlock(setTimeBlockId)}
                  className="text-xs font-medium"
                >
                  <Plus size={12} aria-hidden="true" /> {t("calendar.addTimeBlock")}
                </Button>
              )}
            </div>
            <SelectField
              id={`${fieldId}-timeblock`}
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
          </div>
        )}

        <div className="mt-4">
          <div className="flex items-center justify-between mb-1">
            <label htmlFor={`${fieldId}-list`} className="text-xs text-fg-muted font-bold block">
              {t("day.editorList")}
            </label>
            {!readOnly && onCreateTaskList && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCreatingList(true)}
                className="text-xs font-medium"
              >
                <Plus size={12} aria-hidden="true" /> {t("day.listNew")}
              </Button>
            )}
          </div>
          <SelectField
            id={`${fieldId}-list`}
            value={listId}
            onChange={setListId}
            disabled={readOnly}
            options={[
              { value: "", label: t("day.editorListNone") },
              ...lists.map((l) => ({ value: l.id, label: l.title })),
            ]}
          />
        </div>

        <TextField
          form="multiline"
          label={t("day.editorDescription")}
          value={description}
          onChange={setDescription}
          placeholder={t("day.editorDescriptionPlaceholder")}
          rows={3}
          disabled={readOnly}
          className="mt-4"
        />

        {/* Farb-Picker (Sub c) — gleicher Wertebereich wie Termin-Farb-Picker */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorColor")}
          </span>
          {/* Farb-Auswahl (0.1.42) statt der früheren Reihe aus sechs eigenen
              Farb-Knöpfen plus nativem Farbwähler. „Keine Farbe" bleibt eine
              eigene Wahl daneben — die Auswahl selbst kennt keinen Leer-Zustand.
              `fieldset disabled` sperrt beides auf einen Schlag, wenn die
              Aufgabe nur gelesen werden darf. */}
          <fieldset disabled={readOnly} className="contents">
            <div className="flex flex-col gap-2">
              {/* Leer = „Keine Farbe": dann ist KEIN Fleck gewählt (2847) —
                  `toPaletteTone("")` fiele auf Blau zurück, und die Gruppe
                  zeigte zwei Wahlen zugleich. Ein Wert außerhalb des Satzes
                  lässt die Auswahl leer und den ersten Fleck tabbar. */}
              <ColorPicker<string>
                value={color === "" ? "" : toPaletteTone(color)}
                onChange={setColor}
                ariaLabel={t("day.editorColor")}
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
        </div>

        {/* Erinnerung-Picker (Uhrzeit am Fälligkeitstag, 485) */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorReminder")}
          </span>
          <div className="flex items-center gap-2">
            <div className={`flex items-center gap-2 min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line ${readOnly || !canRemind ? "opacity-50" : ""}`}>
              <Toggle
                checked={effectiveReminderEnabled}
                onChange={setReminderEnabled}
                disabled={readOnly || !canRemind}
                aria-label={t("day.editorReminderEnable")}
              />
              <span className="text-sm text-fg-muted">{t("day.editorReminderEnable")}</span>
            </div>
            {effectiveReminderEnabled && (
              <TextField
                form="time"
                value={minutesToHHMM(reminderMinutes)}
                onChange={(next) => setReminderMinutes(hhmmToMinutes(next))}
                disabled={readOnly}
                ariaLabel={t("day.editorReminderTime")}
              />
            )}
          </div>
          {!dueDate && (
            <p className="text-xs text-fg-muted mt-1">{t("day.editorReminderNeedsDueDate")}</p>
          )}
        </div>

        {/* Wiederholung-Picker (Sub c) */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorRecurrence")}
          </span>
          <div className="flex items-center gap-2">
            <SelectField<RecurFreq>
              value={effectiveRecurFreq}
              onChange={setRecurFreq}
              disabled={readOnly || !canRecur}
              ariaLabel={t("day.editorRecurrence")}
              className="flex-1"
              options={[
                { value: "NONE", label: t("day.editorRecurNone") },
                { value: "DAILY", label: t("day.editorRecurDaily") },
                { value: "WEEKLY", label: t("day.editorRecurWeekly") },
                { value: "MONTHLY", label: t("day.editorRecurMonthly") },
                { value: "YEARLY", label: t("day.editorRecurYearly") },
              ]}
            />
            {effectiveRecurFreq !== 'NONE' && (
              <div className="flex items-center gap-1">
                <span className="text-xs text-fg-muted">{t("day.editorRecurEvery")}</span>
                <NumberField
                  ariaLabel={t("day.editorRecurEvery")}
                  min={1}
                  value={recurInterval}
                  onChange={(raw) => setRecurInterval(Math.max(1, Math.round(raw ?? 1)))}
                  disabled={readOnly}
                  className="w-20 shrink-0"
                />
              </div>
            )}
          </div>
          {!canRecur && (
            <p className="text-xs text-fg-muted mt-1">{t("day.editorRecurNeedsDueDate")}</p>
          )}
        </div>

        {/* „mit Prio"-Schalter (803) — nur bei Recurrence: verpasste
            Fälligkeitstermine heben die Priorität automatisch um je 1 (Deckel 10). */}
        {isRecurring && (
          <div className="mt-4">
            <button
              type="button"
              role="switch"
              aria-checked={priorityEscalation}
              disabled={readOnly}
              onClick={() => setPriorityEscalation(!priorityEscalation)}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="text-sm text-fg-muted">
                {t("day.editorPriorityEscalation")}
              </span>
              <ToggleTrack checked={priorityEscalation} disabled={readOnly} />
            </button>
            <p className="text-xs text-fg-muted mt-1">{t("day.editorPriorityEscalationHint")}</p>
          </div>
        )}

        {/* Multi-Tap-Schalter (1155b) — nur bei Recurrence */}
        {isRecurring && (
          <div className="mt-4">
            <button
              type="button"
              role="switch"
              aria-checked={allowMultiTap}
              disabled={readOnly}
              onClick={() => setAllowMultiTap(!allowMultiTap)}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="text-sm text-fg-muted">
                {t("day.editorMultiTap")}
              </span>
              <ToggleTrack checked={allowMultiTap} disabled={readOnly} />
            </button>
            <p className="text-xs text-fg-muted mt-1">{t("day.editorMultiTapHint")}</p>
          </div>
        )}

        {/* Blocker-Picker (1155b → 805) — Wartet auf … */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorTrigger")}
          </span>

          {blockers.length > 0 && (
            <div className="space-y-1.5 mb-2">
              {blockers.map((b, idx) => {
                const rowKey =
                  b.kind === 'draft'
                    ? b.draftId
                    : b.kind === 'task'
                      ? `task-${b.sourceTaskId}`
                      : `event-${b.sourceEventId}`;
                const isExpanded = b.kind === 'task' && expandedBlocker === idx;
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
                // Er ist ein Schildchen, nichts Bedienbares — nur Bedienbares waere
                // im Titel verboten.
                const rowTitle = b.kind === 'draft' ? (
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-sm font-semibold text-fg">{label}</span>
                    <Badge tone="accent">{t("day.editorBlockerNewBadge")}</Badge>
                  </span>
                ) : label;
                // Loeschen sitzt in der Rand-Zone `headerEnd` — sie ist Geschwister
                // des Klapp-Knopfes, nie in ihm (ein Knopf im Knopf waere ungueltig).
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
                // Nur die Aufgaben-Zeile hat etwas zum Aufklappen. Die anderen
                // beiden kommen aus DERSELBEN Zeilen-Grundlage (0.1.36), damit die
                // Liste nicht zwei Bauarten mit unterschiedlicher Hoehe mischt.
                if (b.kind !== 'task') {
                  return (
                    <SectionRow
                      key={rowKey}
                      className={BLOCKER_ROW_CLASS}
                      leading={icon}
                      title={rowTitle}
                      headerEnd={removeButton}
                    />
                  );
                }
                return (
                  <CollapsibleSection
                    key={rowKey}
                    className={BLOCKER_ROW_CLASS}
                    leading={icon}
                    title={label}
                    isOpen={isExpanded}
                    onToggle={() => setExpandedBlocker(isExpanded ? null : idx)}
                    headerEnd={removeButton}
                  >
                    {(
                      <div className="px-3 pb-3 space-y-2 border-t border-line pt-2">
                        {/* Genau EINE aus zwei Möglichkeiten → Auswahl-Pillen
                            (0.1.15) statt zweier roher Radio-Kästchen: die
                            hatten kein 44-px-Tap-Ziel und keinen Gruppen-Namen
                            für die Sprachausgabe. */}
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
                                source: blockerLabel(b),
                              })
                            : t("day.editorTriggerPreviewDays", {
                                days: Math.max(1, Math.floor(b.intervalDays)),
                                source: blockerLabel(b),
                              })}
                        </p>
                      </div>
                    )}
                  </CollapsibleSection>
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

          {/* Schnell-Anlage (805): neuen Eintrag anlegen, der sofort blockiert */}
          {onCreateBlockerTask && !readOnly && (
            <div className="mt-2 flex items-center gap-2">
              <TextField
                ariaLabel={t("day.editorBlockerDraftPlaceholder")}
                value={blockerDraftTitle}
                onChange={setBlockerDraftTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBlockerDraft();
                  }
                }}
                placeholder={t("day.editorBlockerDraftPlaceholder")}
                className="flex-1 min-w-0"
              />
              <SelectField
                value={blockerDraftListId}
                onChange={setBlockerDraftListId}
                ariaLabel={t("day.editorBlockerDraftTarget")}
                className="max-w-[40%]"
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
                className="text-fg-muted hover:bg-accent hover:text-accent-fg font-bold"
              >
                {t("day.editorBlockerDraftAdd")}
              </Button>
            </div>
          )}
          <p className="text-xs text-fg-muted mt-1">{t("day.editorTriggerHint")}</p>
        </div>

        {/* Mitglieder-Picker (Sub d, 1108d) — Aufgabe einladen */}
        {availableContacts.length > 0 && (
          <div className="mt-4">
            <span className="text-xs text-fg-muted font-bold mb-1 block">
              {t("day.editorMembers")}
            </span>
            {/* 2755 (0.1.68): the line above the picker — the picker is the
                recipient list. Only the owner sees it: at the recipient the
                picker is locked, and they sent nothing. It reads what was
                SENT, so the saved members, not an unsaved selection. */}
            {initial && myDeviceId && !readOnly && (
              <TaskSendingLine
                object="task"
                id={initial.id}
                members={(initial.invitedMembers ?? []).map((m) => m.deviceId)}
                myDeviceId={myDeviceId}
              />
            )}
            {memberIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {/* One badge per PERSON (1967b): a selection from before the fold
                    can hold two ids of the same human, and she is one member. */}
                {onePerPerson(memberIds, samePerson).map((id) => {
                  const c = availableContacts.find((ct) => samePerson(ct.deviceId, id));
                  const status = memberStatusOf(id)?.status;
                  const dot = status === 'done' ? '✓ ' : status === 'snoozed' ? '⏸ ' : '';
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-accent-soft text-accent text-xs font-medium"
                    >
                      {/* 1187: `||` statt `??` (ein Kontakt ohne Namen liefert
                          den leeren String) und am Ende die Auflösung statt des
                          Geräte-Kennungs-Anfangs. */}
                      {dot}{c?.label || c?.displayName || resolvePeerLabel(id)}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => toggleMember(id)}
                          className="hover:text-fg"
                          aria-label={t("common.close")}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Lock size={12} aria-hidden="true" />
                {t("day.editorMembersReadOnly")}
              </div>
            )}
            {/* Mitglieder wählen — Aufklapper (0.1.36). Vorher ein Knopf mit
                eigener Höhen-Animation, ohne `aria-expanded` und ohne Verbindung
                zum Inhalt. */}
            {!readOnly && (
              <CollapsibleSection
                variant="inline"
                title={t("day.editorAddMembers")}
                summary={memberIds.length > 0 ? String(memberIds.length) : undefined}
                isOpen={showMemberPicker}
                onToggle={() => setShowMemberPicker((v) => !v)}
                leading={<UserPlus size={14} aria-hidden="true" />}
              >
                <div className="max-h-40 overflow-y-auto space-y-1 bg-surface rounded-xl p-2">
                  {availableContacts.map((c) => {
                    const selected = memberIds.some((id) => samePerson(id, c.deviceId));
                    return (
                      <button
                        key={c.deviceId}
                        type="button"
                        onClick={() => toggleMember(c.deviceId)}
                        aria-pressed={selected}
                        className={`w-full flex items-center justify-between p-2 min-h-[44px] rounded-lg text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          selected ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-surface-2"
                        }`}
                      >
                        <span className="truncate">{c.label ?? c.displayName}</span>
                        {selected && <Check size={14} className="text-accent shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </CollapsibleSection>
            )}

            {/* „Ich mache selbst mit" (5.65) — nur bei geteilten Aufgaben.
                Aus = der Ersteller stellt die Aufgabe nur (bleibt Urheber),
                ist aber kein Erlediger. Beim Empfänger sinnlos → nur beim Urheber. */}
            {memberIds.length > 0 && !readOnly && (
              <div className="mt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeSelf}
                  onClick={() => setIncludeSelf(!includeSelf)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="text-sm text-fg-muted">
                    {t("day.editorIncludeSelf")}
                  </span>
                  <ToggleTrack checked={includeSelf} />
                </button>
                <p className="text-xs text-fg-muted mt-1">{t("day.editorIncludeSelfHint")}</p>
              </div>
            )}
            {/* Freigabe-Schalter (5.60) — nur bei geteilten Aufgaben (mit
                Wiederholung pro Vorkommen, 11.24). Beim Empfänger sichtbar aber gesperrt, damit er
                erkennt, dass seine Erledigung bestätigt werden muss. */}
            {(memberIds.length > 0 || initial?.requiresApproval) && (
              <div className="mt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={requiresApproval}
                  disabled={readOnly}
                  onClick={() => setRequiresApproval(!requiresApproval)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="text-sm text-fg-muted">
                    {t("day.editorRequiresApproval")}
                  </span>
                  <ToggleTrack checked={requiresApproval} disabled={readOnly} />
                </button>
                <p className="text-xs text-fg-muted mt-1">
                  {readOnly
                    ? t("day.editorRequiresApprovalReadOnlyHint")
                    : t("day.editorRequiresApprovalHint")}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Sub-Aufgaben (1155b) — nur für Top-Level-Aufgaben außerhalb von Listen */}
        {showSubtaskSection && (
          <div className="mt-4">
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
        {!showSubtaskSection && !initial && !listId && (
          <p className="mt-4 text-xs text-fg-muted italic">
            {t("day.editorSubtasksNeedSave")}
          </p>
        )}

        {/* Nur-Lesen (fremde Aufgabe): kein Fuß-Knopf, der bloß schließt (0.1.8) —
            dafür ist das X im Kopf da. Die Zeile bleibt nur, wenn sie etwas trägt. */}
        {(!readOnly || (initial && onDelete)) && (
        /* Fuß-Zeile bricht um — siehe TaskListEditorModal: ohne `flex-wrap`
           ragte „Speichern" bei 390 px Handy-Breite aus dem Dialog. Der
           `flex-1`-Abstandhalter ist durch `ms-auto` an der rechten Gruppe
           ersetzt, weil er beim Umbruch eine ganze Zeile für sich nähme. */
        <div className="flex flex-wrap items-center gap-2 mt-6">
          {initial && onDelete && (
            <Button
              variant="secondary"
              onClick={() => setConfirmDelete(true)}
              className="text-danger hover:bg-danger-soft"
            >
              <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
            </Button>
          )}
          {!readOnly && (
            <div className="flex flex-wrap items-center justify-end gap-2 ms-auto">
              <Button variant="secondary" onClick={onClose} className="text-fg-muted">
                {t("day.editorCancel")}
              </Button>
              <Button onClick={handleSave} disabled={!title.trim()}>
                {t("day.editorSave")}
              </Button>
            </div>
          )}
        </div>
        )}

        {/* Neue Liste aus diesem Dialog heraus (Support #103). Gestapeltes Blatt
            (0.1.8 `layer="stacked"`) statt eines Wechsels: die halb ausgefüllte
            Aufgabe bleibt darunter stehen, und die angelegte Liste steht danach
            in ihr drin. */}
        {creatingList && onCreateTaskList && (
          <TaskListEditorModal
            initial={null}
            layer="stacked"
            myDeviceId={myDeviceId}
            contacts={contacts}
            samePerson={samePerson}
            onSave={(patch) => {
              const created = onCreateTaskList(patch);
              if (created) setListId(created.id);
              setCreatingList(false);
            }}
            onClose={() => setCreatingList(false)}
          />
        )}
        {/* 3276: Löschen fragt zweimal (0.1.8). */}
        {initial && onDelete && (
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
            {sharedMemberCount > 0 && (
              <NoticeBox tone="warning" icon={<Users size={16} aria-hidden="true" />}>
                {t("day.editorTaskDeleteSharedHint")}
              </NoticeBox>
            )}
          </ConfirmDialog>
        )}
    </>
  );

  if (inline) {
    return <div onKeyDown={handleKey}>{formBody}</div>;
  }

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      {/* One scroll area — the sheet's own: its cap leaves out the banner row and
          the keyboard. A second one in here with a flat 90vh did not, and under
          the test banner „Speichern" stood out of reach (3576al). */}
      <div
        className="p-6 pt-2"
        onKeyDown={handleKey}
      >
        <div className="flex items-center justify-between mb-6">
          <DialogTitle className="text-lg font-bold text-fg">
            {initial ? t("day.taskEdit") : t("day.taskNew")}
          </DialogTitle>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full hover:bg-surface text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t("common.close")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {formBody}
      </div>
    </BottomSheet>
  );
}
