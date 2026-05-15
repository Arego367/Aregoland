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
 */

import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "motion/react";
import { X, Trash2, UserPlus, Check, Lock } from "lucide-react";
import type { Task, TaskList, TaskReminder, TaskInvitedMember } from "@/app/types";
import { buildRRule, parseRRule } from "@/app/lib/rrule";

export interface TaskEditorPatch {
  title: string;
  dueDate?: string;
  listId?: string;
  description?: string;
  color?: string;
  reminder?: TaskReminder;
  recurrence?: string;
  /** AregolandIds, mit denen die Aufgabe geteilt wird (1108d). */
  invitedMemberIds?: string[];
}

export interface ContactPickerEntry {
  aregolandId: string;
  displayName: string;
}

interface Props {
  initial: Task | null;
  defaultDueDate?: string;
  defaultListId?: string;
  lists: TaskList[];
  /** Eigene aregolandId — wird beim Speichern in `invitedMembers` aufgenommen,
   *  damit der Sender selbst eigene Stati pflegen kann (1108d). */
  myAregolandId?: string;
  /** Verfügbare Kontakte für den Mitglieder-Picker (1108d). */
  contacts?: ContactPickerEntry[];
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
  { id: "blue", bg: "bg-blue-600", ring: "ring-blue-500" },
  { id: "purple", bg: "bg-purple-600", ring: "ring-purple-500" },
  { id: "pink", bg: "bg-pink-600", ring: "ring-pink-500" },
  { id: "green", bg: "bg-green-600", ring: "ring-green-500" },
  { id: "orange", bg: "bg-orange-600", ring: "ring-orange-500" },
  { id: "teal", bg: "bg-teal-600", ring: "ring-teal-500" },
];

type ReminderPreset = 'none' | 'sameDay' | '30min' | '1h' | '3h' | '1day' | '1week' | 'custom';

const REMINDER_PRESETS: { value: ReminderPreset; offsetMinutes: number }[] = [
  { value: 'none',    offsetMinutes: -1 },           // -1 = none
  { value: 'sameDay', offsetMinutes: 0 },             // Anker-Stunde am Fälligkeitstag
  { value: '30min',   offsetMinutes: 30 },
  { value: '1h',      offsetMinutes: 60 },
  { value: '3h',      offsetMinutes: 180 },
  { value: '1day',    offsetMinutes: 1440 },          // 1 Tag vorher (selbe Anker-Stunde)
  { value: '1week',   offsetMinutes: 7 * 1440 },
];

function reminderToPreset(r: TaskReminder | undefined): { preset: ReminderPreset; custom: number } {
  if (!r) return { preset: 'none', custom: 60 };
  const match = REMINDER_PRESETS.find((p) => p.offsetMinutes === r.offsetMinutes);
  if (match && match.value !== 'none') return { preset: match.value, custom: r.offsetMinutes };
  return { preset: 'custom', custom: r.offsetMinutes };
}

