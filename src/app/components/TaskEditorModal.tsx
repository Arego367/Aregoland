/**
 * TaskEditorModal — voller CRUD-Editor für Tasks (Alltag-Modul, 1108b).
 *
 * Sheet-Modal von unten. Felder: Titel (Pflicht), Fälligkeitsdatum (optional),
 * Liste-Zuordnung (optional, leer = freistehend), Beschreibung (optional).
 * Im Bearbeiten-Modus zusätzlich Löschen-Aktion (zweistufig: Klick → Bestätigen).
 *
 * Wird von DayView geöffnet sowohl beim Anlegen ("+ Aufgabe", "+ Eintrag" einer Liste)
 * als auch beim Tap auf eine bestehende Aufgabe oder ein Listen-Item.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import { X, Trash2 } from "lucide-react";
import type { Task, TaskList } from "@/app/types";

export interface TaskEditorPatch {
  title: string;
  dueDate?: string;
  listId?: string;
  description?: string;
}

interface Props {
  initial: Task | null;
  defaultDueDate?: string;
  defaultListId?: string;
  lists: TaskList[];
  onSave: (input: TaskEditorPatch) => void;
  onDelete?: () => void;
  onClose: () => void;
}

export default function TaskEditorModal({
  initial,
  defaultDueDate,
  defaultListId,
  lists,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? defaultDueDate ?? "");
  const [listId, setListId] = useState(initial?.listId ?? defaultListId ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave({
      title: trimmed,
      dueDate: dueDate || undefined,
      listId: listId || undefined,
      description: description.trim() || undefined,
    });
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleSave();
    if (e.key === "Escape") onClose();
  };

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

        <label className="block">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("day.taskPlaceholder")}
            autoFocus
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
      </motion.div>
    </motion.div>
  );
}
