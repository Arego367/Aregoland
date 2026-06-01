/**
 * TaskManagerSheet (1148c) — Bottom-Sheet-Manager für alle Aufgaben.
 *
 * Aufruf über das Plus-Dropdown im Alltag-Header (5.28) → „Aufgaben".
 * Foundation: EntityManagerSheet/EntityManagerRow (5.43).
 *
 * Liste: offene Aufgaben (nach dueDate aufsteigend, ohne Datum unten) oben,
 * darunter ein dezenter „X erledigt"-Trenner (ausklappbar) mit den erledigten
 * Tasks chronologisch absteigend. Jede Zeile lässt sich aufklappen und zeigt
 * den vollen TaskEditorModal-Body inline + bei nicht-erledigten Tasks eine
 * Snooze-Reihe (Tomorrow / Weekend / Next Week) + bei eingeladenen Tasks eine
 * kompakte Mitglieder-Status-Reihe.
 *
 * Recurrence-Master werden als ein Eintrag gezeigt — Edit wirkt auf den Master.
 * Vorkommen-spezifische Aktionen (heute abhaken / verschieben) bleiben in der
 * DayView (5.40).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlarmClock, RotateCcw } from "lucide-react";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import TaskEditorModal, {
  type TaskEditorPatch,
  type ContactPickerEntry,
} from "./TaskEditorModal";
import type {
  Task,
  TaskList,
  TaskInvitedMember,
  TaskStatus,
} from "@/app/types";
import {
  addTask,
  updateTask,
  removeTask,
  snoozeTask,
  loadTasks,
  loadTaskLists,
  setLocalMemberStatus,
  isInvitedTask,
} from "@/app/lib/tasks";
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
} from "@/app/lib/p2p-manager";

// ── Helpers ─────────────────────────────────────────────────────────────────

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function shiftDay(iso: string, offset: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + offset);
  return toIsoDate(d);
}

function daysUntilWeekend(iso: string): number {
  const d = parseIsoDate(iso);
  const dow = d.getDay();
  if (dow === 6) return 1;
  if (dow === 0) return 6;
  return 6 - dow;
}

/** Hex-Farbe für Color-ID (Tailwind-Name) oder direkt für `#hex`. */
function hexFromColor(c: string | undefined): string | undefined {
  if (!c) return undefined;
  if (c.startsWith("#")) return c;
  const map: Record<string, string> = {
    blue: "#2563eb",
    purple: "#9333ea",
    pink: "#db2777",
    green: "#16a34a",
    orange: "#ea580c",
    teal: "#0d9488",
  };
  return map[c] ?? "#2563eb";
}

// ── Member-Strip ────────────────────────────────────────────────────────────

function MemberStrip({
  members,
  myAregolandId,
}: {
  members: TaskInvitedMember[];
  myAregolandId: string;
}) {
  const { t } = useTranslation();
  if (members.length === 0) return null;
  const statusLabel = (status: TaskStatus): string =>
    status === "done"
      ? t("day.memberStatusDone")
      : status === "snoozed"
        ? t("day.memberStatusSnoozed")
        : t("day.memberStatusOpen");
  const doneCount = members.filter((m) => m.status === "done").length;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex items-center -space-x-1.5">
        {members.slice(0, 6).map((m) => {
          const initial = (m.name || m.aregolandId).slice(0, 1).toUpperCase();
          const isMe = m.aregolandId === myAregolandId;
          const dotColor =
            m.status === "done"
              ? "bg-green-500"
              : m.status === "snoozed"
                ? "bg-amber-500"
                : "bg-gray-500";
          return (
            <div
              key={m.aregolandId}
              title={`${m.name}: ${statusLabel(m.status)}`}
              className={`relative w-6 h-6 rounded-full text-[10px] font-bold flex items-center justify-center border-2 ${
                isMe
                  ? "bg-blue-700 border-blue-300 text-white"
                  : "bg-gray-700 border-gray-900 text-gray-200"
              }`}
            >
              {initial}
              <span
                className={`absolute -end-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border border-gray-900 ${dotColor}`}
              />
            </div>
          );
        })}
        {members.length > 6 && (
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-gray-700 border-2 border-gray-900 text-[10px] font-bold text-gray-200">
            +{members.length - 6}
          </span>
        )}
      </div>
      <span className="text-xs text-gray-400">
        {t("day.memberProgress", { done: doneCount, total: members.length })}
      </span>
    </div>
  );
}

// ── Preview ─────────────────────────────────────────────────────────────────

