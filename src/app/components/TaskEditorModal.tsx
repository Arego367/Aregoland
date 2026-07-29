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

import { useState, useMemo } from "react";
import { useDraft } from "@/app/hooks/use-draft";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import {
  X,
  Trash2,
  UserPlus,
  Check,
  Lock,
  CornerDownRight,
  ChevronRight,
  ChevronDown,
  CalendarDays,
  ListChecks,
  SquareCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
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
} from "@/app/lib/tasks";
import { buildRRule, parseRRule, expandRecurrence } from "@/app/lib/rrule";
import Button from "./Button";
import NoticeBox from "./NoticeBox";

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
  displayName: string;
}

interface Props {
  initial: Task | null;
  defaultDueDate?: string;
  defaultListId?: string;
  /** Vorbelegte Mitglieder beim NEU-Anlegen (z.B. Kreis-Mitglieder) — abwählbar. */
  defaultInvitedMemberIds?: string[];
  lists: TaskList[];
  /** Zeitblöcke für die Zuordnungs-Auswahl (5.58). Alle Blöcke wählbar — auch
   *  nicht-unterbrechbare wie Arbeit oder Schlaf. Ohne Prop kein Picker. */
  timeBlocks?: TimeBlock[];
  /** Eigene deviceId — wird beim Speichern in `invitedMembers` aufgenommen,
   *  damit der Sender selbst eigene Stati pflegen kann (1108d). */
  myDeviceId?: string;
  /** Verfügbare Kontakte für den Mitglieder-Picker (1108d). */
  contacts?: ContactPickerEntry[];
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

// ── Picker-Konstanten (gleicher Wertebereich wie Termin-Editor in CalendarScreen.tsx) ──

const COLORS = [
  { id: "blue", bg: "bg-accent", ring: "ring-accent" },
  { id: "purple", bg: "bg-icon-violet-solid", ring: "ring-icon-violet" },
  { id: "pink", bg: "bg-icon-pink-solid", ring: "ring-icon-pink" },
  { id: "green", bg: "bg-accent", ring: "ring-accent" },
  { id: "orange", bg: "bg-warning", ring: "ring-warning" },
  { id: "teal", bg: "bg-icon-teal-solid", ring: "ring-icon-teal" },
];

// Reminder-Uhrzeit (ab 485): statt fester Offsets stellt der Nutzer die genaue
// Uhrzeit am Fälligkeitstag ein. Default ist 09:00 = 540 Minuten.
const DEFAULT_REMINDER_MINUTES = 9 * 60;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Minuten seit Mitternacht → "HH:MM" für das <input type="time">. */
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

export default function TaskEditorModal({
  initial,
  defaultDueDate,
  defaultListId,
  defaultInvitedMemberIds,
  lists,
  timeBlocks,
  myDeviceId,
  contacts,
  allTasks,
  calendarEvents,
  onCreateBlockerTask,
  onAddSubtask,
  onOpenSubtask,
  readOnly,
  inline,
  onSave,
  onDelete,
  onClose,
}: Props) {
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
  // Mitglieder-Picker (1108d) — initial befüllt aus invitedMembers (ohne mich);
  // beim Neu-Anlegen greift die optionale Vorbelegung (Kreis-Mitglieder).
  const initialMemberIds = initial
    ? (initial.invitedMembers ?? [])
        .filter((m) => m.deviceId !== myDeviceId)
        .map((m) => m.deviceId)
    : (defaultInvitedMemberIds ?? []).filter((id) => id !== myDeviceId);
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [showMemberPicker, setShowMemberPicker] = useState(false);
  const [requiresApproval, setRequiresApproval] = useState<boolean>(
    initial?.requiresApproval ?? false,
  );
  // „Ich mache selbst mit" (5.65): beim Bearbeiten aus dem Bestand ableiten (bin
  // ich Teilnehmer?), beim Neu-Anlegen Default an — abwählbar wie jedes Mitglied.
  const [includeSelf, setIncludeSelf] = useState<boolean>(() =>
    initial?.invitedMembers && myDeviceId
      ? initial.invitedMembers.some((m) => m.deviceId === myDeviceId)
      : true,
  );
  const memberStatus = useMemo(() => {
    const map = new Map<string, TaskInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.deviceId, m);
    return map;
  }, [initial]);
  const availableContacts = contacts ?? [];
  // Geteilte Aufgabe (817g): beim Löschen ehrlich sagen, dass die Mitglieder nur
  // gefragt werden — die Aufgabe verschwindet nicht bei ihnen.
  const sharedMemberCount = (initial?.invitedMembers ?? [])
    .filter((m) => m.deviceId !== myDeviceId).length;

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
  const triggerSources = useMemo<{ task: Task; list: TaskList | undefined }[]>(() => {
    if (!allTasks) return [];
    const selfId = initial?.id;
    const listById = new Map(lists.map((l) => [l.id, l] as const));
    return allTasks
      .filter((t) => t.id !== selfId)
      .filter((t) => !(selfId && t.parentTaskId === selfId))
      .filter((t) => !t.invitedBy || t.invitedBy === myDeviceId)
      .map((t) => ({ task: t, list: t.listId ? listById.get(t.listId) : undefined }))
      .sort((a, b) => (a.task.title || "").localeCompare(b.task.title || ""));
  }, [allTasks, initial?.id, lists, myDeviceId]);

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
      if (ev.rrule) {
        const next = expandRecurrence(ev.date, ev.rrule, today, horizon, ev.exdates)
          .filter((d) => d >= today)
          .find((d) => !isCalendarEventPast(ev, d));
        if (next) out.push({ event: ev, date: next });
      } else if (ev.date >= today && !isCalendarEventPast(ev)) {
        out.push({ event: ev, date: ev.date });
      }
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
      return `${ev.title} — ${new Date(`${date}T00:00:00`).toLocaleDateString()}`;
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

