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
} from "lucide-react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import type {
  Task,
  TaskList,
  TaskReminder,
  TaskInvitedMember,
  TaskDependency,
  TimeBlock,
} from "@/app/types";
import {
  reminderMinuteOfDay,
  clampTaskPriority,
  TASK_PRIORITY_MIN,
  TASK_PRIORITY_MAX,
  TASK_PRIORITY_DEFAULT,
} from "@/app/types";
import { effectiveTaskPriority } from "@/app/lib/tasks";
import { buildRRule, parseRRule } from "@/app/lib/rrule";
import Button from "./Button";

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
  /** Trigger-Abhängigkeit (1155b). `null` = entfernen, `undefined` = unverändert. */
  dependsOn?: TaskDependency | null;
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
  /** Alle Tasks (für Trigger-Picker + Sub-Aufgaben-Liste, 1155b). */
  allTasks?: Task[];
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

// ── Trigger-Picker (1155b) ──────────────────────────────────────────────────

type TriggerMode = 'NONE' | 'COUNT' | 'TIME';

interface TriggerState {
  mode: TriggerMode;
  sourceTaskId: string;
  threshold: number;
  intervalDays: number;
  lastResolvedAt?: string;
}

const DEFAULT_TRIGGER_COUNT = 1;
const DEFAULT_TRIGGER_DAYS = 30;

function dependencyToTrigger(dep: TaskDependency | undefined): TriggerState {
  if (!dep) {
    return {
      mode: 'NONE',
      sourceTaskId: '',
      threshold: DEFAULT_TRIGGER_COUNT,
      intervalDays: DEFAULT_TRIGGER_DAYS,
    };
  }
  if (dep.intervalDays != null && dep.intervalDays > 0) {
    return {
      mode: 'TIME',
      sourceTaskId: dep.sourceTaskId,
      threshold: DEFAULT_TRIGGER_COUNT,
      intervalDays: dep.intervalDays,
      lastResolvedAt: dep.lastResolvedAt,
    };
  }
  return {
    mode: 'COUNT',
    sourceTaskId: dep.sourceTaskId,
    threshold: dep.threshold ?? DEFAULT_TRIGGER_COUNT,
    intervalDays: DEFAULT_TRIGGER_DAYS,
    lastResolvedAt: dep.lastResolvedAt,
  };
}