function TaskPreview({
  task,
  list,
  dimmed,
  myAregolandId,
}: {
  task: Task;
  list: TaskList | undefined;
  dimmed: boolean;
  myAregolandId: string;
}) {
  const { t, i18n } = useTranslation();
  const dotHex = hexFromColor(task.color);
  const dueLabel = task.dueDate
    ? parseIsoDate(task.dueDate).toLocaleDateString(i18n.language || "de", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : t("calendar.manager.noDueDate");
  const secondaryParts: string[] = [dueLabel];
  if (list) secondaryParts.push(list.title);
  const snoozedUntil =
    !task.recurrence && task.status === "snoozed" && task.snoozedUntil
      ? task.snoozedUntil.slice(0, 10)
      : null;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ backgroundColor: dotHex ?? "#475569" }}
        aria-hidden
      />
      <div className={`min-w-0 flex-1 ${dimmed ? "opacity-50" : ""}`}>
        <div className={`text-sm font-bold truncate ${dimmed ? "line-through" : ""}`}>
          {task.title}
        </div>
        <div className="text-xs text-gray-400 truncate flex items-center gap-1.5">
          <span className="truncate">{secondaryParts.join(" · ")}</span>
          {task.recurrence && (
            <span title={t("day.taskRecurring")} aria-label={t("day.taskRecurring")}>
              ↻
            </span>
          )}
          {task.reminder && (
            <span title={t("day.taskHasReminder")} aria-label={t("day.taskHasReminder")}>
              <AlarmClock size={11} aria-hidden="true" />
            </span>
          )}
          {snoozedUntil && (
            <span className="text-amber-300 truncate">⏸ {snoozedUntil}</span>
          )}
        </div>
      </div>
      {isInvitedTask(task) && (task.invitedMembers?.length ?? 0) > 0 && (
        <div className="shrink-0">
          <MemberStrip
            members={task.invitedMembers ?? []}
            myAregolandId={myAregolandId}
          />
        </div>
      )}
    </div>
  );
}

// ── Snooze-Row ──────────────────────────────────────────────────────────────

function SnoozeRow({ onPick }: { onPick: (untilDay: string) => void }) {
  const { t } = useTranslation();
  const today = toIsoDate(new Date());
  const options = [
    { key: "tomorrow", label: t("day.snoozeTomorrow"), offset: 1 },
    {
      key: "weekend",
      label: t("day.snoozeWeekend"),
      offset: daysUntilWeekend(today),
    },
    { key: "nextWeek", label: t("day.snoozeNextWeek"), offset: 7 },
  ];
  return (
    <div className="flex items-center gap-2 flex-wrap pt-1">
      <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
        {t("day.snooze")}
      </span>
      {options.map((opt) => (
        <button
          key={opt.key}
          onClick={() => onPick(shiftDay(today, opt.offset))}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-gray-800 text-gray-300 hover:bg-blue-600 hover:text-white transition-colors"
        >
          <AlarmClock size={12} aria-hidden="true" /> {opt.label}
        </button>
      ))}
    </div>
  );
}

// ── TaskManagerSheet ────────────────────────────────────────────────────────

interface Props {
  /** Default-Fälligkeitsdatum für neue Aufgaben (typisch: ausgewählter Tag im
   *  Alltag-Tab). Wenn = heute, bleibt das Feld leer (Task rollt). */
  defaultDay?: string;
  onClose: () => void;
}