function presetToReminder(preset: ReminderPreset, custom: number): TaskReminder | undefined {
  if (preset === 'none') return undefined;
  if (preset === 'custom') return { offsetMinutes: Math.max(0, Math.floor(custom)), channel: 'push' };
  const match = REMINDER_PRESETS.find((p) => p.value === preset);
  if (!match) return undefined;
  return { offsetMinutes: match.offsetMinutes, channel: 'push' };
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

export default function TaskEditorModal({
  initial,
  defaultDueDate,
  defaultListId,
  lists,
  myAregolandId,
  contacts,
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
  const [description, setDescription] = useState(initial?.description ?? "");
  const [color, setColor] = useState<string>(initial?.color ?? "");
  const initialReminder = reminderToPreset(initial?.reminder);
  const [reminderPreset, setReminderPreset] = useState<ReminderPreset>(initialReminder.preset);
  const [reminderCustom, setReminderCustom] = useState<number>(initialReminder.custom);
  const initialRecur = recurrenceToState(initial?.recurrence);
  const [recurFreq, setRecurFreq] = useState<RecurFreq>(initialRecur.freq);
  const [recurInterval, setRecurInterval] = useState<number>(initialRecur.interval);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Mitglieder-Picker (1108d) — initial befüllt aus invitedMembers (ohne mich).
  const initialMemberIds = (initial?.invitedMembers ?? [])
    .filter((m) => m.aregolandId !== myAregolandId)
    .map((m) => m.aregolandId);
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [showMemberPicker, setShowMemberPicker] = useState(false);
  const memberStatus = useMemo(() => {
    const map = new Map<string, TaskInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.aregolandId, m);
    return map;
  }, [initial]);
  const availableContacts = contacts ?? [];

  const canRecur = !!dueDate;
  const effectiveRecurFreq: RecurFreq = canRecur ? recurFreq : 'NONE';

  const toggleMember = (aregolandId: string) => {
    setMemberIds((prev) => prev.includes(aregolandId)
      ? prev.filter((id) => id !== aregolandId)
      : [...prev, aregolandId]);
  };

  const handleSave = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave({
      title: trimmed,
      dueDate: dueDate || undefined,
      listId: listId || undefined,
      description: description.trim() || undefined,
      color: color || undefined,
      reminder: presetToReminder(reminderPreset, reminderCustom),
      recurrence: stateToRecurrence(effectiveRecurFreq, recurInterval),
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
    });
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleSave();
    if (e.key === "Escape") onClose();
  };

  const formBody = (
    <>
        <label className="block">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("day.taskPlaceholder")}
            autoFocus={!inline}
            className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>

        <label className="block mt-4">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorDueDate")}
          </span>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 [color-scheme:dark]"
          />
        </label>

        <label className="block mt-4">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorList")}
          </span>
          <select
            value={listId}
            onChange={(e) => setListId(e.target.value)}
            className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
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
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorDescription")}
          </span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("day.editorDescriptionPlaceholder")}
            rows={3}
            className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />
        </label>

        {/* Farb-Picker (Sub c) — gleicher Wertebereich wie Termin-Farb-Picker */}
        <div className="mt-4">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorColor")}
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setColor("")}
              className={`w-7 h-7 rounded-full border-2 border-dashed transition-all ${
                color === "" ? "border-white scale-110" : "border-gray-600 hover:border-gray-400"
              }`}
              aria-label={t("day.editorColorNone")}
              title={t("day.editorColorNone")}
            />
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setColor(c.id)}
                className={`w-7 h-7 rounded-full ${c.bg} transition-all ${
                  color === c.id
                    ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900 scale-110`
                    : "opacity-60 hover:opacity-100"
                }`}
              />
            ))}
            <input
              type="color"
              value={color.startsWith("#") ? color : "#3b82f6"}
              onChange={(e) => setColor(e.target.value)}
              className="w-7 h-7 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
              title={t("day.editorColorCustom")}
            />
          </div>
        </div>

        {/* Erinnerung-Picker (Sub c) */}
        <div className="mt-4">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorReminder")}
          </span>
          <div className="flex items-center gap-2">
            <select
              value={reminderPreset}
              onChange={(e) => setReminderPreset(e.target.value as ReminderPreset)}
              disabled={!dueDate}
              className="flex-1 px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
            >
              <option value="none">{t("day.editorReminderNone")}</option>
              <option value="sameDay">{t("day.editorReminderSameDay")}</option>
              <option value="30min">{t("day.editorReminder30min")}</option>
              <option value="1h">{t("day.editorReminder1h")}</option>
              <option value="3h">{t("day.editorReminder3h")}</option>
              <option value="1day">{t("day.editorReminder1day")}</option>
              <option value="1week">{t("day.editorReminder1week")}</option>
              <option value="custom">{t("day.editorReminderCustom")}</option>
            </select>
            {reminderPreset === 'custom' && (
              <input
                type="number"
                min={0}
                value={reminderCustom}
                onChange={(e) => setReminderCustom(parseInt(e.target.value, 10) || 0)}
                disabled={!dueDate}
                className="w-24 px-3 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                title={t("day.editorReminderMinutes")}
              />
            )}
          </div>
          {!dueDate && (
            <p className="text-xs text-gray-500 mt-1">{t("day.editorReminderNeedsDueDate")}</p>
          )}
        </div>

        {/* Wiederholung-Picker (Sub c) */}
        <div className="mt-4">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorRecurrence")}
          </span>
          <div className="flex items-center gap-2">
            <select
              value={effectiveRecurFreq}
              onChange={(e) => setRecurFreq(e.target.value as RecurFreq)}
              disabled={!canRecur}
              className="flex-1 px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
            >
              <option value="NONE">{t("day.editorRecurNone")}</option>
              <option value="DAILY">{t("day.editorRecurDaily")}</option>
              <option value="WEEKLY">{t("day.editorRecurWeekly")}</option>
              <option value="MONTHLY">{t("day.editorRecurMonthly")}</option>
              <option value="YEARLY">{t("day.editorRecurYearly")}</option>
            </select>
            {effectiveRecurFreq !== 'NONE' && (
              <div className="flex items-center gap-1">
                <span className="text-xs text-gray-400">{t("day.editorRecurEvery")}</span>
                <input
                  type="number"
                  min={1}
                  value={recurInterval}
                  onChange={(e) => setRecurInterval(parseInt(e.target.value, 10) || 1)}
                  className="w-16 px-2 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}
          </div>
          {!canRecur && (
            <p className="text-xs text-gray-500 mt-1">{t("day.editorRecurNeedsDueDate")}</p>
          )}
        </div>

        {/* Mitglieder-Picker (Sub d, 1108d) — Aufgabe einladen */}
        {availableContacts.length > 0 && (
          <div className="mt-4">
            <span className="text-xs text-gray-500 font-bold mb-1 block">
              {t("day.editorMembers")}
            </span>
            {memberIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {memberIds.map((id) => {
                  const c = availableContacts.find((ct) => ct.aregolandId === id);
                  const status = memberStatus.get(id)?.status;
                  const dot = status === 'done' ? '✓ ' : status === 'snoozed' ? '⏸ ' : '';
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-blue-600/20 text-blue-300 text-xs font-medium"
                    >
                      {dot}{c?.displayName ?? id.slice(0, 8)}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => toggleMember(id)}
                          className="hover:text-white"
                          aria-label={t("common.close")}
                        >
                          <X size={12} />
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
                className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-gray-800 text-gray-400 hover:text-white transition-colors"
              >
                <UserPlus size={14} /> {t("day.editorAddMembers")}
              </button>
            )}
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-gray-500">
                <Lock size={12} />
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
                  <div className="max-h-40 overflow-y-auto space-y-1 bg-gray-800/50 rounded-xl p-2">
                    {availableContacts.map((c) => {
                      const selected = memberIds.includes(c.aregolandId);
                      return (
                        <button
                          key={c.aregolandId}
                          type="button"
                          onClick={() => toggleMember(c.aregolandId)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                            selected ? "bg-blue-600/15 text-blue-300" : "text-gray-300 hover:bg-gray-700"
                          }`}
                        >
                          <span className="truncate">{c.displayName}</span>
                          {selected && <Check size={14} className="text-blue-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        <div className="flex items-center gap-2 mt-6">
          {initial && onDelete && (
            confirmDelete ? (
              <button
                onClick={onDelete}
                className="px-4 py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold flex items-center gap-2"
              >
                <Trash2 size={16} /> {t("day.editorDeleteConfirm")}
              </button>
            ) : (
              <button
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-3 rounded-xl bg-gray-800 hover:bg-red-600/20 text-red-400 text-sm font-semibold flex items-center gap-2"
              >
                <Trash2 size={16} /> {t("day.editorDelete")}
              </button>
            )
          )}
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="px-4 py-3 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-semibold"
          >
            {t("day.editorCancel")}
          </button>
          <button
            onClick={handleSave}
            disabled={!title.trim()}
            className="px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-semibold"
          >
            {t("day.editorSave")}
          </button>
        </div>
    </>
  );

  if (inline) {
    return <div onKeyDown={handleKey}>{formBody}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 30, stiffness: 350 }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKey}
        className="w-full max-w-lg bg-gray-900 rounded-t-3xl border-t border-gray-700 p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-bold text-white">
            {initial ? t("day.taskEdit") : t("day.taskNew")}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-gray-800 text-gray-400"
            aria-label={t("common.close")}
          >
            <X size={20} />
          </button>
        </div>
        {formBody}
      </motion.div>
    </motion.div>
  );
}
