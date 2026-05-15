/**
 * DayView — Inhalts-Komponente für die Tage-Ansicht im Alltag-Modul.
 *
 * Drei Sektionen pro ausgewähltem Tag:
 *   1. Termine + Geburtstage  — Events aus aregoland_calendar_events
 *      (mit Recurrence-Expansion) + Birthdays aus aregoland_calendar_birthdays.
 *   2. Offene Aufgaben         — getOpenTasksForToday() aus tasks.ts (Sub a),
 *      mit Checkbox zum Abhaken, Long-Press zum Snoozen. Tap öffnet den
 *      TaskEditorModal (1108b); Erstellen läuft seit 1113 ausschließlich
 *      über das Plus-Dropdown im CalendarScreen-Header (`pendingCreate`-Prop).
 *   3. Tages-Listen            — TaskLists aus tasks.ts; Klick auf Listen-
 *      Header öffnet den TaskListEditorModal, Tap auf Listen-Item öffnet den
 *      TaskEditorModal. Bearbeiten + Löschen laufen ausschließlich über
 *      den Editor — Aktions-Icons in den Zeilen sind mit 1113 entfallen.
 *
 * Wird von CalendarScreen im Tage-Tab eingebettet — kein eigener AppHeader,
 * Termin-Klick öffnet den vollen Termin-Detail-Modal des CalendarScreen.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import {
  Plus,
  Check,
  Clock,
  Cake,
  CalendarDays,
  CheckSquare,
  ListChecks,
  X,
  AlarmClock,
} from "lucide-react";
import type {
  CalendarEvent,
  CalendarBirthday,
  Task,
  TaskList,
  TaskInvitedMember,
  TaskListInvitedMember,
  TaskStatus,
} from "@/app/types";
import { expandRecurrence } from "@/app/lib/rrule";
import {
  loadTasks,
  addTask,
  updateTask,
  removeTask,
  markTaskDone,
  snoozeTask,
  loadTaskLists,
  addTaskList,
  updateTaskList,
  removeTaskList,
  getOpenTasksForToday,
  expandTaskOccurrences,
  parseTaskOccurrenceId,
  isInvitedTask,
  setLocalMemberStatus,
  setListMembers,
} from "@/app/lib/tasks";
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
} from "@/app/lib/p2p-manager";
import TaskEditorModal, {
  type TaskEditorPatch,
  type ContactPickerEntry,
} from "./TaskEditorModal";
import TaskListEditorModal, {
  type TaskListEditorPatch,
} from "./TaskListEditorModal";

const EVENTS_KEY = "aregoland_calendar_events";
const BIRTHDAYS_KEY = "aregoland_calendar_birthdays";

function readEvents(): CalendarEvent[] {
  try {
    const raw = localStorage.getItem(EVENTS_KEY);
    return raw ? (JSON.parse(raw) as CalendarEvent[]) : [];
  } catch {
    return [];
  }
}

function readBirthdays(): CalendarBirthday[] {
  try {
    const raw = localStorage.getItem(BIRTHDAYS_KEY);
    return raw ? (JSON.parse(raw) as CalendarBirthday[]) : [];
  } catch {
    return [];
  }
}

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

interface DayEventInstance {
  id: string;
  source: CalendarEvent;
  occurrenceDate: string;
  startTime: string;
  duration: CalendarEvent["duration"];
}

function getEventsForDay(events: CalendarEvent[], day: string): DayEventInstance[] {
  const out: DayEventInstance[] = [];
  for (const ev of events) {
    if (ev.rrule) {
      const dates = expandRecurrence(ev.date, ev.rrule, day, day, ev.exdates);
      for (const d of dates) {
        out.push({
          id: `${ev.id}@${d}`,
          source: ev,
          occurrenceDate: d,
          startTime: ev.startTime,
          duration: ev.duration,
        });
      }
    } else if (ev.date === day) {
      out.push({
        id: ev.id,
        source: ev,
        occurrenceDate: ev.date,
        startTime: ev.startTime,
        duration: ev.duration,
      });
    }
  }
  out.sort((a, b) => {
    if (a.duration === "allday" && b.duration !== "allday") return -1;
    if (b.duration === "allday" && a.duration !== "allday") return 1;
    return a.startTime.localeCompare(b.startTime);
  });
  return out;
}

function getBirthdaysForDay(birthdays: CalendarBirthday[], day: string): CalendarBirthday[] {
  const mmdd = day.slice(5);
  return birthdays.filter((b) => b.date === mmdd);
}

interface DayViewProps {
  /** Wird aufgerufen, wenn der Nutzer auf eine Termin-Karte tippt — soll
   *  den Termin-Detail-Modal des CalendarScreen öffnen. Empfangen wird
   *  ein synthetisierter Display-Event mit `date = occurrenceDate`. */
  onOpenEvent: (displayEv: CalendarEvent) => void;
  /** Tag im ISO-Format (YYYY-MM-DD). Wird vom CalendarScreen gehalten,
   *  damit der Datums-Switcher in der Tab-Bar daneben leben kann (1112). */
  day: string;
  /** Erstell-Trigger aus dem Plus-Dropdown im CalendarScreen-Header (1113).
   *  Bei `'task'`/`'list'` öffnet DayView den passenden Editor und ruft
   *  anschließend `onClearPendingCreate`. */
  pendingCreate?: 'task' | 'list' | null;
  onClearPendingCreate?: () => void;
}

interface CreatingTaskCtx {
  defaultDueDate?: string;
  defaultListId?: string;
}