export default function TaskManagerSheet({ defaultDay, onClose }: Props) {
  const { t } = useTranslation();
  const [tasks, setTasks] = useState<Task[]>(() => loadTasks());
  const [taskLists, setTaskLists] = useState<TaskList[]>(() => loadTaskLists());
  const [contactsVersion, setContactsVersion] = useState(0);
  const [showDone, setShowDone] = useState(false);

  const identity = useMemo(() => loadIdentity(), []);
  const myAregolandId = identity?.aregolandId ?? "";
  const myName = identity?.displayName ?? "";

  const contactPicker: ContactPickerEntry[] = useMemo(() => {
    void contactsVersion;
    return loadContacts().map((c) => ({
      aregolandId: c.aregolandId,
      displayName: c.displayName,
    }));
  }, [contactsVersion]);

  useEffect(() => {
    const refresh = () => {
      setTasks(loadTasks());
      setTaskLists(loadTaskLists());
    };
    const refreshContacts = () => setContactsVersion((v) => v + 1);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener("aregoland-contacts-changed", refreshContacts);
    return () => {
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener("aregoland-contacts-changed", refreshContacts);
    };
  }, []);

  const refreshLocal = useCallback(() => {
    setTasks(loadTasks());
    setTaskLists(loadTaskLists());
  }, []);

  // ── Invite-Broadcast (1108d, gleicher Pfad wie DayView) ───────────────────

  const buildInvitedMembers = useCallback(
    (
      memberIds: string[],
      existing?: TaskInvitedMember[],
    ): TaskInvitedMember[] => {
      const stamp = new Date().toISOString();
      const existingMap = new Map<string, TaskInvitedMember>();
      for (const m of existing ?? []) existingMap.set(m.aregolandId, m);
      const out: TaskInvitedMember[] = [];
      const me =
        existingMap.get(myAregolandId) ?? {
          aregolandId: myAregolandId,
          name: myName,
          status: "open" as TaskStatus,
          updatedAt: stamp,
        };
      out.push(me);
      for (const id of memberIds) {
        if (id === myAregolandId) continue;
        const prev = existingMap.get(id);
        const contact = contactPicker.find((c) => c.aregolandId === id);
        out.push(
          prev ?? {
            aregolandId: id,
            name: contact?.displayName ?? id.slice(0, 8),
            status: "open",
            updatedAt: stamp,
          },
        );
      }
      return out;
    },
    [contactPicker, myAregolandId, myName],
  );

  const dispatchTaskInvites = useCallback(
    (task: Task, freshMemberIds: string[]) => {
      if (freshMemberIds.length === 0 || !myAregolandId) return;
      const msg: TaskInviteMessage = {
        _t: "task_invite",
        taskId: task.id,
        senderAregolandId: myAregolandId,
        senderName: myName,
        task,
        members: task.invitedMembers ?? [],
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-task-invite", {
          detail: { msg, recipientAregolandIds: freshMemberIds },
        }),
      );
    },
    [myAregolandId, myName],
  );

  const dispatchTaskStatusUpdate = useCallback(
    (task: Task, status: TaskStatus) => {
      if (!myAregolandId || !task.invitedMembers) return;
      const recipients = new Set<string>();
      for (const m of task.invitedMembers) {
        if (m.aregolandId !== myAregolandId) recipients.add(m.aregolandId);
      }
      if (task.invitedBy && task.invitedBy !== myAregolandId)
        recipients.add(task.invitedBy);
      if (recipients.size === 0) return;
      const msg: TaskStatusUpdateMessage = {
        _t: "task_status_update",
        taskId: task.id,
        aregolandId: myAregolandId,
        name: myName,
        status,
        updatedAt: new Date().toISOString(),
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-task-status-update", {
          detail: { msg, recipientAregolandIds: Array.from(recipients) },
        }),
      );
    },
    [myAregolandId, myName],
  );

  // ── Mutations ─────────────────────────────────────────────────────────────

  const handleCreateTask = (patch: TaskEditorPatch) => {
    const memberIds = patch.invitedMemberIds ?? [];
    const list = patch.listId
      ? taskLists.find((l) => l.id === patch.listId)
      : undefined;
    const inheritedIds =
      list?.invitedMembers
        ?.filter((m) => m.aregolandId !== myAregolandId)
        .map((m) => m.aregolandId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    const invitedMembers =
      allMemberIds.length > 0 ? buildInvitedMembers(allMemberIds) : undefined;

    const created = addTask({
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
      invitedMembers,
      invitedBy: invitedMembers ? myAregolandId : undefined,
      dependsOn: patch.dependsOn === null ? undefined : patch.dependsOn,
      allowMultiTap: patch.recurrence ? patch.allowMultiTap : undefined,
    });
    refreshLocal();
    if (invitedMembers) dispatchTaskInvites(created, allMemberIds);
  };

  const handleUpdateTask = (id: string, patch: TaskEditorPatch) => {
    const existing = tasks.find((t) => t.id === id);
    const memberIds = patch.invitedMemberIds ?? [];
    const list = patch.listId
      ? taskLists.find((l) => l.id === patch.listId)
      : undefined;
    const inheritedIds =
      list?.invitedMembers
        ?.filter((m) => m.aregolandId !== myAregolandId)
        .map((m) => m.aregolandId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    const invitedMembers =
      allMemberIds.length > 0
        ? buildInvitedMembers(allMemberIds, existing?.invitedMembers)
        : undefined;

    const updated = updateTask(id, {
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
      invitedMembers,
      invitedBy: invitedMembers
        ? (existing?.invitedBy ?? myAregolandId)
        : undefined,
      dependsOn: patch.dependsOn === null ? undefined : patch.dependsOn,
      allowMultiTap: patch.recurrence ? patch.allowMultiTap : undefined,
    });
    refreshLocal();
    if (updated && invitedMembers && allMemberIds.length > 0) {
      dispatchTaskInvites(updated, allMemberIds);
    }
  };

  const handleDelete = (id: string) => {
    removeTask(id);
    refreshLocal();
  };

  const handleSnooze = (task: Task, untilDay: string) => {
    if (isInvitedTask(task) && myAregolandId) {
      const updated = setLocalMemberStatus(
        task.id,
        myAregolandId,
        myName,
        "snoozed",
        untilDay,
      );
      if (updated) dispatchTaskStatusUpdate(updated, "snoozed");
    } else {
      snoozeTask(task.id, untilDay);
    }
    refreshLocal();
  };

  const handleReopen = (task: Task) => {
    if (isInvitedTask(task) && myAregolandId) {
      const updated = setLocalMemberStatus(
        task.id,
        myAregolandId,
        myName,
        "open",
      );
      if (updated) dispatchTaskStatusUpdate(updated, "open");
    } else {
      updateTask(task.id, { status: "open", snoozedUntil: undefined });
    }
    refreshLocal();
  };

  // ── Sorting ───────────────────────────────────────────────────────────────

  // Offen: recurrence-master (immer „offen") oder status !== 'done'.
  const sortedOpen = useMemo(() => {
    const open = tasks.filter((t) => t.recurrence || t.status !== "done");
    return [...open].sort((a, b) => {
      const ad = a.dueDate ?? "";
      const bd = b.dueDate ?? "";
      if (ad && !bd) return -1;
      if (!ad && bd) return 1;
      if (ad !== bd) return ad < bd ? -1 : 1;
      return (a.title || "").localeCompare(b.title || "");
    });
  }, [tasks]);

  // Erledigt: non-recurring + status === 'done', chronologisch absteigend.
  const sortedDone = useMemo(() => {
    const done = tasks.filter((t) => !t.recurrence && t.status === "done");
    return [...done].sort((a, b) => {
      const au = a.updatedAt ?? a.createdAt ?? "";
      const bu = b.updatedAt ?? b.createdAt ?? "";
      if (au === bu) return 0;
      return au > bu ? -1 : 1;
    });
  }, [tasks]);

  const isEmpty = sortedOpen.length === 0 && sortedDone.length === 0;

  const today = useMemo(() => toIsoDate(new Date()), []);
  const defaultDueForNew =
    defaultDay && defaultDay !== today ? defaultDay : undefined;

  // ── Render ────────────────────────────────────────────────────────────────

  const renderRow = (task: Task, dimmed: boolean) => {
    const list = task.listId
      ? taskLists.find((l) => l.id === task.listId)
      : undefined;
    const readOnly =
      isInvitedTask(task) &&
      !!task.invitedBy &&
      task.invitedBy !== myAregolandId;
    return (
      <EntityManagerRow
        key={task.id}
        preview={
          <TaskPreview
            task={task}
            list={list}
            dimmed={dimmed}
            myAregolandId={myAregolandId}
          />
        }
        onDelete={() => handleDelete(task.id)}
        expandedContent={(close) => (
          <div className="space-y-3">
            <TaskEditorModal
              inline
              initial={task}
              lists={taskLists}
              myAregolandId={myAregolandId}
              contacts={contactPicker}
              allTasks={tasks}
              onAddSubtask={(title) => {
                addTask({ title, parentTaskId: task.id });
                refreshLocal();
              }}
              readOnly={readOnly}
              onSave={(patch) => handleUpdateTask(task.id, patch)}
              onClose={close}
            />
            {!task.recurrence && task.status === "done" && (
              <button
                onClick={() => handleReopen(task)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-gray-800 text-gray-300 hover:bg-blue-600 hover:text-white transition-colors"
              >
                <RotateCcw size={12} aria-hidden="true" /> {t("calendar.manager.reopen")}
              </button>
            )}
            {!task.recurrence && task.status !== "done" && (
              <SnoozeRow onPick={(until) => handleSnooze(task, until)} />
            )}
          </div>
        )}
      />
    );
  };

  return (
    <EntityManagerSheet
      title={t("calendar.manager.tasksTitle")}
      addLabel={t("calendar.manager.tasksAdd")}
      renderAddForm={(close) => (
        <TaskEditorModal
          inline
          initial={null}
          defaultDueDate={defaultDueForNew}
          lists={taskLists}
          myAregolandId={myAregolandId}
          contacts={contactPicker}
          allTasks={tasks}
          onSave={(patch) => {
            handleCreateTask(patch);
            close();
          }}
          onClose={close}
        />
      )}
      onClose={onClose}
    >
      {isEmpty ? (
        <p className="text-sm text-gray-500 py-6 text-center">
          {t("calendar.manager.tasksEmpty")}
        </p>
      ) : (
        <>
          {sortedOpen.map((task) => renderRow(task, false))}
          {sortedDone.length > 0 && (
            <>
              <button
                onClick={() => setShowDone((v) => !v)}
                className="w-full flex items-center justify-center gap-1.5 py-2 mt-2 text-xs font-semibold text-gray-500 hover:text-gray-200 transition-colors"
              >
                {showDone ? "▾" : "▸"}{" "}
                {t("calendar.manager.doneSection", { count: sortedDone.length })}
              </button>
              {showDone && sortedDone.map((task) => renderRow(task, true))}
            </>
          )}
        </>
      )}
    </EntityManagerSheet>
  );
}
