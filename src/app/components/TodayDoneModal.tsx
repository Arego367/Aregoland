/**
 * TodayDoneModal — Heute-gemacht-Sicht (1155f).
 *
 * Bilanz- und Korrektur-Sicht für wiederkehrende Aufgaben mit
 * `completedDates[today] > 0`. Pro Eintrag: Titel + Counter + Plus/Minus.
 * Sortierung: zuletzt berührte Aufgabe (`updatedAt` desc) zuerst — dient
 * als „lastCompletedAt"-Proxy, weil `markTaskDone`/`unmarkTaskDone` das
 * Feld bei jedem Schreiben stempeln. Bei Counter 0 verschwindet die Zeile.
 *
 * Aufgerufen vom DayView über (a) Header-Button und (b) Long-Press auf der
 * `MultiTapCounter`-Pille (siehe DayView.ItemRow). Im Long-Press-Pfad wird
 * `focusTaskId` gesetzt — die zugehörige Zeile scrollt in den View und
 * pulsiert für 1.8 s mit Cyan-Hintergrund (analog zum MiniChat-Highlight,
 * 1155d).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { Check, Minus, Plus, X } from "lucide-react";
import type { Task, TaskList } from "@/app/types";

interface TodayDoneModalProps {
  open: boolean;
  todayIso: string;
  tasks: Task[];
  taskLists: TaskList[];
  myAregolandId: string;
  /** Aufgabe, die beim Öffnen hervorgehoben werden soll. */
  focusTaskId?: string | null;
  onIncrement: (taskId: string) => void;
  onDecrement: (taskId: string) => void;
  onClose: () => void;
}

interface DoneEntry {
  task: Task;
  count: number;
  listTitle?: string;
  parentTitle?: string;
  /** ISO-Datetime für Sortierung (`updatedAt`-Proxy). */
  sortKey: string;
}

function buildEntries(
  tasks: Task[],
  taskLists: TaskList[],
  todayIso: string,
  myAregolandId: string,
): DoneEntry[] {
  const listById = new Map(taskLists.map((l) => [l.id, l] as const));
  const taskById = new Map(tasks.map((t) => [t.id, t] as const));
  const entries: DoneEntry[] = [];
  for (const t of tasks) {
    const count = t.completedDates?.[todayIso] ?? 0;
    if (count <= 0) continue;
    // Eingeladene Aufgaben laufen über den Member-Status-Pfad — Counter-
    // Pfad gehört nur den eigenen Aufgaben (siehe 1155c-Regel).
    if ((t.invitedMembers?.length ?? 0) > 0 && t.invitedBy && t.invitedBy !== myAregolandId) {
      continue;
    }
    entries.push({
      task: t,
      count,
      listTitle: t.listId ? listById.get(t.listId)?.title : undefined,
      parentTitle: t.parentTaskId ? taskById.get(t.parentTaskId)?.title : undefined,
      sortKey: t.updatedAt ?? t.createdAt ?? "",
    });
  }
  entries.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
  return entries;
}

export default function TodayDoneModal({
  open,
  todayIso,
  tasks,
  taskLists,
  myAregolandId,
  focusTaskId = null,
  onIncrement,
  onDecrement,
  onClose,
}: TodayDoneModalProps) {
  const { t } = useTranslation();

  const entries = useMemo(
    () => buildEntries(tasks, taskLists, todayIso, myAregolandId),
    [tasks, taskLists, todayIso, myAregolandId],
  );

  const [highlightId, setHighlightId] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement | null>());

  useEffect(() => {
    if (!open || !focusTaskId) return;
    setHighlightId(focusTaskId);
    // Warten bis Radix den Content gerendert + die Refs gesetzt sind.
    const raf = window.requestAnimationFrame(() => {
      const row = rowRefs.current.get(focusTaskId);
      row?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const t = window.setTimeout(() => setHighlightId(null), 1800);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [open, focusTaskId]);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 data-[state=open]:animate-fadeIn" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-gray-900 rounded-3xl border border-gray-800 shadow-2xl p-5 z-50 data-[state=open]:animate-contentShow max-h-[85vh] flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <Dialog.Title className="flex items-center gap-2 text-base font-bold text-white">
              <Check size={18} className="text-green-400" />
              {t("day.todayDoneTitle")}
            </Dialog.Title>
            <Dialog.Close
              className="p-1.5 rounded-full hover:bg-gray-800 text-gray-400 hover:text-white"
              aria-label={t("day.todayDoneClose")}
            >
              <X size={18} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-xs text-gray-500 mb-3">
            {t("day.todayDoneHint")}
          </Dialog.Description>

          <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-2">
            {entries.length === 0 && (
              <div className="text-sm text-gray-500 italic px-2 py-6 text-center">
                {t("day.todayDoneEmpty")}
              </div>
            )}
            {entries.map(({ task, count, listTitle, parentTitle }) => {
              const isHighlight = highlightId === task.id;
              const context = parentTitle
                ? t("day.todayDoneInParent", { parent: parentTitle })
                : listTitle
                  ? t("day.todayDoneInList", { list: listTitle })
                  : t("day.todayDoneFreestanding");
              return (
                <div
                  key={task.id}
                  ref={(el) => { rowRefs.current.set(task.id, el); }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors ${
                    isHighlight
                      ? "bg-cyan-500/15 border-cyan-400/60"
                      : "bg-gray-800 border-gray-700/60"
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-white truncate">{task.title}</div>
                    <div className="text-[11px] text-gray-500 truncate">{context}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDecrement(task.id)}
                    className="w-7 h-7 rounded-full bg-gray-700 hover:bg-gray-600 text-gray-100 flex items-center justify-center shrink-0"
                    aria-label={t("day.todayDoneDecrement")}
                  >
                    <Minus size={14} />
                  </button>
                  <span
                    className="min-w-[2.25rem] text-center text-xs font-bold tracking-wide px-2 py-0.5 rounded-full bg-green-700/80 border border-green-500/70 text-green-50 shrink-0"
                    aria-label={t("day.multiTapCount", { count })}
                  >
                    {t("day.multiTapCount", { count })}
                  </span>
                  <button
                    type="button"
                    onClick={() => onIncrement(task.id)}
                    className="w-7 h-7 rounded-full bg-green-600 hover:bg-green-500 text-white flex items-center justify-center shrink-0"
                    aria-label={t("day.todayDoneIncrement")}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