export default function DayView({ onOpenEvent, day, pendingCreate, onClearPendingCreate }: DayViewProps) {
  const { t } = useTranslation();

  const [events, setEvents] = useState<CalendarEvent[]>(readEvents);
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(readBirthdays);
  const [tasks, setTasks] = useState<Task[]>(loadTasks);
  const [taskLists, setTaskLists] = useState<TaskList[]>(loadTaskLists);
  const [contactsVersion, setContactsVersion] = useState(0);

  // Identitäts-Daten (für Mitglieder-Synchronisation, 1108d).
  const identity = useMemo(() => loadIdentity(), []);
  const myAregolandId = identity?.aregolandId ?? "";
  const myName = identity?.displayName ?? "";

  // Kontakt-Picker für Mitglieder-Auswahl (1108d).
  const contactPicker: ContactPickerEntry[] = useMemo(() => {
    void contactsVersion;
    return loadContacts().map((c) => ({
      aregolandId: c.aregolandId,
      displayName: c.displayName,
    }));
  }, [contactsVersion]);

  // Editor-State (1108b)
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [creatingTask, setCreatingTask] = useState<CreatingTaskCtx | null>(null);
  const [editingList, setEditingList] = useState<TaskList | null>(null);
  const [creatingList, setCreatingList] = useState(false);

  useEffect(() => {
    const refresh = () => {
      setEvents(readEvents());
      setBirthdays(readBirthdays());
      setTasks(loadTasks());
      setTaskLists(loadTaskLists());
    };
    const refreshContacts = () => setContactsVersion((v) => v + 1);
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener("aregoland-calendar-changed", refresh);
    window.addEventListener("aregoland-contacts-changed", refreshContacts);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener("aregoland-calendar-changed", refresh);
      window.removeEventListener("aregoland-contacts-changed", refreshContacts);
    };
  }, []);

  /** Hilfs-Helfer: Mitglieder-Liste aus IDs + eigenem Eintrag bauen (1108d). */
  const buildInvitedMembers = useCallback(
    (memberIds: string[], existing?: TaskInvitedMember[]): TaskInvitedMember[] => {
      const stamp = new Date().toISOString();
      const existingMap = new Map<string, TaskInvitedMember>();
      for (const m of existing ?? []) existingMap.set(m.aregolandId, m);
      const out: TaskInvitedMember[] = [];
      // Sender immer mit aufnehmen — er soll seinen eigenen Stand pflegen.
      const me = existingMap.get(myAregolandId) ?? {
        aregolandId: myAregolandId,
        name: myName,
        status: 'open' as TaskStatus,
        updatedAt: stamp,
      };
      out.push(me);
      for (const id of memberIds) {
        if (id === myAregolandId) continue;
        const prev = existingMap.get(id);
        const contact = contactPicker.find((c) => c.aregolandId === id);
        out.push(prev ?? {
          aregolandId: id,
          name: contact?.displayName ?? id.slice(0, 8),
          status: 'open',
          updatedAt: stamp,
        });
      }
      return out;
    },
    [contactPicker, myAregolandId, myName],
  );

  /** Sendet `task_invite` an alle frischen Mitglieder (1108d). */
  const dispatchTaskInvites = useCallback(
    (task: Task, freshMemberIds: string[]) => {
      if (freshMemberIds.length === 0 || !myAregolandId) return;
      const msg: TaskInviteMessage = {
        _t: 'task_invite',
        taskId: task.id,
        senderAregolandId: myAregolandId,
        senderName: myName,
        task,
        members: task.invitedMembers ?? [],
      };
      window.dispatchEvent(new CustomEvent('aregoland-send-task-invite', {
        detail: { msg, recipientAregolandIds: freshMemberIds },
      }));
    },
    [myAregolandId, myName],
  );

  /** Broadcastet eigenen Status-Wechsel an alle Eingeladenen + Sender (1108d). */
  const dispatchTaskStatusUpdate = useCallback(
    (task: Task, status: TaskStatus) => {
      if (!myAregolandId || !task.invitedMembers) return;
      const recipients = new Set<string>();
      for (const m of task.invitedMembers) {
        if (m.aregolandId !== myAregolandId) recipients.add(m.aregolandId);
      }
      if (task.invitedBy && task.invitedBy !== myAregolandId) recipients.add(task.invitedBy);
      if (recipients.size === 0) return;
      const msg: TaskStatusUpdateMessage = {
        _t: 'task_status_update',
        taskId: task.id,
        aregolandId: myAregolandId,
        name: myName,
        status,
        updatedAt: new Date().toISOString(),
      };
      window.dispatchEvent(new CustomEvent('aregoland-send-task-status-update', {
        detail: { msg, recipientAregolandIds: Array.from(recipients) },
      }));
    },
    [myAregolandId, myName],
  );

  const dayEvents = useMemo(() => getEventsForDay(events, day), [events, day]);
  const dayBirthdays = useMemo(() => getBirthdaysForDay(birthdays, day), [birthdays, day]);

  const isToday = day === toIsoDate(new Date());

  // Plus-Dropdown-Trigger aus dem CalendarScreen (1113): öffnet den passenden
  // Editor und meldet zurück, damit der Trigger nicht wiederholt feuert.
  useEffect(() => {
    if (!pendingCreate) return;
    if (pendingCreate === 'task') {
      setCreatingTask({ defaultDueDate: isToday ? undefined : day });
    } else if (pendingCreate === 'list') {
      setCreatingList(true);
    }
    onClearPendingCreate?.();
  }, [pendingCreate, isToday, day, onClearPendingCreate]);

  const dayTasks = useMemo(() => {
    if (isToday) return getOpenTasksForToday();
    // Andere Tage: nicht-wiederkehrende Tasks via dueDate, wiederkehrende via Expansion
    // auf den ausgewählten Tag (Sub c, 1108c).
    const flat = tasks.filter((t) => !t.recurrence && t.dueDate === day && t.status !== "done");
    const recurring = expandTaskOccurrences(tasks, day, day).filter((t) => t.status !== "done");
    return [...flat, ...recurring];
  }, [tasks, day, isToday]);

  const refreshTasksAndLists = () => {
    setTasks(loadTasks());
    setTaskLists(loadTaskLists());
  };

  const handleCreateTask = (patch: TaskEditorPatch) => {
    const memberIds = patch.invitedMemberIds ?? [];
    // Listen-Mitglieder auto-erben, falls die Aufgabe einer geteilten Liste zugeordnet wird (1108d).
    const list = patch.listId
      ? taskLists.find((l) => l.id === patch.listId)
      : undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => m.aregolandId !== myAregolandId)
      .map((m) => m.aregolandId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    const invitedMembers = allMemberIds.length > 0
      ? buildInvitedMembers(allMemberIds)
      : undefined;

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
    });
    setCreatingTask(null);
    refreshTasksAndLists();
    if (invitedMembers) dispatchTaskInvites(created, allMemberIds);
  };

  const handleUpdateTask = (id: string, patch: TaskEditorPatch) => {
    // Recurrence-Vorkommen-IDs (`master@date`) bearbeiten den Master.
    const occ = parseTaskOccurrenceId(id);
    const targetId = occ ? occ.masterId : id;
    const existing = tasks.find((t) => t.id === targetId);
    const memberIds = patch.invitedMemberIds ?? [];
    const previousIds = (existing?.invitedMembers ?? [])
      .filter((m) => m.aregolandId !== myAregolandId)
      .map((m) => m.aregolandId);
    const list = patch.listId
      ? taskLists.find((l) => l.id === patch.listId)
      : undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => m.aregolandId !== myAregolandId)
      .map((m) => m.aregolandId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    const invitedMembers = allMemberIds.length > 0
      ? buildInvitedMembers(allMemberIds, existing?.invitedMembers)
      : undefined;

    const updated = updateTask(targetId, {
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
      invitedMembers,
      invitedBy: invitedMembers ? (existing?.invitedBy ?? myAregolandId) : undefined,
    });
    setEditingTask(null);
    refreshTasksAndLists();

    // Inhalts-Edit an alle Eingeladenen broadcasten (1108d). Wir senden bewusst
    // immer an alle aktuellen Mitglieder, damit Bestand und Frische denselben
    // Stand sehen — Empfänger mergen via LWW über `updatedAt`.
    if (updated && invitedMembers && allMemberIds.length > 0) {
      void previousIds; // (Diff-Logik aktuell nicht gebraucht — siehe Kommentar.)
      dispatchTaskInvites(updated, allMemberIds);
    }
  };

  const handleDeleteTaskFromEditor = (id: string) => {
    removeTask(id);
    setEditingTask(null);
    refreshTasksAndLists();
  };

  const handleCreateList = (patch: TaskListEditorPatch) => {
    const memberIds = patch.invitedMemberIds ?? [];
    const list = addTaskList({ title: patch.title });
    if (memberIds.length > 0 && myAregolandId) {
      const stamp = new Date().toISOString();
      const members: TaskListInvitedMember[] = [];
      members.push({ aregolandId: myAregolandId, name: myName, role: 'editor' });
      for (const id of memberIds) {
        if (id === myAregolandId) continue;
        const c = contactPicker.find((cp) => cp.aregolandId === id);
        members.push({ aregolandId: id, name: c?.displayName ?? id.slice(0, 8), role: 'editor' });
      }
      const updatedList = setListMembers(list.id, members);
      void stamp;
      // Listen-Invite an alle frischen Mitglieder broadcasten (1108d).
      const listMsg: TaskListInviteMessage = {
        _t: 'task_list_invite',
        listId: list.id,
        senderAregolandId: myAregolandId,
        senderName: myName,
        list: { ...(updatedList ?? { ...list, items: [] }), invitedMembers: members, invitedBy: myAregolandId },
      };
      const recipientIds = memberIds.filter((id) => id !== myAregolandId);
      window.dispatchEvent(new CustomEvent('aregoland-send-task-list-invite', {
        detail: { msg: listMsg, recipientAregolandIds: recipientIds },
      }));
    }
    setCreatingList(false);
    setTaskLists(loadTaskLists());
  };

  const handleUpdateList = (id: string, patch: TaskListEditorPatch) => {
    updateTaskList(id, { title: patch.title });
    const memberIds = patch.invitedMemberIds ?? [];
    if (memberIds.length > 0 && myAregolandId) {
      const members: TaskListInvitedMember[] = [];
      members.push({ aregolandId: myAregolandId, name: myName, role: 'editor' });
      for (const memberId of memberIds) {
        if (memberId === myAregolandId) continue;
        const c = contactPicker.find((cp) => cp.aregolandId === memberId);
        members.push({ aregolandId: memberId, name: c?.displayName ?? memberId.slice(0, 8), role: 'editor' });
      }
      const updatedList = setListMembers(id, members);
      const listMsg: TaskListInviteMessage = {
        _t: 'task_list_invite',
        listId: id,
        senderAregolandId: myAregolandId,
        senderName: myName,
        list: updatedList ?? {
          id, title: patch.title, items: [], createdAt: new Date().toISOString(),
          invitedMembers: members, invitedBy: myAregolandId,
        },
      };
      const recipientIds = memberIds.filter((rid) => rid !== myAregolandId);
      window.dispatchEvent(new CustomEvent('aregoland-send-task-list-invite', {
        detail: { msg: listMsg, recipientAregolandIds: recipientIds },
      }));
    } else if (myAregolandId) {
      // Keine Mitglieder mehr — Listen-Mitglieder leeren.
      setListMembers(id, []);
    }
    setEditingList(null);
    setTaskLists(loadTaskLists());
  };

  const handleDeleteListFromEditor = (id: string) => {
    removeTaskList(id);
    setEditingList(null);
    refreshTasksAndLists();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6 pb-24">
        <EventsSection
          events={dayEvents}
          birthdays={dayBirthdays}
          onOpenEvent={onOpenEvent}
        />
        <TasksSection
          day={day}
          tasks={dayTasks}
          onOpenEdit={(task) => {
            // Recurrence-Vorkommen → Master nachladen, damit der Editor
            // recurrence/completedDates/snoozedDates korrekt wieder findet.
            const occ = parseTaskOccurrenceId(task.id);
            if (occ) {
              const master = tasks.find((t) => t.id === occ.masterId);
              if (master) { setEditingTask(master); return; }
            }
            setEditingTask(task);
          }}
          onToggle={(taskId) => {
            // Vorkommen-IDs werden über die virtual-task-Liste aufgelöst — der
            // per-Vorkommen-Status lebt im Master-State (completedDates).
            const occ = parseTaskOccurrenceId(taskId);
            const masterId = occ ? occ.masterId : taskId;
            const master = tasks.find((t) => t.id === masterId);
            const virtual = dayTasks.find((t) => t.id === taskId);
            const status = virtual?.status ?? master?.status;
            const nextStatus: TaskStatus = status === 'done' ? 'open' : 'done';

            if (master && isInvitedTask(master) && myAregolandId) {
              // Eingeladene Aufgabe: eigenen Member-Status setzen + broadcasten.
              const updated = setLocalMemberStatus(taskId, myAregolandId, myName, nextStatus);
              if (updated) dispatchTaskStatusUpdate(updated, nextStatus);
            } else if (status === "done") {
              if (occ) updateTask(taskId, { status: "open" });
              else updateTask(taskId, { status: "open", snoozedUntil: undefined });
            } else {
              markTaskDone(taskId);
            }
            setTasks(loadTasks());
          }}
          onSnooze={(taskId, untilDay) => {
            const occ = parseTaskOccurrenceId(taskId);
            const masterId = occ ? occ.masterId : taskId;
            const master = tasks.find((t) => t.id === masterId);
            if (master && isInvitedTask(master) && myAregolandId) {
              const updated = setLocalMemberStatus(taskId, myAregolandId, myName, 'snoozed', untilDay);
              if (updated) dispatchTaskStatusUpdate(updated, 'snoozed');
            } else {
              snoozeTask(taskId, untilDay);
            }
            setTasks(loadTasks());
          }}
          myAregolandId={myAregolandId}
        />
        <ListsSection
          lists={taskLists}
          allTasks={tasks}
          onOpenEditList={(list) => setEditingList(list)}
          onAddItem={(listId, title) => {
            const list = taskLists.find((l) => l.id === listId);
            const inheritedIds = list?.invitedMembers
              ?.filter((m) => m.aregolandId !== myAregolandId)
              .map((m) => m.aregolandId) ?? [];
            const invitedMembers = inheritedIds.length > 0
              ? buildInvitedMembers(inheritedIds)
              : undefined;
            const created = addTask({
              title,
              listId,
              invitedMembers,
              invitedBy: invitedMembers ? myAregolandId : undefined,
            });
            refreshTasksAndLists();
            if (invitedMembers) dispatchTaskInvites(created, inheritedIds);
          }}
          onOpenEditItem={(task) => setEditingTask(task)}
          onToggleItem={(taskId) => {
            const target = tasks.find((t) => t.id === taskId);
            if (!target) return;
            if (isInvitedTask(target) && myAregolandId) {
              const next: TaskStatus = target.status === 'done' ? 'open' : 'done';
              const updated = setLocalMemberStatus(taskId, myAregolandId, myName, next);
              if (updated) {
                // Item gehört einer Liste — broadcasten als Listen-Item-Status,
                // damit auch reine Listen-Mitglieder informiert sind, die das Item
                // selbst nicht eingeladen sind. Zusätzlich klassisches
                // task_status_update für Direkt-Eingeladene.
                dispatchTaskStatusUpdate(updated, next);
                if (target.listId) {
                  const list = taskLists.find((l) => l.id === target.listId);
                  if (list?.invitedMembers && list.invitedMembers.length > 0) {
                    const recipients = list.invitedMembers
                      .map((m) => m.aregolandId)
                      .filter((id) => id !== myAregolandId);
                    if (list.invitedBy && list.invitedBy !== myAregolandId) {
                      recipients.push(list.invitedBy);
                    }
                    if (recipients.length > 0) {
                      const msg: TaskListItemStatusMessage = {
                        _t: 'task_list_item_status',
                        listId: target.listId,
                        taskId,
                        aregolandId: myAregolandId,
                        name: myName,
                        status: next,
                        updatedAt: new Date().toISOString(),
                      };
                      window.dispatchEvent(new CustomEvent('aregoland-send-task-list-item-status', {
                        detail: { msg, recipientAregolandIds: Array.from(new Set(recipients)) },
                      }));
                    }
                  }
                }
              }
            } else if (target.status === "done") {
              updateTask(taskId, { status: "open" });
            } else {
              markTaskDone(taskId);
            }
            refreshTasksAndLists();
          }}
          myAregolandId={myAregolandId}
        />
      </div>

      <AnimatePresence>
        {creatingTask && (
          <TaskEditorModal
            initial={null}
            defaultDueDate={creatingTask.defaultDueDate}
            defaultListId={creatingTask.defaultListId}
            lists={taskLists}
            myAregolandId={myAregolandId}
            contacts={contactPicker}
            onSave={handleCreateTask}
            onClose={() => setCreatingTask(null)}
          />
        )}
        {editingTask && (
          <TaskEditorModal
            initial={editingTask}
            lists={taskLists}
            myAregolandId={myAregolandId}
            contacts={contactPicker}
            readOnly={!!editingTask.invitedBy && editingTask.invitedBy !== myAregolandId}
            onSave={(patch) => handleUpdateTask(editingTask.id, patch)}
            onDelete={() => handleDeleteTaskFromEditor(editingTask.id)}
            onClose={() => setEditingTask(null)}
          />
        )}
        {creatingList && (
          <TaskListEditorModal
            initial={null}
            myAregolandId={myAregolandId}
            contacts={contactPicker}
            onSave={handleCreateList}
            onClose={() => setCreatingList(false)}
          />
        )}
        {editingList && (
          <TaskListEditorModal
            initial={editingList}
            myAregolandId={myAregolandId}
            contacts={contactPicker}
            readOnly={!!editingList.invitedBy && editingList.invitedBy !== myAregolandId}
            onSave={(patch) => handleUpdateList(editingList.id, patch)}
            onDelete={() => handleDeleteListFromEditor(editingList.id)}
            onClose={() => setEditingList(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function EventsSection({
  events,
  birthdays,
  onOpenEvent,
}: {
  events: DayEventInstance[];
  birthdays: CalendarBirthday[];
  onOpenEvent: (displayEv: CalendarEvent) => void;
}) {
  const { t } = useTranslation();
  const empty = events.length === 0 && birthdays.length === 0;

  return (
    <section>
      <SectionHeader
        icon={<CalendarDays size={18} className="text-purple-400" />}
        title={t("day.eventsTitle")}
      />
      <div className="mt-3 space-y-2">
        {birthdays.map((b) => (
          <div
            key={b.id}
            className="flex items-center gap-3 px-4 py-3 bg-pink-600/15 border border-pink-600/30 rounded-2xl"
          >
            <div className="p-2 bg-pink-600/30 rounded-xl text-pink-200">
              <Cake size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-white truncate">{b.name}</div>
              <div className="text-xs text-pink-200/80">
                {b.year ? t("day.birthdayAge", { age: yearsSince(b) }) : t("day.birthdayToday")}
              </div>
            </div>
          </div>
        ))}
        {events.map((inst) => (
          <button
            key={inst.id}
            onClick={() => onOpenEvent({ ...inst.source, date: inst.occurrenceDate })}
            className="w-full flex items-center gap-3 px-4 py-3 bg-gray-800 hover:bg-gray-750 border border-gray-700 rounded-2xl text-left transition-colors"
          >
            <div
              className="w-1 h-10 rounded-full shrink-0"
              style={{ backgroundColor: hexFromColor(inst.source.color) }}
            />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-white truncate">{inst.source.title}</div>
              <div className="text-xs text-gray-400 flex items-center gap-1.5">
                <Clock size={12} />
                {inst.duration === "allday" ? t("day.allDay") : inst.startTime}
              </div>
            </div>
          </button>
        ))}
        {empty && (
          <div className="text-sm text-gray-500 italic px-2 py-3">
            {t("day.eventsEmpty")}
          </div>
        )}
      </div>
    </section>
  );
}

function yearsSince(b: CalendarBirthday): number {
  if (!b.year) return 0;
  return new Date().getFullYear() - b.year;
}

function hexFromColor(c: string): string {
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

function TasksSection({
  day,
  tasks,
  onOpenEdit,
  onToggle,
  onSnooze,
  myAregolandId,
}: {
  day: string;
  tasks: Task[];
  onOpenEdit: (task: Task) => void;
  onToggle: (id: string) => void;
  onSnooze: (id: string, untilDay: string) => void;
  myAregolandId: string;
}) {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeader
        icon={<CheckSquare size={18} className="text-green-400" />}
        title={t("day.tasksTitle")}
      />
      <div className="mt-3 space-y-2">
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            day={day}
            myAregolandId={myAregolandId}
            onOpenEdit={() => onOpenEdit(task)}
            onToggle={() => onToggle(task.id)}
            onSnooze={(until) => onSnooze(task.id, until)}
          />
        ))}
        {tasks.length === 0 && (
          <div className="text-sm text-gray-500 italic px-2 py-3">
            {t("day.tasksEmpty")}
          </div>
        )}
      </div>
    </section>
  );
}

function TaskRow({
  task,
  day,
  myAregolandId,
  onOpenEdit,
  onToggle,
  onSnooze,
}: {
  task: Task;
  day: string;
  myAregolandId: string;
  onOpenEdit: () => void;
  onToggle: () => void;
  onSnooze: (until: string) => void;
}) {
  const { t } = useTranslation();
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const pressTimer = useRef<number | null>(null);

  const startPress = () => {
    pressTimer.current = window.setTimeout(() => {
      setSnoozeOpen(true);
    }, 600);
  };
  const cancelPress = () => {
    if (pressTimer.current) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  // Pro-Person-Status der eingeladenen Aufgabe (1108d) — Status, der angezeigt
  // wird, ist der eigene; die Avatar-Reihe zeigt alle Mitglieder mit ihren
  // Stati. Bei Vorkommen-IDs der Recurrence schauen wir auf den Master-Status.
  const ownMember = task.invitedMembers?.find((m) => m.aregolandId === myAregolandId);
  const isInvited = (task.invitedMembers?.length ?? 0) > 0;
  const ownStatus = ownMember?.status ?? task.status;
  const isDone = (isInvited ? ownStatus : task.status) === "done";
  const isSnoozed = (isInvited ? ownStatus : task.status) === "snoozed";
  const isRecurring = !!parseTaskOccurrenceId(task.id);
  const hasReminder = !!task.reminder;

  return (
    <div className="relative">
      <div
        className={`flex items-center gap-3 px-3 py-2.5 rounded-2xl border transition-colors ${
          isDone
            ? "bg-gray-800/40 border-gray-800"
            : "bg-gray-800 border-gray-700 hover:bg-gray-750"
        }`}
        onMouseDown={startPress}
        onMouseUp={cancelPress}
        onMouseLeave={cancelPress}
        onTouchStart={startPress}
        onTouchEnd={cancelPress}
        onContextMenu={(e) => {
          e.preventDefault();
          setSnoozeOpen(true);
        }}
      >
        {task.color && (
          <div
            className="w-1 h-8 rounded-full shrink-0"
            style={{ backgroundColor: hexFromColor(task.color) }}
            aria-hidden="true"
          />
        )}
        <button
          onClick={onToggle}
          className={`w-5 h-5 rounded-md border-2 shrink-0 flex items-center justify-center transition-colors ${
            isDone
              ? "bg-green-600 border-green-600 text-white"
              : "border-gray-500 hover:border-green-500"
          }`}
          aria-label={isDone ? t("day.taskUncheck") : t("day.taskCheck")}
        >
          {isDone && <Check size={14} />}
        </button>
        <button
          onClick={onOpenEdit}
          aria-label={t("day.taskOpenEditor")}
          className="flex-1 min-w-0 text-left"
        >
          <div
            className={`text-sm truncate flex items-center gap-1.5 ${
              isDone ? "line-through text-gray-500" : "text-white"
            }`}
          >
            <span className="truncate">{task.title}</span>
            {isRecurring && (
              <span className="text-[10px] text-blue-400/80 shrink-0" title={t("day.taskRecurring")}>↻</span>
            )}
            {hasReminder && (
              <AlarmClock size={11} className="text-amber-400/70 shrink-0" aria-label={t("day.taskHasReminder")} />
            )}
            {isInvited && (
              <InlineMemberStatus
                members={task.invitedMembers ?? []}
                myAregolandId={myAregolandId}
              />
            )}
          </div>
          {isSnoozed && task.snoozedUntil && (
            <div className="text-xs text-amber-400/80 flex items-center gap-1 mt-0.5">
              <AlarmClock size={12} />
              {t("day.snoozedUntil", { date: task.snoozedUntil.slice(0, 10) })}
            </div>
          )}
          {isInvited && (
            <MemberRow
              members={task.invitedMembers ?? []}
              myAregolandId={myAregolandId}
              invitedBy={task.invitedBy}
            />
          )}
        </button>
      </div>
      {snoozeOpen && (
        <SnoozeMenu
          baseDay={day}
          onClose={() => setSnoozeOpen(false)}
          onPick={(until) => {
            onSnooze(until);
            setSnoozeOpen(false);
          }}
        />
      )}
    </div>
  );
}

function SnoozeMenu({
  baseDay,
  onClose,
  onPick,
}: {
  baseDay: string;
  onClose: () => void;
  onPick: (until: string) => void;
}) {
  const { t } = useTranslation();
  const options: { key: string; label: string; offset: number }[] = [
    { key: "tomorrow", label: t("day.snoozeTomorrow"), offset: 1 },
    { key: "weekend", label: t("day.snoozeWeekend"), offset: daysUntilWeekend(baseDay) },
    { key: "nextWeek", label: t("day.snoozeNextWeek"), offset: 7 },
  ];
  return (
    <div className="absolute right-2 top-full mt-1 z-30 bg-gray-800 border border-gray-700 rounded-xl shadow-2xl p-1 min-w-[180px]">
      <div className="flex items-center justify-between px-2 py-1.5 border-b border-gray-700 mb-1">
        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
          {t("day.snooze")}
        </span>
        <button
          onClick={onClose}
          className="text-gray-500 hover:text-white"
          aria-label={t("common.close")}
        >
          <X size={14} />
        </button>
      </div>
      {options.map((opt) => (
        <button
          key={opt.key}
          onClick={() => onPick(shiftDay(baseDay, opt.offset))}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-200 hover:bg-blue-600 hover:text-white rounded-lg transition-colors"
        >
          <AlarmClock size={14} /> {opt.label}
        </button>
      ))}
    </div>
  );
}

function daysUntilWeekend(iso: string): number {
  const d = parseIsoDate(iso);
  const dow = d.getDay();
  if (dow === 6) return 1;
  if (dow === 0) return 6;
  return 6 - dow;
}

function ListsSection({
  lists,
  allTasks,
  onOpenEditList,
  onAddItem,
  onOpenEditItem,
  onToggleItem,
  myAregolandId,
}: {
  lists: TaskList[];
  allTasks: Task[];
  onOpenEditList: (list: TaskList) => void;
  onAddItem: (listId: string, title: string) => void;
  onOpenEditItem: (task: Task) => void;
  onToggleItem: (taskId: string) => void;
  myAregolandId: string;
}) {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeader
        icon={<ListChecks size={18} className="text-orange-400" />}
        title={t("day.listsTitle")}
      />
      <div className="mt-3 space-y-3">
        {lists.map((list) => (
          <ListBlock
            key={list.id}
            list={list}
            allTasks={allTasks}
            myAregolandId={myAregolandId}
            onOpenEditList={() => onOpenEditList(list)}
            onAddItem={(title) => onAddItem(list.id, title)}
            onOpenEditItem={onOpenEditItem}
            onToggleItem={onToggleItem}
          />
        ))}
        {lists.length === 0 && (
          <div className="text-sm text-gray-500 italic px-2 py-3">
            {t("day.listsEmpty")}
          </div>
        )}
      </div>
    </section>
  );
}

function ListBlock({
  list,
  allTasks,
  myAregolandId,
  onOpenEditList,
  onAddItem,
  onOpenEditItem,
  onToggleItem,
}: {
  list: TaskList;
  allTasks: Task[];
  myAregolandId: string;
  onOpenEditList: () => void;
  onAddItem: (title: string) => void;
  onOpenEditItem: (task: Task) => void;
  onToggleItem: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [itemDraft, setItemDraft] = useState("");

  const items = useMemo(() => allTasks.filter((tk) => tk.listId === list.id), [allTasks, list.id]);
  const openCount = items.filter((t) => t.status !== "done").length;
  const totalCount = items.length;

  const submitItem = () => {
    const trimmed = itemDraft.trim();
    if (!trimmed) {
      setAdding(false);
      return;
    }
    onAddItem(trimmed);
    setItemDraft("");
    setAdding(false);
  };

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-2xl overflow-hidden">
      <button
        onClick={onOpenEditList}
        aria-label={t("day.listOpenEditor")}
        className="w-full flex items-center gap-2 px-4 py-3 border-b border-gray-700 text-left hover:bg-gray-750"
      >
        <ListChecks size={16} className="text-orange-400 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate">
            {list.title}
          </div>
          <div className="text-xs text-gray-500">
            {t("day.listItemCount", { open: openCount, total: totalCount })}
          </div>
          {list.invitedMembers && list.invitedMembers.length > 0 && (
            <ListMemberStrip members={list.invitedMembers} myAregolandId={myAregolandId} invitedBy={list.invitedBy} />
          )}
        </div>
      </button>
      <div className="px-2 py-2 space-y-1">
        {items.map((tk) => {
          const ownMember = tk.invitedMembers?.find((m) => m.aregolandId === myAregolandId);
          const itemInvited = (tk.invitedMembers?.length ?? 0) > 0;
          const done = (itemInvited ? ownMember?.status : tk.status) === "done";
          return (
            <div
              key={tk.id}
              className="flex items-start gap-2 px-2 py-1.5 rounded-xl hover:bg-gray-750"
            >
              <button
                onClick={() => onToggleItem(tk.id)}
                className={`mt-0.5 w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center transition-colors ${
                  done
                    ? "bg-green-600 border-green-600 text-white"
                    : "border-gray-500 hover:border-green-500"
                }`}
                aria-label={done ? t("day.taskUncheck") : t("day.taskCheck")}
              >
                {done && <Check size={10} />}
              </button>
              <button
                onClick={() => onOpenEditItem(tk)}
                aria-label={t("day.taskOpenEditor")}
                className="flex-1 min-w-0 text-left"
              >
                <div className={`text-sm flex items-center gap-1.5 ${done ? "line-through text-gray-500" : "text-gray-200"}`}>
                  <span className="truncate">{tk.title}</span>
                  {itemInvited && (
                    <InlineMemberStatus
                      members={tk.invitedMembers ?? []}
                      myAregolandId={myAregolandId}
                    />
                  )}
                </div>
                {itemInvited && (
                  <MemberRow
                    members={tk.invitedMembers ?? []}
                    myAregolandId={myAregolandId}
                    invitedBy={tk.invitedBy}
                  />
                )}
              </button>
            </div>
          );
        })}
        {adding ? (
          <div className="flex items-center gap-2 px-2 py-1.5">
            <div className="w-4 h-4 rounded border-2 border-gray-600 shrink-0" />
            <input
              autoFocus
              value={itemDraft}
              onChange={(e) => setItemDraft(e.target.value)}
              onBlur={submitItem}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitItem();
                if (e.key === "Escape") {
                  setItemDraft("");
                  setAdding(false);
                }
              }}
              placeholder={t("day.itemPlaceholder")}
              className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
            />
          </div>
        ) : (
          <button
            onClick={() => setAdding(true)}
            className="flex items-center gap-2 px-2 py-1.5 text-sm text-blue-400 hover:text-blue-300 w-full text-left"
          >
            <Plus size={14} /> {t("day.addItem")}
          </button>
        )}
      </div>
    </div>
  );
}

