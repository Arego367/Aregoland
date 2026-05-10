/**
 * DayView — Inhalts-Komponente für die Tage-Ansicht im Alltag-Modul.
 *
 * Drei Sektionen pro ausgewähltem Tag:
 *   1. Termine + Geburtstage  — Events aus aregoland_calendar_events
 *      (mit Recurrence-Expansion) + Birthdays aus aregoland_calendar_birthdays.
 *   2. Offene Aufgaben         — getOpenTasksForToday() aus tasks.ts (Sub a),
 *      mit Checkbox zum Abhaken, Long-Press zum Snoozen, "+ Aufgabe" öffnet
 *      den TaskEditorModal (1108b).
 *   3. Tages-Listen            — TaskLists aus tasks.ts; "+ Liste" / Klick auf
 *      Listen-Header öffnet den TaskListEditorModal, Tap auf Listen-Item öffnet
 *      den TaskEditorModal (1108b).
 *
 * Wird von CalendarScreen im Tage-Tab eingebettet — kein eigener AppHeader,
 * Termin-Klick öffnet den vollen Termin-Detail-Modal des CalendarScreen.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import {
  Plus,
  ChevronLeft,
  ChevronRight,
  Check,
  Clock,
  Cake,
  CalendarDays,
  CheckSquare,
  ListChecks,
  Trash2,
  X,
  AlarmClock,
} from "lucide-react";
import type { CalendarEvent, CalendarBirthday, Task, TaskList } from "@/app/types";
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
} from "@/app/lib/tasks";
import TaskEditorModal, { type TaskEditorPatch } from "./TaskEditorModal";
import TaskListEditorModal, { type TaskListEditorPatch } from "./TaskListEditorModal";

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

function formatDayHeader(iso: string, locale: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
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
}

interface CreatingTaskCtx {
  defaultDueDate?: string;
  defaultListId?: string;
}

export default function DayView({ onOpenEvent }: DayViewProps) {
  const { t, i18n } = useTranslation();

  const [day, setDay] = useState<string>(() => toIsoDate(new Date()));
  const [events, setEvents] = useState<CalendarEvent[]>(readEvents);
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(readBirthdays);
  const [tasks, setTasks] = useState<Task[]>(loadTasks);
  const [taskLists, setTaskLists] = useState<TaskList[]>(loadTaskLists);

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
    const goToday = () => setDay(toIsoDate(new Date()));
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener("aregoland-calendar-changed", refresh);
    window.addEventListener("aregoland-day-go-today", goToday);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener("aregoland-calendar-changed", refresh);
      window.removeEventListener("aregoland-day-go-today", goToday);
    };
  }, []);

  const dayEvents = useMemo(() => getEventsForDay(events, day), [events, day]);
  const dayBirthdays = useMemo(() => getBirthdaysForDay(birthdays, day), [birthdays, day]);

  const isToday = day === toIsoDate(new Date());

  const dayTasks = useMemo(() => {
    if (isToday) return getOpenTasksForToday();
    // Andere Tage: nicht-wiederkehrende Tasks via dueDate, wiederkehrende via Expansion
    // auf den ausgewählten Tag (Sub c, 1108c).
    const flat = tasks.filter((t) => !t.recurrence && t.dueDate === day && t.status !== "done");
    const recurring = expandTaskOccurrences(tasks, day, day).filter((t) => t.status !== "done");
    return [...flat, ...recurring];
  }, [tasks, day, isToday]);

  const goToday = useCallback(() => setDay(toIsoDate(new Date())), []);

  const refreshTasksAndLists = () => {
    setTasks(loadTasks());
    setTaskLists(loadTaskLists());
  };

  const handleCreateTask = (patch: TaskEditorPatch) => {
    addTask({
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
    });
    setCreatingTask(null);
    refreshTasksAndLists();
  };

  const handleUpdateTask = (id: string, patch: TaskEditorPatch) => {
    // Recurrence-Vorkommen-IDs (`master@date`) bearbeiten den Master.
    const occ = parseTaskOccurrenceId(id);
    const targetId = occ ? occ.masterId : id;
    updateTask(targetId, {
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
    });
    setEditingTask(null);
    refreshTasksAndLists();
  };

  const handleDeleteTaskFromEditor = (id: string) => {
    removeTask(id);
    setEditingTask(null);
    refreshTasksAndLists();
  };

  const handleCreateList = (patch: TaskListEditorPatch) => {
    addTaskList({ title: patch.title });
    setCreatingList(false);
    setTaskLists(loadTaskLists());
  };

  const handleUpdateList = (id: string, patch: TaskListEditorPatch) => {
    updateTaskList(id, { title: patch.title });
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
      <div className="flex items-center justify-between px-4 py-3 bg-gray-900 border-b border-gray-800">
        <button
          onClick={() => setDay(shiftDay(day, -1))}
          className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full"
          aria-label={t("day.prevDay")}
        >
          <ChevronLeft size={20} />
        </button>
        <div className="flex flex-col items-center min-w-0">
          <span className="text-base font-semibold text-white truncate">
            {formatDayHeader(day, i18n.language)}
          </span>
          {!isToday && (
            <button
              onClick={goToday}
              className="text-xs text-blue-400 hover:text-blue-300 mt-0.5"
            >
              {t("day.jumpToday")}
            </button>
          )}
        </div>
        <button
          onClick={() => setDay(shiftDay(day, 1))}
          className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full"
          aria-label={t("day.nextDay")}
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6 pb-24">
        <EventsSection
          events={dayEvents}
          birthdays={dayBirthdays}
          onOpenEvent={onOpenEvent}
        />
        <TasksSection
          day={day}
          tasks={dayTasks}
          onOpenAdd={() => setCreatingTask({ defaultDueDate: isToday ? undefined : day })}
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
            const virtual = dayTasks.find((t) => t.id === taskId);
            const status = virtual?.status ?? tasks.find((t) => t.id === taskId)?.status;
            if (status === "done") {
              if (occ) updateTask(taskId, { status: "open" });
              else updateTask(taskId, { status: "open", snoozedUntil: undefined });
            } else {
              markTaskDone(taskId);
            }
            setTasks(loadTasks());
          }}
          onSnooze={(taskId, untilDay) => {
            snoozeTask(taskId, untilDay);
            setTasks(loadTasks());
          }}
          onDelete={(taskId) => {
            removeTask(taskId);
            setTasks(loadTasks());
          }}
        />
        <ListsSection
          lists={taskLists}
          allTasks={tasks}
          onOpenAddList={() => setCreatingList(true)}
          onOpenEditList={(list) => setEditingList(list)}
          onAddItem={(listId, title) => {
            addTask({ title, listId });
            refreshTasksAndLists();
          }}
          onOpenEditItem={(task) => setEditingTask(task)}
          onToggleItem={(taskId) => {
            const target = tasks.find((t) => t.id === taskId);
            if (!target) return;
            if (target.status === "done") {
              updateTask(taskId, { status: "open" });
            } else {
              markTaskDone(taskId);
            }
            refreshTasksAndLists();
          }}
          onDeleteItem={(taskId) => {
            removeTask(taskId);
            refreshTasksAndLists();
          }}
        />
      </div>

      <AnimatePresence>
        {creatingTask && (
          <TaskEditorModal
            initial={null}
            defaultDueDate={creatingTask.defaultDueDate}
            defaultListId={creatingTask.defaultListId}
            lists={taskLists}
            onSave={handleCreateTask}
            onClose={() => setCreatingTask(null)}
          />
        )}
        {editingTask && (
          <TaskEditorModal
            initial={editingTask}
            lists={taskLists}
            onSave={(patch) => handleUpdateTask(editingTask.id, patch)}
            onDelete={() => handleDeleteTaskFromEditor(editingTask.id)}
            onClose={() => setEditingTask(null)}
          />
        )}
        {creatingList && (
          <TaskListEditorModal
            initial={null}
            onSave={handleCreateList}
            onClose={() => setCreatingList(false)}
          />
        )}
        {editingList && (
          <TaskListEditorModal
            initial={editingList}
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
  onOpenAdd,
  onOpenEdit,
  onToggle,
  onSnooze,
  onDelete,
}: {
  day: string;
  tasks: Task[];
  onOpenAdd: () => void;
  onOpenEdit: (task: Task) => void;
  onToggle: (id: string) => void;
  onSnooze: (id: string, untilDay: string) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeader
        icon={<CheckSquare size={18} className="text-green-400" />}
        title={t("day.tasksTitle")}
        action={
          <button
            onClick={onOpenAdd}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1"
          >
            <Plus size={14} /> {t("day.addTask")}
          </button>
        }
      />
      <div className="mt-3 space-y-2">
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            day={day}
            onOpenEdit={() => onOpenEdit(task)}
            onToggle={() => onToggle(task.id)}
            onSnooze={(until) => onSnooze(task.id, until)}
            onDelete={() => onDelete(task.id)}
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
  onOpenEdit,
  onToggle,
  onSnooze,
  onDelete,
}: {
  task: Task;
  day: string;
  onOpenEdit: () => void;
  onToggle: () => void;
  onSnooze: (until: string) => void;
  onDelete: () => void;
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

  const isDone = task.status === "done";
  const isSnoozed = task.status === "snoozed";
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
          </div>
          {isSnoozed && task.snoozedUntil && (
            <div className="text-xs text-amber-400/80 flex items-center gap-1 mt-0.5">
              <AlarmClock size={12} />
              {t("day.snoozedUntil", { date: task.snoozedUntil.slice(0, 10) })}
            </div>
          )}
        </button>
        <button
          onClick={onDelete}
          className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg shrink-0"
          aria-label={t("day.taskDelete")}
        >
          <Trash2 size={14} />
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
  onOpenAddList,
  onOpenEditList,
  onAddItem,
  onOpenEditItem,
  onToggleItem,
  onDeleteItem,
}: {
  lists: TaskList[];
  allTasks: Task[];
  onOpenAddList: () => void;
  onOpenEditList: (list: TaskList) => void;
  onAddItem: (listId: string, title: string) => void;
  onOpenEditItem: (task: Task) => void;
  onToggleItem: (taskId: string) => void;
  onDeleteItem: (taskId: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <section>
      <SectionHeader
        icon={<ListChecks size={18} className="text-orange-400" />}
        title={t("day.listsTitle")}
        action={
          <button
            onClick={onOpenAddList}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1"
          >
            <Plus size={14} /> {t("day.addList")}
          </button>
        }
      />
      <div className="mt-3 space-y-3">
        {lists.map((list) => (
          <ListBlock
            key={list.id}
            list={list}
            allTasks={allTasks}
            onOpenEditList={() => onOpenEditList(list)}
            onAddItem={(title) => onAddItem(list.id, title)}
            onOpenEditItem={onOpenEditItem}
            onToggleItem={onToggleItem}
            onDeleteItem={onDeleteItem}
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
  onOpenEditList,
  onAddItem,
  onOpenEditItem,
  onToggleItem,
  onDeleteItem,
}: {
  list: TaskList;
  allTasks: Task[];
  onOpenEditList: () => void;
  onAddItem: (title: string) => void;
  onOpenEditItem: (task: Task) => void;
  onToggleItem: (taskId: string) => void;
  onDeleteItem: (taskId: string) => void;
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
        </div>
      </button>
      <div className="px-2 py-2 space-y-1">
        {items.map((tk) => {
          const done = tk.status === "done";
          return (
            <div
              key={tk.id}
              className="flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-gray-750"
            >
              <button
                onClick={() => onToggleItem(tk.id)}
                className={`w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center transition-colors ${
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
                className={`flex-1 text-sm truncate text-left ${
                  done ? "line-through text-gray-500" : "text-gray-200"
                }`}
              >
                {tk.title}
              </button>
              <button
                onClick={() => onDeleteItem(tk.id)}
                className="p-1 text-gray-500 hover:text-red-400 rounded shrink-0"
                aria-label={t("day.taskDelete")}
              >
                <X size={12} />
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
