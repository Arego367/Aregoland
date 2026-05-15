/**
 * ListManagerSheet (1148d) — Bottom-Sheet-Manager für alle Tages-Listen.
 *
 * Aufruf über das Plus-Dropdown im Alltag-Header (5.28) → „Listen".
 * Foundation: EntityManagerSheet/EntityManagerRow (5.43).
 *
 * Liste: alle TaskLists nach `createdAt` aufsteigend. Pro Liste ein Aufklapp
 * mit editierbarem Titel, Listen-Mitglieder-Picker (5.41), Items-Sektion
 * (offene oben, erledigte durchgestrichen unten, Checkbox + Titel + Trash)
 * und Inline-Add-Reihe „+ Eintrag". Tap auf einen Item-Titel öffnet eine
 * zweite Ebene Aufklapp mit dem vollen `TaskEditorModal` inline.
 *
 * Löschen einer Liste: zweistufig via Foundation-Trash. Items werden zu
 * freistehenden Tasks (siehe `removeTaskList` in `tasks.ts`).
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FC,
} from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Lock,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import TaskEditorModal, {
  type TaskEditorPatch,
  type ContactPickerEntry,
} from "./TaskEditorModal";
import type {
  Task,
  TaskList,
  TaskInvitedMember,
  TaskListInvitedMember,
  TaskStatus,
} from "@/app/types";
import {
  addTask,
  addTaskList,
  isInvitedTask,
  loadTaskLists,
  loadTasks,
  markTaskDone,
  removeTask,
  removeTaskList,
  setListMembers,
  setLocalMemberStatus,
  updateTask,
  updateTaskList,
} from "@/app/lib/tasks";
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import type {
  TaskInviteMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  TaskStatusUpdateMessage,
} from "@/app/lib/p2p-manager";

// ── ListInlineForm (Neu-anlegen / Footer) ──────────────────────────────────

interface ListInlineFormProps {
  myAregolandId?: string;
  contacts: ContactPickerEntry[];
  onSave: (patch: { title: string; invitedMemberIds?: string[] }) => void;
  onCancel: () => void;
}

const ListInlineForm: FC<ListInlineFormProps> = ({
  myAregolandId,
  contacts,
  onSave,
  onCancel,
}) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [showPicker, setShowPicker] = useState(false);

  const toggleMember = (id: string) =>
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id],
    );

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave({
      title: trimmed,
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
    });
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !showPicker) submit();
    if (e.key === "Escape") onCancel();
  };

  return (
    <div
      onKeyDown={handleKey}
      className="rounded-xl border border-gray-700 bg-gray-800/50 p-3 space-y-3"
    >
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t("day.listPlaceholder")}
        autoFocus
        className="w-full px-3 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {contacts.length > 0 && myAregolandId && (
        <div>
          {memberIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {memberIds.map((id) => {
                const c = contacts.find((ct) => ct.aregolandId === id);
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-orange-600/20 text-orange-300 text-xs font-medium"
                  >
                    {c?.displayName ?? id.slice(0, 8)}
                    <button
                      type="button"
                      onClick={() => toggleMember(id)}
                      className="hover:text-white"
                      aria-label={t("common.close")}
                    >
                      <X size={12} />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowPicker((v) => !v)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold bg-gray-800 text-gray-400 hover:text-white transition-colors"
          >
            <UserPlus size={14} /> {t("day.editorAddMembers")}
          </button>
          <AnimatePresence>
            {showPicker && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden mt-2"
              >
                <div className="max-h-40 overflow-y-auto space-y-1 bg-gray-800/50 rounded-xl p-2">
                  {contacts.map((c) => {
                    const selected = memberIds.includes(c.aregolandId);
                    return (
                      <button
                        key={c.aregolandId}
                        type="button"
                        onClick={() => toggleMember(c.aregolandId)}
                        className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                          selected
                            ? "bg-orange-600/15 text-orange-300"
                            : "text-gray-300 hover:bg-gray-700"
                        }`}
                      >
                        <span className="truncate">{c.displayName}</span>
                        {selected && (
                          <Check size={14} className="text-orange-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          onClick={onCancel}
          className="px-3 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm font-semibold"
        >
          {t("day.editorCancel")}
        </button>
        <button
          onClick={submit}
          disabled={!title.trim()}
          className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-sm font-semibold"
        >
          {t("day.editorSave")}
        </button>
      </div>
    </div>
  );
};

// ── ListExpanded (Aufklapp einer bestehenden Liste) ────────────────────────

interface ListExpandedProps {
  list: TaskList;
  myAregolandId: string;
  myName: string;
  contacts: ContactPickerEntry[];
  taskLists: TaskList[];
  allTasks: Task[];
  onRename: (id: string, title: string) => void;
  onSetMembers: (id: string, memberIds: string[]) => void;
  onAddItem: (listId: string, title: string) => void;
  onToggleItem: (taskId: string) => void;
  onDeleteItem: (taskId: string) => void;
  onUpdateItem: (taskId: string, patch: TaskEditorPatch) => void;
}

const ListExpanded: FC<ListExpandedProps> = ({
  list,
  myAregolandId,
  myName,
  contacts,
  taskLists,
  allTasks,
  onRename,
  onSetMembers,
  onAddItem,
  onToggleItem,
  onDeleteItem,
  onUpdateItem,
}) => {
  const { t } = useTranslation();
  const readOnly = !!list.invitedBy && list.invitedBy !== myAregolandId;
  const [title, setTitle] = useState(list.title);
  useEffect(() => setTitle(list.title), [list.title]);

  const initialMemberIds = (list.invitedMembers ?? [])
    .filter((m) => m.aregolandId !== myAregolandId)
    .map((m) => m.aregolandId);
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  useEffect(() => {
    setMemberIds(
      (list.invitedMembers ?? [])
        .filter((m) => m.aregolandId !== myAregolandId)
        .map((m) => m.aregolandId),
    );
  }, [list.invitedMembers, myAregolandId]);
  const memberMap = useMemo(() => {
    const map = new Map<string, TaskListInvitedMember>();
    for (const m of list.invitedMembers ?? []) map.set(m.aregolandId, m);
    return map;
  }, [list.invitedMembers]);

  const [showPicker, setShowPicker] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [openItemId, setOpenItemId] = useState<string | null>(null);

  const toggleMember = (id: string) =>
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id],
    );

  const titleDirty = title.trim() !== list.title && title.trim().length > 0;
  const initialIdSet = new Set(initialMemberIds);
  const currentIdSet = new Set(memberIds);
  const membersDirty =
    initialIdSet.size !== currentIdSet.size ||
    [...initialIdSet].some((id) => !currentIdSet.has(id));

  const handleSaveMeta = () => {
    if (titleDirty) onRename(list.id, title.trim());
    if (membersDirty) onSetMembers(list.id, memberIds);
  };

  const handleAddItem = () => {
    const trimmed = newItem.trim();
    if (!trimmed) return;
    onAddItem(list.id, trimmed);
    setNewItem("");
  };

  const items = list.items ?? [];
  const openItems = items.filter((it) => {
    const myStatus =
      isInvitedTask(it) && myAregolandId
        ? it.invitedMembers?.find((m) => m.aregolandId === myAregolandId)?.status
        : it.status;
    return myStatus !== "done";
  });
  const doneItems = items.filter((it) => {
    const myStatus =
      isInvitedTask(it) && myAregolandId
        ? it.invitedMembers?.find((m) => m.aregolandId === myAregolandId)?.status
        : it.status;
    return myStatus === "done";
  });

  const sortedOpen = [...openItems].sort((a, b) =>
    (a.title || "").localeCompare(b.title || ""),
  );
  const sortedDone = [...doneItems].sort((a, b) => {
    const au = a.updatedAt ?? a.createdAt ?? "";
    const bu = b.updatedAt ?? b.createdAt ?? "";
    if (au === bu) return 0;
    return au > bu ? -1 : 1;
  });

  const renderItem = (item: Task, done: boolean) => {
    const isOpen = openItemId === item.id;
    const itemReadOnly =
      isInvitedTask(item) &&
      !!item.invitedBy &&
      item.invitedBy !== myAregolandId;
    return (
      <div
        key={item.id}
        className="rounded-lg bg-gray-800/40 border border-gray-700/50 overflow-hidden"
      >
        <div className="flex items-center gap-2 p-2">
          <button
            type="button"
            onClick={() => onToggleItem(item.id)}
            aria-label={done ? t("day.taskUncheck") : t("day.taskCheck")}
            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
              done
                ? "bg-blue-600 border-blue-500"
                : "bg-gray-900 border-gray-600 hover:border-blue-400"
            }`}
          >
            {done && <Check size={12} className="text-white" />}
          </button>
          <button
            type="button"
            onClick={() => setOpenItemId(isOpen ? null : item.id)}
            className={`flex-1 text-left text-sm truncate ${
              done ? "line-through text-gray-500" : "text-gray-200"
            }`}
          >
            {item.title}
          </button>
          <button
            type="button"
            onClick={() => onDeleteItem(item.id)}
            className="p-1 rounded text-gray-500 hover:text-red-400 shrink-0"
            aria-label={t("common.delete")}
            title={t("common.delete")}
          >
            <Trash2 size={14} />
          </button>
        </div>
        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden border-t border-gray-700/50"
            >
              <div className="p-3 bg-gray-900/40">
                <TaskEditorModal
                  inline
                  initial={item}
                  lists={taskLists}
                  myAregolandId={myAregolandId}
                  contacts={contacts}
                  allTasks={allTasks}
                  readOnly={itemReadOnly}
                  onSave={(patch) => {
                    onUpdateItem(item.id, patch);
                    setOpenItemId(null);
                  }}
                  onClose={() => setOpenItemId(null)}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {!readOnly ? (
        <label className="block">
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("day.listPlaceholder")}
            className="w-full px-3 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
      ) : (
        <div>
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorTitle")}
          </span>
          <div className="px-3 py-2 rounded-lg bg-gray-800/60 border border-gray-700 text-gray-400 text-sm flex items-center gap-2">
            <Lock size={12} />
            {list.title}
          </div>
        </div>
      )}

      {contacts.length > 0 && (
        <div>
          <span className="text-xs text-gray-500 font-bold mb-1 block">
            {t("day.editorListMembers")}
          </span>
          {!readOnly && (
            <p className="text-xs text-gray-500 mb-2">
              {t("day.editorListMembersHint")}
            </p>
          )}
          {memberIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {memberIds.map((id) => {
                const c = contacts.find((ct) => ct.aregolandId === id);
                const name =
                  memberMap.get(id)?.name ?? c?.displayName ?? id.slice(0, 8);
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
              onClick={() => setShowPicker((v) => !v)}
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
            {showPicker && !readOnly && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden mt-2"
              >
                <div className="max-h-40 overflow-y-auto space-y-1 bg-gray-800/50 rounded-xl p-2">
                  {contacts.map((c) => {
                    const selected = memberIds.includes(c.aregolandId);
                    return (
                      <button
                        key={c.aregolandId}
                        type="button"
                        onClick={() => toggleMember(c.aregolandId)}
                        className={`w-full flex items-center justify-between p-2 rounded-lg text-sm transition-all ${
                          selected
                            ? "bg-orange-600/15 text-orange-300"
                            : "text-gray-300 hover:bg-gray-700"
                        }`}
                      >
                        <span className="truncate">{c.displayName}</span>
                        {selected && (
                          <Check
                            size={14}
                            className="text-orange-400 shrink-0"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {!readOnly && (titleDirty || membersDirty) && (
        <div className="flex justify-end">
          <button
            onClick={handleSaveMeta}
            className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
          >
            {t("day.editorSave")}
          </button>
        </div>
      )}

      <div>
        <span className="text-xs text-gray-500 font-bold mb-2 block">
          {t("calendar.manager.listItemsTitle")}
        </span>
        {items.length === 0 ? (
          <p className="text-xs text-gray-500 py-2">
            {t("calendar.manager.listItemsEmpty")}
          </p>
        ) : (
          <div className="space-y-1.5">
            {sortedOpen.map((it) => renderItem(it, false))}
            {sortedDone.map((it) => renderItem(it, true))}
          </div>
        )}
        <div className="flex items-center gap-2 mt-2">
          <input
            type="text"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddItem();
              }
            }}
            placeholder={t("day.itemPlaceholder")}
            className="flex-1 px-3 py-2 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            onClick={handleAddItem}
            disabled={!newItem.trim()}
            className="px-3 py-2 rounded-lg bg-gray-800 hover:bg-blue-600 disabled:bg-gray-800 disabled:text-gray-600 text-gray-300 hover:text-white text-sm font-bold transition-colors"
          >
            + {t("day.addItem")}
          </button>
        </div>
      </div>
    </div>
  );
};

// ── ListManagerSheet ────────────────────────────────────────────────────────

interface Props {
  onClose: () => void;
}

export default function ListManagerSheet({ onClose }: Props) {
  const { t } = useTranslation();
  const [tasks, setTasks] = useState<Task[]>(() => loadTasks());
  const [taskLists, setTaskLists] = useState<TaskList[]>(() => loadTaskLists());
  const [contactsVersion, setContactsVersion] = useState(0);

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
      window.removeEventListener(
        "aregoland-contacts-changed",
        refreshContacts,
      );
    };
  }, []);

  const refreshLocal = useCallback(() => {
    setTasks(loadTasks());
    setTaskLists(loadTaskLists());
  }, []);

  // ── Invite-Helpers ────────────────────────────────────────────────────────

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

  const dispatchListInvite = useCallback(
    (list: TaskList, members: TaskListInvitedMember[]) => {
      if (!myAregolandId) return;
      const recipients = members
        .map((m) => m.aregolandId)
        .filter((id) => id !== myAregolandId);
      if (recipients.length === 0) return;
      const msg: TaskListInviteMessage = {
        _t: "task_list_invite",
        listId: list.id,
        senderAregolandId: myAregolandId,
        senderName: myName,
        list: { ...list, invitedMembers: members, invitedBy: myAregolandId },
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-task-list-invite", {
          detail: { msg, recipientAregolandIds: recipients },
        }),
      );
    },
    [myAregolandId, myName],
  );

  const dispatchListItemStatus = useCallback(
    (list: TaskList, taskId: string, status: TaskStatus) => {
      if (!myAregolandId || !list.invitedMembers) return;
      const recipients = list.invitedMembers
        .map((m) => m.aregolandId)
        .filter((id) => id !== myAregolandId);
      if (list.invitedBy && list.invitedBy !== myAregolandId)
        recipients.push(list.invitedBy);
      if (recipients.length === 0) return;
      const msg: TaskListItemStatusMessage = {
        _t: "task_list_item_status",
        listId: list.id,
        taskId,
        aregolandId: myAregolandId,
        name: myName,
        status,
        updatedAt: new Date().toISOString(),
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-task-list-item-status", {
          detail: {
            msg,
            recipientAregolandIds: Array.from(new Set(recipients)),
          },
        }),
      );
    },
    [myAregolandId, myName],
  );

  // ── List CRUD ─────────────────────────────────────────────────────────────

  const buildListMembers = useCallback(
    (memberIds: string[]): TaskListInvitedMember[] => {
      const members: TaskListInvitedMember[] = [];
      if (myAregolandId) {
        members.push({
          aregolandId: myAregolandId,
          name: myName,
          role: "editor",
        });
      }
      for (const id of memberIds) {
        if (id === myAregolandId) continue;
        const c = contactPicker.find((cp) => cp.aregolandId === id);
        members.push({
          aregolandId: id,
          name: c?.displayName ?? id.slice(0, 8),
          role: "editor",
        });
      }
      return members;
    },
    [contactPicker, myAregolandId, myName],
  );

  const handleCreateList = (patch: {
    title: string;
    invitedMemberIds?: string[];
  }) => {
    const list = addTaskList({ title: patch.title });
    const memberIds = patch.invitedMemberIds ?? [];
    if (memberIds.length > 0 && myAregolandId) {
      const members = buildListMembers(memberIds);
      const updated = setListMembers(list.id, members);
      dispatchListInvite(updated ?? { ...list, items: [] }, members);
    }
    refreshLocal();
  };

  const handleRenameList = (id: string, title: string) => {
    updateTaskList(id, { title });
    refreshLocal();
  };

  const handleSetMembers = (id: string, memberIds: string[]) => {
    if (!myAregolandId) return;
    if (memberIds.length > 0) {
      const members = buildListMembers(memberIds);
      const updated = setListMembers(id, members);
      if (updated) dispatchListInvite(updated, members);
    } else {
      setListMembers(id, []);
    }
    refreshLocal();
  };

  const handleDeleteList = (id: string) => {
    removeTaskList(id);
    refreshLocal();
  };

  // ── Item CRUD ─────────────────────────────────────────────────────────────

  const handleAddItem = (listId: string, title: string) => {
    const list = taskLists.find((l) => l.id === listId);
    const inheritedIds =
      list?.invitedMembers
        ?.filter((m) => m.aregolandId !== myAregolandId)
        .map((m) => m.aregolandId) ?? [];
    const invitedMembers =
      inheritedIds.length > 0 ? buildInvitedMembers(inheritedIds) : undefined;
    const created = addTask({
      title,
      listId,
      invitedMembers,
      invitedBy: invitedMembers ? myAregolandId : undefined,
    });
    refreshLocal();
    if (invitedMembers) dispatchTaskInvites(created, inheritedIds);
  };

  const handleToggleItem = (taskId: string) => {
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;
    if (isInvitedTask(target) && myAregolandId) {
      const myStatus =
        target.invitedMembers?.find((m) => m.aregolandId === myAregolandId)
          ?.status ?? "open";
      const next: TaskStatus = myStatus === "done" ? "open" : "done";
      const updated = setLocalMemberStatus(
        taskId,
        myAregolandId,
        myName,
        next,
      );
      if (updated) {
        dispatchTaskStatusUpdate(updated, next);
        if (target.listId) {
          const list = taskLists.find((l) => l.id === target.listId);
          if (list && (list.invitedMembers?.length ?? 0) > 0) {
            dispatchListItemStatus(list, taskId, next);
          }
        }
      }
    } else if (target.status === "done") {
      updateTask(taskId, { status: "open" });
    } else {
      markTaskDone(taskId);
    }
    refreshLocal();
  };

  const handleDeleteItem = (taskId: string) => {
    removeTask(taskId);
    refreshLocal();
  };

  const handleUpdateItem = (id: string, patch: TaskEditorPatch) => {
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

  // ── Sorting ───────────────────────────────────────────────────────────────

  const sortedLists = useMemo(() => {
    return [...taskLists].sort((a, b) => {
      const ac = a.createdAt ?? "";
      const bc = b.createdAt ?? "";
      if (ac === bc) return (a.title || "").localeCompare(b.title || "");
      return ac < bc ? -1 : 1;
    });
  }, [taskLists]);

  const renderListPreview = (list: TaskList) => {
    const total = list.items?.length ?? 0;
    const open = (list.items ?? []).filter((it) => {
      const myStatus =
        isInvitedTask(it) && myAregolandId
          ? it.invitedMembers?.find((m) => m.aregolandId === myAregolandId)
              ?.status
          : it.status;
      return myStatus !== "done";
    }).length;
    return (
      <div className="min-w-0">
        <div className="text-sm font-bold truncate">{list.title}</div>
        <div className="text-xs text-gray-400">
          {t("day.listItemCount", { open, total })}
        </div>
      </div>
    );
  };

  return (
    <EntityManagerSheet
      title={t("calendar.manager.listsTitle")}
      addLabel={t("calendar.manager.listsAdd")}
      renderAddForm={(close) => (
        <ListInlineForm
          myAregolandId={myAregolandId}
          contacts={contactPicker}
          onSave={(patch) => {
            handleCreateList(patch);
            close();
          }}
          onCancel={close}
        />
      )}
      onClose={onClose}
    >
      {sortedLists.length === 0 ? (
        <p className="text-sm text-gray-500 py-6 text-center">
          {t("calendar.manager.listsEmpty")}
        </p>
      ) : (
        sortedLists.map((list) => (
          <EntityManagerRow
            key={list.id}
            preview={renderListPreview(list)}
            onDelete={() => handleDeleteList(list.id)}
            expandedContent={
              <ListExpanded
                list={list}
                myAregolandId={myAregolandId}
                myName={myName}
                contacts={contactPicker}
                taskLists={taskLists}
                allTasks={tasks}
                onRename={handleRenameList}
                onSetMembers={handleSetMembers}
                onAddItem={handleAddItem}
                onToggleItem={handleToggleItem}
                onDeleteItem={handleDeleteItem}
                onUpdateItem={handleUpdateItem}
              />
            }
          />
        ))
      )}
    </EntityManagerSheet>
  );
}