function SectionHeader({
  icon,
  title,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        {icon}
        <h2 className="text-sm font-semibold text-gray-300 uppercase tracking-wider">
          {title}
        </h2>
      </div>
      {action}
    </div>
  );
}

/**
 * Inline-Status-Marker direkt am Item (1149): zeigt nur andere Mitglieder
 * (nicht den eigenen User), die das geteilte Item bereits auf done/snoozed
 * gesetzt haben. Eigene Erledigung bleibt durch die Checkbox sichtbar.
 *
 * Eine Person → kompakte Pille mit Häkchen/Snooze-Icon + Vorname/Initial.
 * Mehrere → Bubble-Stack max 3 + „+N", jeweils Initial mit Status-Punkt.
 */
function InlineMemberStatus({
  members,
  myAregolandId,
}: {
  members: TaskInvitedMember[];
  myAregolandId: string;
}) {
  const { t } = useTranslation();
  const others = members.filter(
    (m) => m.aregolandId !== myAregolandId && (m.status === "done" || m.status === "snoozed"),
  );
  if (others.length === 0) return null;

  const statusGlyph = (status: "done" | "snoozed") => (status === "done" ? "✓" : "⏸");
  const statusLabel = (status: "done" | "snoozed") =>
    status === "done" ? t("day.memberStatusDone") : t("day.memberStatusSnoozed");

  if (others.length === 1) {
    const m = others[0];
    const status = m.status as "done" | "snoozed";
    const displayName = (m.name || m.aregolandId).split(" ")[0];
    return (
      <span
        title={`${m.name}: ${statusLabel(status)}`}
        className={`inline-flex items-center gap-0.5 h-4 px-1.5 rounded-full text-[10px] font-semibold border shrink-0 ${
          status === "done"
            ? "bg-green-700/70 border-green-500/60 text-green-50"
            : "bg-amber-700/70 border-amber-500/60 text-amber-50"
        }`}
      >
        <span className="leading-none">{statusGlyph(status)}</span>
        <span className="leading-none truncate max-w-[6em]">{displayName}</span>
      </span>
    );
  }

  const visible = others.slice(0, 3);
  const overflow = others.length - visible.length;
  return (
    <span className="inline-flex items-center -space-x-1.5 shrink-0">
      {visible.map((m) => {
        const initial = (m.name || m.aregolandId).slice(0, 1).toUpperCase();
        const status = m.status as "done" | "snoozed";
        return (
          <span
            key={m.aregolandId}
            title={`${m.name}: ${statusLabel(status)}`}
            className={`relative inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-bold border-2 border-gray-900 ${
              status === "done" ? "bg-green-700 text-green-50" : "bg-amber-700 text-amber-50"
            }`}
          >
            {initial}
            <span className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-gray-900 flex items-center justify-center text-[7px] text-white">
              {statusGlyph(status)}
            </span>
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-700 border-2 border-gray-900 text-[9px] font-bold text-gray-200">
          +{overflow}
        </span>
      )}
    </span>
  );
}

/**
 * Avatar-Reihe für eingeladene Aufgaben (1108d). Zeigt pro Mitglied einen
 * runden Initial-Avatar mit Status-Punkt: ✓ erledigt, ⏸ snoozed, leer offen.
 * Tooltip per `title` zeigt Name + Status + LWW-Datum.
 */
function MemberRow({
  members,
  myAregolandId,
  invitedBy,
}: {
  members: TaskInvitedMember[];
  myAregolandId: string;
  invitedBy?: string;
}) {
  const { t } = useTranslation();
  if (members.length === 0) return null;
  const doneCount = members.filter((m) => m.status === 'done').length;
  const totalCount = members.length;
  const inviter = invitedBy && invitedBy !== myAregolandId
    ? members.find((m) => m.aregolandId === invitedBy)
    : undefined;
  return (
    <div className="mt-1.5 flex items-center gap-2 flex-wrap">
      <div className="flex items-center -space-x-1.5">
        {members.slice(0, 5).map((m) => {
          const initial = (m.name || m.aregolandId).slice(0, 1).toUpperCase();
          const isMe = m.aregolandId === myAregolandId;
          const statusLabel =
            m.status === 'done' ? t("day.memberStatusDone")
            : m.status === 'snoozed' ? t("day.memberStatusSnoozed")
            : t("day.memberStatusOpen");
          const tooltip = `${m.name}: ${statusLabel}`;
          return (
            <div
              key={m.aregolandId}
              title={tooltip}
              className={`relative w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center border-2 ${
                isMe
                  ? "bg-blue-700 border-blue-300 text-white"
                  : "bg-gray-700 border-gray-900 text-gray-200"
              }`}
            >
              {initial}
              {m.status === 'done' && (
                <span className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-green-500 border border-gray-900 flex items-center justify-center text-[7px] text-white">
                  ✓
                </span>
              )}
              {m.status === 'snoozed' && (
                <span className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 border border-gray-900 flex items-center justify-center text-[7px] text-white">
                  ⏸
                </span>
              )}
            </div>
          );
        })}
        {members.length > 5 && (
          <div className="w-5 h-5 rounded-full bg-gray-700 border-2 border-gray-900 text-[9px] font-bold flex items-center justify-center text-gray-300">
            +{members.length - 5}
          </div>
        )}
      </div>
      <span className="text-xs text-gray-500">
        {t("day.memberProgress", { done: doneCount, total: totalCount })}
      </span>
      {inviter && (
        <span className="text-xs text-gray-500 italic">
          {t("day.memberInvitedBy", { name: inviter.name })}
        </span>
      )}
    </div>
  );
}

/**
 * Schmaler Avatar-Streifen für Listen-Header — zeigt Mitglieder ohne
 * Status-Indikatoren (Stati gehören zu den Items, nicht zur Liste).
 */
function ListMemberStrip({
  members,
  myAregolandId,
  invitedBy,
}: {
  members: TaskListInvitedMember[];
  myAregolandId: string;
  invitedBy?: string;
}) {
  const { t } = useTranslation();
  const inviter = invitedBy && invitedBy !== myAregolandId
    ? members.find((m) => m.aregolandId === invitedBy)
    : undefined;
  return (
    <div className="mt-1 flex items-center gap-2">
      <div className="flex items-center -space-x-1.5">
        {members.slice(0, 5).map((m) => {
          const initial = (m.name || m.aregolandId).slice(0, 1).toUpperCase();
          const isMe = m.aregolandId === myAregolandId;
          return (
            <div
              key={m.aregolandId}
              title={m.name}
              className={`w-4 h-4 rounded-full text-[8px] font-bold flex items-center justify-center border ${
                isMe
                  ? "bg-blue-700 border-blue-300 text-white"
                  : "bg-gray-700 border-gray-800 text-gray-200"
              }`}
            >
              {initial}
            </div>
          );
        })}
        {members.length > 5 && (
          <div className="w-4 h-4 rounded-full bg-gray-700 border border-gray-800 text-[8px] font-bold flex items-center justify-center text-gray-300">
            +{members.length - 5}
          </div>
        )}
      </div>
      {inviter && (
        <span className="text-[10px] text-gray-500 italic">
          {t("day.memberInvitedBy", { name: inviter.name })}
        </span>
      )}
    </div>
  );
}