  const toggleMember = (deviceId: string) => {
    setMemberIds((prev) => prev.includes(deviceId)
      ? prev.filter((id) => id !== deviceId)
      : [...prev, deviceId]);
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
      // Freigabe nur bei geteilten Aufgaben ohne Wiederholung (5.60) — sonst
      // verworfen (Muster allowMultiTap): ohne Mitglieder gibt es niemanden,
      // der melden könnte; pro Vorkommen gibt es keinen Schwebe-Zustand.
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
        // Guard gegen Doppel-Adds (z.B. Pfeiltasten-Navigation im nativen
        // Select feuert pro Schritt ein change-Event).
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
        <label className="block">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("day.taskPlaceholder")}
            autoFocus={!inline}
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </label>

        <label className="block mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorDueDate")}
          </span>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark] disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </label>

        {/* Priorität 1–10 (803) — höher = wichtiger, sortiert die Alltag-Anzeige. */}
        <label className="block mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorPriority")}
          </span>
          <select
            value={priority}
            onChange={(e) => setPriority(clampTaskPriority(parseInt(e.target.value, 10)))}
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {Array.from(
              { length: TASK_PRIORITY_MAX - TASK_PRIORITY_MIN + 1 },
              (_, i) => TASK_PRIORITY_MIN + i,
            ).map((p) => (
              <option key={p} value={p}>
                {p === TASK_PRIORITY_MIN
                  ? t("day.editorPriorityLowest", { value: p })
                  : p === TASK_PRIORITY_DEFAULT
                    ? t("day.editorPriorityNormal", { value: p })
                    : p === TASK_PRIORITY_MAX
                      ? t("day.editorPriorityHighest", { value: p })
                      : `${p}`}
              </option>
            ))}
          </select>
          {escalatedPriority > clampTaskPriority(initial?.priority) && (
            <p className="text-xs text-warning mt-1">
              {t("day.editorPriorityEscalatedHint", { value: escalatedPriority })}
            </p>
          )}
        </label>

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
          : !!(timeBlocks && timeBlocks.length > 0) || !!timeBlockId) && (
          <label className="block mt-4">
            <span className="text-xs text-fg-muted font-bold mb-1 block">
              {t("day.editorTimeBlock")}
            </span>
            <select
              value={timeBlockId}
              onChange={(e) => setTimeBlockId(e.target.value)}
              disabled={readOnly}
              className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="">{t("day.editorTimeBlockNone")}</option>
              {timeBlockId && !timeBlocks?.some((b) => b.id === timeBlockId) && (
                <option value={timeBlockId} disabled>
                  {t("day.editorTimeBlockMissing")}
                </option>
              )}
              {(timeBlocks ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.startTime}–{b.endTime}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorList")}
          </span>
          <select
            value={listId}
            onChange={(e) => setListId(e.target.value)}
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="">{t("day.editorListNone")}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
        </label>

        <label className="block mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorDescription")}
          </span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("day.editorDescriptionPlaceholder")}
            rows={3}
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent resize-none disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </label>

        {/* Farb-Picker (Sub c) — gleicher Wertebereich wie Termin-Farb-Picker */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorColor")}
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setColor("")}
              disabled={readOnly}
              className={`w-7 h-7 rounded-full border-2 border-dashed transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                color === "" ? "border-fg scale-110" : "border-line hover:border-line"
              }`}
              aria-label={t("day.editorColorNone")}
              title={t("day.editorColorNone")}
            />
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setColor(c.id)}
                disabled={readOnly}
                className={`w-7 h-7 rounded-full ${c.bg} transition-all disabled:cursor-not-allowed ${
                  color === c.id
                    ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110`
                    : "opacity-60 hover:opacity-100"
                }`}
                aria-label={`Farbe ${c.id}`}
              />
            ))}
            <input aria-label={t("day.editorCustomColorAria")}
              type="color"
              value={color.startsWith("#") ? color : "#3b82f6"}
              onChange={(e) => setColor(e.target.value)}
              disabled={readOnly}
              className="w-7 h-7 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("day.editorColorCustom")}
            />
          </div>
        </div>

        {/* Erinnerung-Picker (Uhrzeit am Fälligkeitstag, 485) */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorReminder")}
          </span>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line cursor-pointer has-[:disabled]:opacity-50 has-[:disabled]:cursor-not-allowed">
              <input
                type="checkbox"
                checked={effectiveReminderEnabled}
                onChange={(e) => setReminderEnabled(e.target.checked)}
                disabled={readOnly || !canRemind}
                className="w-5 h-5 accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <span className="text-sm text-fg-muted">{t("day.editorReminderEnable")}</span>
            </label>
            {effectiveReminderEnabled && (
              <input
                type="time"
                value={minutesToHHMM(reminderMinutes)}
                onChange={(e) => setReminderMinutes(hhmmToMinutes(e.target.value))}
                disabled={readOnly}
                aria-label={t("day.editorReminderTime")}
                className="min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent [color-scheme:dark] disabled:opacity-50 disabled:cursor-not-allowed"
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
            <select
              value={effectiveRecurFreq}
              onChange={(e) => setRecurFreq(e.target.value as RecurFreq)}
              disabled={readOnly || !canRecur}
              className="flex-1 px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
            >
              <option value="NONE">{t("day.editorRecurNone")}</option>
              <option value="DAILY">{t("day.editorRecurDaily")}</option>
              <option value="WEEKLY">{t("day.editorRecurWeekly")}</option>
              <option value="MONTHLY">{t("day.editorRecurMonthly")}</option>
              <option value="YEARLY">{t("day.editorRecurYearly")}</option>
            </select>
            {effectiveRecurFreq !== 'NONE' && (
              <div className="flex items-center gap-1">
                <span className="text-xs text-fg-muted">{t("day.editorRecurEvery")}</span>
                <input aria-label={t("day.editorRecurEvery")}
                  type="number"
                  min={1}
                  value={recurInterval}
                  onChange={(e) => setRecurInterval(parseInt(e.target.value, 10) || 1)}
                  disabled={readOnly}
                  className="w-16 px-2 py-3 rounded-xl bg-surface border border-line text-fg text-sm text-center focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50 disabled:cursor-not-allowed"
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
            <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface border border-line cursor-pointer">
              <span className="text-sm text-fg-muted">
                {t("day.editorPriorityEscalation")}
              </span>
              <input
                type="checkbox"
                checked={priorityEscalation}
                onChange={(e) => setPriorityEscalation(e.target.checked)}
                disabled={readOnly}
                className="w-5 h-5 accent-accent"
              />
            </label>
            <p className="text-xs text-fg-muted mt-1">{t("day.editorPriorityEscalationHint")}</p>
          </div>
        )}

        {/* Multi-Tap-Schalter (1155b) — nur bei Recurrence */}
        {isRecurring && (
          <div className="mt-4">
            <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface border border-line cursor-pointer">
              <span className="text-sm text-fg-muted">
                {t("day.editorMultiTap")}
              </span>
              <input
                type="checkbox"
                checked={allowMultiTap}
                onChange={(e) => setAllowMultiTap(e.target.checked)}
                disabled={readOnly}
                className="w-5 h-5 accent-accent"
              />
            </label>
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
                return (
                  <div key={rowKey} className="rounded-xl bg-surface border border-line">
                    <div className="flex items-center gap-2 px-3 py-2">
                      {b.kind === 'event' ? (
                        <CalendarDays size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
                      ) : b.kind === 'draft' ? (
                        <Sparkles size={16} className="shrink-0 text-accent" aria-hidden="true" />
                      ) : allTasks?.find((s) => s.id === b.sourceTaskId)?.listId ? (
                        <ListChecks size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
                      ) : (
                        <SquareCheck size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
                      )}
                      <span className="flex-1 min-w-0 truncate text-sm text-fg">
                        {blockerLabel(b)}
                      </span>
                      {b.kind === 'draft' && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-accent-soft text-accent text-[10px] font-bold uppercase">
                          {t("day.editorBlockerNewBadge")}
                        </span>
                      )}
                      {b.kind === 'task' && (
                        <button
                          type="button"
                          onClick={() => setExpandedBlocker(isExpanded ? null : idx)}
                          aria-label={t("day.editorBlockerSettings")}
                          aria-expanded={isExpanded}
                          className="shrink-0 p-2 -my-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <ChevronDown
                            size={16}
                            className={`transition-transform ${isExpanded ? "rotate-180" : ""}`}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => removeBlocker(idx)}
                          aria-label={t("day.editorBlockerRemove")}
                          className="shrink-0 p-2 -my-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <X size={16} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {isExpanded && b.kind === 'task' && (
                      <div className="px-3 pb-3 space-y-2 border-t border-line pt-2">
                        <div className="flex items-center gap-2 text-xs">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name={`trigger-mode-${idx}`}
                              checked={b.mode === 'COUNT'}
                              onChange={() =>
                                setBlockers((prev) =>
                                  prev.map((p, i) =>
                                    i === idx && p.kind === 'task' ? { ...p, mode: 'COUNT' } : p,
                                  ),
                                )
                              }
                              disabled={readOnly}
                              className="accent-accent"
                            />
                            <span className="text-fg-muted">{t("day.editorTriggerModeCount")}</span>
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name={`trigger-mode-${idx}`}
                              checked={b.mode === 'TIME'}
                              onChange={() =>
                                setBlockers((prev) =>
                                  prev.map((p, i) =>
                                    i === idx && p.kind === 'task' ? { ...p, mode: 'TIME' } : p,
                                  ),
                                )
                              }
                              disabled={readOnly}
                              className="accent-accent"
                            />
                            <span className="text-fg-muted">{t("day.editorTriggerModeTime")}</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          {b.mode === 'COUNT' ? (
                            <>
                              <input aria-label={t("day.editorTriggerCountLabel")}
                                type="number"
                                min={1}
                                value={b.threshold}
                                onChange={(e) =>
                                  setBlockers((prev) =>
                                    prev.map((p, i) =>
                                      i === idx && p.kind === 'task'
                                        ? { ...p, threshold: parseInt(e.target.value, 10) || 1 }
                                        : p,
                                    ),
                                  )
                                }
                                disabled={readOnly}
                                className="w-20 px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm text-center focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
                              />
                              <span className="text-xs text-fg-muted">
                                {t("day.editorTriggerCountLabel")}
                              </span>
                            </>
                          ) : (
                            <>
                              <input aria-label={t("day.editorTriggerDaysLabel")}
                                type="number"
                                min={1}
                                value={b.intervalDays}
                                onChange={(e) =>
                                  setBlockers((prev) =>
                                    prev.map((p, i) =>
                                      i === idx && p.kind === 'task'
                                        ? { ...p, intervalDays: parseInt(e.target.value, 10) || 1 }
                                        : p,
                                    ),
                                  )
                                }
                                disabled={readOnly}
                                className="w-20 px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm text-center focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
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
                  </div>
                );
              })}
            </div>
          )}

          {/* Bestehende Aufgabe / Listen-Eintrag / Termin verknüpfen */}
          {(selectableTaskSources.length > 0 || selectableEventChoices.length > 0) && (
            <select
              value=""
              onChange={(e) => addBlockerFromSelect(e.target.value)}
              disabled={readOnly}
              aria-label={t("day.editorBlockerAdd")}
              className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
            >
              <option value="">{t("day.editorBlockerAdd")}</option>
              {selectableTaskSources.length > 0 && (
                <optgroup label={t("day.editorBlockerGroupTasks")}>
                  {selectableTaskSources.map(({ task, list }) => (
                    <option key={task.id} value={`task:${task.id}`}>
                      {list
                        ? t("day.editorTriggerSourceListPrefix", { list: list.title, title: task.title })
                        : task.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {selectableEventChoices.length > 0 && (
                <optgroup label={t("day.editorBlockerGroupEvents")}>
                  {selectableEventChoices.map(({ event, date }) => (
                    <option key={event.id} value={`event:${event.id}`}>
                      {event.title} — {new Date(`${date}T00:00:00`).toLocaleDateString()}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          )}

          {/* Schnell-Anlage (805): neuen Eintrag anlegen, der sofort blockiert */}
          {onCreateBlockerTask && !readOnly && (
            <div className="mt-2 flex items-center gap-2">
              <input aria-label={t("day.editorBlockerDraftPlaceholder")}
                type="text"
                value={blockerDraftTitle}
                onChange={(e) => setBlockerDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBlockerDraft();
                  }
                }}
                placeholder={t("day.editorBlockerDraftPlaceholder")}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <select
                value={blockerDraftListId}
                onChange={(e) => setBlockerDraftListId(e.target.value)}
                aria-label={t("day.editorBlockerDraftTarget")}
                className="max-w-[40%] px-3 py-2 rounded-lg bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value="">{t("day.freestandingTasksTitle")}</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
              </select>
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
            {memberIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {memberIds.map((id) => {
                  const c = availableContacts.find((ct) => ct.deviceId === id);
                  const status = memberStatus.get(id)?.status;
                  const dot = status === 'done' ? '✓ ' : status === 'snoozed' ? '⏸ ' : '';
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-accent-soft text-accent text-xs font-medium"
                    >
                      {dot}{c?.displayName ?? id.slice(0, 8)}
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
            {!readOnly && (
              <button
                type="button"
                onClick={() => setShowMemberPicker((v) => !v)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-surface text-fg-muted hover:text-fg transition-colors"
              >
                <UserPlus size={14} aria-hidden="true" /> {t("day.editorAddMembers")}
              </button>
            )}
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Lock size={12} aria-hidden="true" />
                {t("day.editorMembersReadOnly")}
              </div>
            )}
            <AnimatePresence>
              {showMemberPicker && !readOnly && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden mt-2"
                >
                  <div className="max-h-40 overflow-y-auto space-y-1 bg-surface rounded-xl p-2">
                    {availableContacts.map((c) => {
                      const selected = memberIds.includes(c.deviceId);
                      return (
                        <button
                          key={c.deviceId}
                          type="button"
                          onClick={() => toggleMember(c.deviceId)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                            selected ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-surface-2"
                          }`}
                        >
                          <span className="truncate">{c.displayName}</span>
                          {selected && <Check size={14} className="text-accent shrink-0" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* „Ich mache selbst mit" (5.65) — nur bei geteilten Aufgaben.
                Aus = der Ersteller stellt die Aufgabe nur (bleibt Urheber),
                ist aber kein Erlediger. Beim Empfänger sinnlos → nur beim Urheber. */}
            {memberIds.length > 0 && !readOnly && (
              <div className="mt-3">
                <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface border border-line cursor-pointer">
                  <span className="text-sm text-fg-muted">
                    {t("day.editorIncludeSelf")}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeSelf}
                    onChange={(e) => setIncludeSelf(e.target.checked)}
                    className="w-5 h-5 accent-accent"
                  />
                </label>
                <p className="text-xs text-fg-muted mt-1">{t("day.editorIncludeSelfHint")}</p>
              </div>
            )}
            {/* Freigabe-Schalter (5.60) — nur bei geteilten Aufgaben ohne
                Wiederholung. Beim Empfänger sichtbar aber gesperrt, damit er
                erkennt, dass seine Erledigung bestätigt werden muss. */}
            {(memberIds.length > 0 || initial?.requiresApproval) && (
              <div className="mt-3">
                <label className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface border border-line cursor-pointer">
                  <span className="text-sm text-fg-muted">
                    {t("day.editorRequiresApproval")}
                  </span>
                  <input
                    type="checkbox"
                    checked={requiresApproval}
                    onChange={(e) => setRequiresApproval(e.target.checked)}
                    disabled={readOnly}
                    className="w-5 h-5 accent-accent"
                  />
                </label>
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
                <input aria-label={t("day.editorSubtaskPlaceholder")}
                  type="text"
                  value={subDraft}
                  onChange={(e) => setSubDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  placeholder={t("day.editorSubtaskPlaceholder")}
                  className="flex-1 px-3 py-2 rounded-lg bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent"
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

        {initial && onDelete && !readOnly && confirmDelete && sharedMemberCount > 0 && (
          <NoticeBox tone="warning" className="mt-4" icon={<Users size={16} aria-hidden="true" />}>
            {t("day.editorTaskDeleteSharedHint")}
          </NoticeBox>
        )}
        {/* Nur-Lesen (fremde Aufgabe): kein Fuß-Knopf, der bloß schließt (0.1.8) —
            dafür ist das X im Kopf da. Die Zeile bleibt nur, wenn sie etwas trägt. */}
        {(!readOnly || (initial && onDelete)) && (
        <div className="flex items-center gap-2 mt-6">
          {initial && onDelete && (
            confirmDelete ? (
              <Button variant="danger" onClick={onDelete}>
                <Trash2 size={16} aria-hidden="true" />{" "}
                {t(initial?.recurrence ? "day.editorDeleteConfirmSeries" : "day.editorDeleteConfirm")}
              </Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setConfirmDelete(true)}
                className="text-danger hover:bg-danger-soft"
              >
                <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
              </Button>
            )
          )}
          <div className="flex-1" />
          {!readOnly && (
            <>
              <Button variant="secondary" onClick={onClose} className="text-fg-muted">
                {t("day.editorCancel")}
              </Button>
              <Button onClick={handleSave} disabled={!title.trim()}>
                {t("day.editorSave")}
              </Button>
            </>
          )}
        </div>
        )}
    </>
  );

  if (inline) {
    return <div onKeyDown={handleKey}>{formBody}</div>;
  }

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div
        className="p-6 pt-2 overflow-y-auto max-h-[90vh]"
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