function triggerToDependency(t: TriggerState): TaskDependency | null {
  if (t.mode === 'NONE' || !t.sourceTaskId) return null;
  if (t.mode === 'TIME') {
    return {
      sourceTaskId: t.sourceTaskId,
      intervalDays: Math.max(1, Math.floor(t.intervalDays)),
      lastResolvedAt: t.lastResolvedAt,
    };
  }
  return {
    sourceTaskId: t.sourceTaskId,
    threshold: Math.max(1, Math.floor(t.threshold)),
    lastResolvedAt: t.lastResolvedAt,
  };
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
  onAddSubtask,
  onOpenSubtask,
  readOnly,
  inline,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? defaultDueDate ?? "");
  const [listId, setListId] = useState(initial?.listId ?? defaultListId ?? "");
  // Zeitblock-Zuordnung (5.58). Zeigt der gespeicherte Wert auf einen
  // gelöschten Block, bleibt er als Platzhalter-Option erhalten, bis der Nutzer
  // manuell neu wählt (gleiches Muster wie der Block-Typ-Selector, 5.10.7).
  const [timeBlockId, setTimeBlockId] = useState(initial?.timeBlockId ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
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
  // Trigger-Picker-State (1155b).
  const [trigger, setTrigger] = useState<TriggerState>(() =>
    dependencyToTrigger(initial?.dependsOn),
  );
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
  const memberStatus = useMemo(() => {
    const map = new Map<string, TaskInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.deviceId, m);
    return map;
  }, [initial]);
  const availableContacts = contacts ?? [];

  const canRecur = !!dueDate;
  const effectiveRecurFreq: RecurFreq = canRecur ? recurFreq : 'NONE';
  const isRecurring = effectiveRecurFreq !== 'NONE';

  // Erinnerung braucht — wie die Wiederholung — das Fälligkeitsdatum als Anker.
  // Ohne Datum wird sie beim Speichern verworfen, sonst bliebe beim Datum-Löschen
  // eine tote Erinnerung gespeichert, die nie auslösen kann (164b).
  const canRemind = !!dueDate;
  const effectiveReminderEnabled = canRemind && reminderEnabled;

  // Trigger-Picker-Quellen (1155b): alle Tasks außer der aktuelle Task und dessen
  // eigene Subs (Anti-Loop). Eingeladene Tasks werden ausgeblendet — deren
  // `completedDates` reflektieren nur den lokalen Member-Status.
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

  const triggerSourceTitle = useMemo(() => {
    if (!trigger.sourceTaskId) return "";
    const entry = triggerSources.find((e) => e.task.id === trigger.sourceTaskId);
    return entry?.task.title ?? "";
  }, [triggerSources, trigger.sourceTaskId]);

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
      dependsOn: triggerToDependency(trigger),
      allowMultiTap: recurrence ? allowMultiTap : undefined,
      timeBlockId: timeBlockId || undefined,
      priority: clampTaskPriority(priority),
      priorityEscalation: recurrence && priorityEscalation ? true : undefined,
      // Freigabe nur bei geteilten Aufgaben ohne Wiederholung (5.60) — sonst
      // verworfen (Muster allowMultiTap): ohne Mitglieder gibt es niemanden,
      // der melden könnte; pro Vorkommen gibt es keinen Schwebe-Zustand.
      requiresApproval:
        !recurrence && memberIds.length > 0 && requiresApproval ? true : undefined,
    });
  };

  const handleAddSubtask = () => {
    const trimmed = subDraft.trim();
    if (!trimmed || !onAddSubtask) return;
    onAddSubtask(trimmed);
    setSubDraft("");
  };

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

        {/* Trigger-Picker (1155b) — Hängt ab von … */}
        <div className="mt-4">
          <span className="text-xs text-fg-muted font-bold mb-1 block">
            {t("day.editorTrigger")}
          </span>
          <select
            value={trigger.sourceTaskId ? trigger.sourceTaskId : ""}
            onChange={(e) => {
              const sourceTaskId = e.target.value;
              if (!sourceTaskId) {
                setTrigger((prev) => ({ ...prev, mode: 'NONE', sourceTaskId: "" }));
              } else {
                setTrigger((prev) => ({
                  ...prev,
                  sourceTaskId,
                  mode: prev.mode === 'NONE' ? 'COUNT' : prev.mode,
                }));
              }
            }}
            disabled={readOnly || triggerSources.length === 0}
            className="w-full px-4 py-3 rounded-xl bg-surface border border-line text-fg text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
          >
            <option value="">{t("day.editorTriggerSourceNone")}</option>
            {triggerSources.map(({ task, list }) => (
              <option key={task.id} value={task.id}>
                {list
                  ? t("day.editorTriggerSourceListPrefix", { list: list.title, title: task.title })
                  : task.title}
              </option>
            ))}
          </select>
          {trigger.mode !== 'NONE' && trigger.sourceTaskId && (
            <div className="mt-2 space-y-2">
              <div className="flex items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="trigger-mode"
                    checked={trigger.mode === 'COUNT'}
                    onChange={() => setTrigger((prev) => ({ ...prev, mode: 'COUNT' }))}
                    disabled={readOnly}
                    className="accent-accent"
                  />
                  <span className="text-fg-muted">{t("day.editorTriggerModeCount")}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="trigger-mode"
                    checked={trigger.mode === 'TIME'}
                    onChange={() => setTrigger((prev) => ({ ...prev, mode: 'TIME' }))}
                    disabled={readOnly}
                    className="accent-accent"
                  />
                  <span className="text-fg-muted">{t("day.editorTriggerModeTime")}</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                {trigger.mode === 'COUNT' ? (
                  <>
                    <input aria-label={t("day.editorTriggerCountLabel")}
                      type="number"
                      min={1}
                      value={trigger.threshold}
                      onChange={(e) =>
                        setTrigger((prev) => ({
                          ...prev,
                          threshold: parseInt(e.target.value, 10) || 1,
                        }))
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
                      value={trigger.intervalDays}
                      onChange={(e) =>
                        setTrigger((prev) => ({
                          ...prev,
                          intervalDays: parseInt(e.target.value, 10) || 1,
                        }))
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
              {triggerSourceTitle && (
                <p className="text-xs text-accent italic">
                  {trigger.mode === 'COUNT'
                    ? t("day.editorTriggerPreviewCount", {
                        count: Math.max(1, Math.floor(trigger.threshold)),
                        source: triggerSourceTitle,
                      })
                    : t("day.editorTriggerPreviewDays", {
                        days: Math.max(1, Math.floor(trigger.intervalDays)),
                        source: triggerSourceTitle,
                      })}
                </p>
              )}
            </div>
          )}
          {triggerSources.length === 0 ? null : (
            <p className="text-xs text-fg-muted mt-1">{t("day.editorTriggerHint")}</p>
          )}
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

            {/* Freigabe-Schalter (5.60) — nur bei geteilten Aufgaben ohne
                Wiederholung. Beim Empfänger sichtbar aber gesperrt, damit er
                erkennt, dass seine Erledigung bestätigt werden muss. */}
            {(memberIds.length > 0 || initial?.requiresApproval) && !isRecurring && (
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
          <Button variant="secondary" onClick={onClose} className="text-fg-muted">
            {readOnly ? t("day.editorClose") : t("day.editorCancel")}
          </Button>
          {!readOnly && (
            <Button onClick={handleSave} disabled={!title.trim()}>
              {t("day.editorSave")}
            </Button>
          )}
        </div>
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
