/**
 * TaskListEditorModal — voller CRUD-Editor für Tages-Listen (Alltag-Modul, 1108b).
 *
 * Sheet-Modal von unten. Pflichtfeld Titel; optional Mitglieder-Picker
 * (Sub d, 1108d) für kollaborative Listen. Im Bearbeiten-Modus zusätzlich
 * Löschen-Aktion (zweistufig). Beim Löschen einer Liste bleiben die Tasks
 * erhalten und werden zu freistehenden Tasks (siehe `removeTaskList` in
 * `tasks.ts`).
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher
 * eigenes Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt
 * zentrale Tokens.
 */

import { useState, useMemo, type FC } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { X, Trash2, UserPlus, Check, Lock } from "lucide-react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import type { TaskList, TaskListInvitedMember } from "@/app/types";

export interface TaskListEditorPatch {
  title: string;
  /** AregolandIds der eingeladenen Mitglieder (1108d). */
  invitedMemberIds?: string[];
}

export interface ContactPickerEntry {
  aregolandId: string;
  displayName: string;
}

interface Props {
  initial: TaskList | null;
  myAregolandId?: string;
  contacts?: ContactPickerEntry[];
  /** True, wenn die Liste von jemand anderem eingeladen wurde — Mitglieder-
   *  Anzeige read-only. */
  readOnly?: boolean;
  onSave: (input: TaskListEditorPatch) => void;
  onDelete?: () => void;
  onClose: () => void;
}

const TaskListEditorModal: FC<Props> = ({
  initial,
  myAregolandId,
  contacts,
  readOnly,
  onSave,
  onDelete,
  onClose,
}) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const initialMemberIds = (initial?.invitedMembers ?? [])
    .filter((m) => m.aregolandId !== myAregolandId)
    .map((m) => m.aregolandId);
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [showMemberPicker, setShowMemberPicker] = useState(false);
  const memberMap = useMemo(() => {
    const map = new Map<string, TaskListInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.aregolandId, m);
    return map;
  }, [initial]);
  const availableContacts = contacts ?? [];

  const toggleMember = (aregolandId: string) => {
    setMemberIds((prev) => prev.includes(aregolandId)
      ? prev.filter((id) => id !== aregolandId)
      : [...prev, aregolandId]);
  };

  const handleSave = () => {
    // Eingeladene Listen sind inhaltlich gesperrt — nur der Sender ändert Titel
    // und Mitglieder (1108d, 5.41). Guard verhindert fremdes Überschreiben per
    // LWW-Broadcast (163b). Eigenen Item-Status pflegt der Empfänger separat.
    if (readOnly) return;
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave({
      title: trimmed,
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
    });
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !showMemberPicker && !readOnly) handleSave();
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div
        className="p-6 pt-2 overflow-y-auto max-h-[90vh]"
        onKeyDown={handleKey}
      >
        <div className="flex items-center justify-between mb-6">
          <DialogTitle className="text-lg font-bold text-white">
            {initial ? t("day.listEdit") : t("day.listNew")}
          </DialogTitle>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full hover:bg-gray-800 text-gray-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={t("common.close")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {readOnly && (
          <div className="mb-4 flex items-start gap-2 px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-sm text-gray-300">
            <Lock size={16} className="mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />
            <span>{t("day.editorListReadOnlyHint")}</span>
          </div>
        )}
        <label className="block">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("day.listPlaceholder")}
            autoFocus
            disabled={readOnly}
            className="w-full px-4 py-3 rounded-xl bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </label>

        {/* Listen-Mitglieder-Picker (Sub d, 1108d) */}
        {availableContacts.length > 0 && (
          <div className="mt-4">
            <span className="text-xs text-gray-500 font-bold mb-1 block">
              {t("day.editorListMembers")}
            </span>
            <p className="text-xs text-gray-500 mb-2">{t("day.editorListMembersHint")}</p>
            {memberIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {memberIds.map((id) => {
                  const c = availableContacts.find((ct) => ct.aregolandId === id);
                  const name = memberMap.get(id)?.name ?? c?.displayName ?? id.slice(0, 8);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-orange-600/20 text-orange-300 text-xs font-medium"
                    >
                      {name}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => toggleMember(id)}
                          className="hover:text-white"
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
                className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-gray-800 text-gray-400 hover:text-white transition-colors"
              >
                <UserPlus size={14} aria-hidden="true" /> {t("day.editorAddMembers")}
              </button>
            )}
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-gray-500">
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
                  <div className="max-h-40 overflow-y-auto space-y-1 bg-gray-800/50 rounded-xl p-2">
                    {availableContacts.map((c) => {
                      const selected = memberIds.includes(c.aregolandId);
                      return (
                        <button
                          key={c.aregolandId}
                          type="button"
                          onClick={() => toggleMember(c.aregolandId)}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                            selected ? "bg-orange-600/15 text-orange-300" : "text-gray-300 hover:bg-gray-700"
                          }`}
                        >
                          <span className="truncate">{c.displayName}</span>
                          {selected && <Check size={14} className="text-orange-400 shrink-0" aria-hidden="true" />}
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
          {initial && onDelete && !readOnly && (
            confirmDelete ? (
              <Button variant="danger" onClick={onDelete}>
                <Trash2 size={16} aria-hidden="true" /> {t("day.editorDeleteConfirm")}
              </Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setConfirmDelete(true)}
                className="text-red-400 hover:bg-red-600/20"
              >
                <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
              </Button>
            )
          )}
          <div className="flex-1" />
          <Button variant="secondary" onClick={onClose} className="text-gray-300">
            {readOnly ? t("day.editorClose") : t("day.editorCancel")}
          </Button>
          {!readOnly && (
            <Button onClick={handleSave} disabled={!title.trim()}>
              {t("day.editorSave")}
            </Button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
};

export default TaskListEditorModal;
