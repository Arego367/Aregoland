/**
 * DayScreen — Tag-Modul-Container (Aufgabe 1086b).
 *
 * Default-Sicht des umbenannten Moduls "Tag" (vormals "Kalender"). Zeigt drei
 * Sektionen pro Tag:
 *   1. Termine + Geburtstage  — Events aus aregoland_calendar_events
 *      (mit Recurrence-Expansion) + Birthdays aus aregoland_calendar_birthdays.
 *   2. Offene Aufgaben         — getOpenTasksForToday() aus tasks.ts (Sub a),
 *      mit Checkbox zum Abhaken, Long-Press zum Snoozen, "+ Aufgabe" als CTA.
 *   3. Tages-Listen            — TaskLists aus tasks.ts, inline editierbar.
 *
 * Der bestehende CalendarScreen bleibt vollständig funktional und ist als
 * Sub-Sicht erreichbar (Header-Action "Klassischer Kalender") — dort leben
 * Drag&Drop, Recurrence-Exceptions, Slot-Anfragen, Konflikt-Management,
 * Layer-Verwaltung etc. ohne Änderung weiter.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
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
  CalendarRange,
  AlarmClock,
} from "lucide-react";
import AppHeader from "./AppHeader";
import CalendarScreen from "./CalendarScreen";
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
} from "@/app/lib/tasks";

// ── Storage-Keys (read-only spiegeln, was CalendarScreen schreibt) ──────────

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

// ── Datums-Helper ───────────────────────────────────────────────────────────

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

function isSameMonthDay(iso: string, mmdd: string): boolean {
  return iso.slice(5) === mmdd;
}

// ── Termine für einen Tag ───────────────────────────────────────────────────

interface DayEventInstance {
  id: string;          // event.id + "@" + occurrenceDate
  source: CalendarEvent;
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
          startTime: ev.startTime,
          duration: ev.duration,
        });
      }
    } else if (ev.date === day) {
      out.push({
        id: ev.id,
        source: ev,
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
  return birthdays.filter((b) => isSameMonthDay(`0000-${mmdd}`, b.date));
}

// ── Komponente ──────────────────────────────────────────────────────────────

interface DayScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

type Mode = "day" | "classic";

export default function DayScreen(props: DayScreenProps) {
  const [mode, setMode] = useState<Mode>("day");
  if (mode === "classic") {
    return <CalendarScreen {...props} onBack={() => setMode("day")} />;
  }
  return <DayView {...props} onSwitchToClassic={() => setMode("classic")} />;
}

interface DayViewProps extends DayScreenProps {
  onSwitchToClassic: () => void;
}

function DayView({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onSwitchToClassic }: DayViewProps) {
  const { t, i18n } = useTranslation();

  const [day, setDay] = useState<string>(() => toIsoDate(new Date()));
  const [events, setEvents] = useState<CalendarEvent[]>(readEvents);
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(readBirthdays);
  const [tasks, setTasks] = useState<Task[]>(loadTasks);
  const [taskLists, setTaskLists] = useState<TaskList[]>(loadTaskLists);

  // Storage-Events: andere Tabs / Sync / CalendarScreen-Mutationen mitkriegen.
  useEffect(() => {
    const refresh = () => {
      setEvents(readEvents());
      setBirthdays(readBirthdays());
      setTasks(loadTasks());
      setTaskLists(loadTaskLists());
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener("aregoland-calendar-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener("aregoland-calendar-changed", refresh);
    };
  }, []);

  const dayEvents = useMemo(() => getEventsForDay(events, day), [events, day]);
  const dayBirthdays = useMemo(() => getBirthdaysForDay(birthdays, day), [birthdays, day]);

  const isToday = day === toIsoDate(new Date());

  // Aufgaben-Sicht: bei "heute" nutzen wir den Roll-Over-Filter, sonst Tasks
  // mit dueDate === day (und open/snoozed).
  const dayTasks = useMemo(() => {
    if (isToday) return getOpenTasksForToday();
    return tasks.filter((t) => t.dueDate === day && t.status !== "done");
  }, [tasks, day, isToday]);

  const goToday = useCallback(() => setDay(toIsoDate(new Date())), []);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t("day.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        rightExtra={
          <button
            onClick={onSwitchToClassic}
            className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
            title={t("day.openClassic")}
            aria-label={t("day.openClassic")}
          >
            <CalendarRange size={20} />
          </button>
        }
      />

      {/* Datums-Navigation */}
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
          onOpenClassic={onSwitchToClassic}
        />
        <TasksSection
          day={day}
          tasks={dayTasks}
          onAdd={(title) => {
            addTask({ title, dueDate: isToday ? undefined : day });
            setTasks(loadTasks());
          }}
          onToggle={(taskId) => {
            const target = tasks.find((t) => t.id === taskId);
            if (!target) return;
            if (target.status === "done") {
              updateTask(taskId, { status: "open", snoozedUntil: undefined });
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
          onAddList={(title) => {
            addTaskList({ title });
            setTaskLists(loadTaskLists());
          }}
          onRenameList={(listId, title) => {
            updateTaskList(listId, { title });
            setTaskLists(loadTaskLists());
          }}
          onDeleteList={(listId) => {
            removeTaskList(listId);
            setTaskLists(loadTaskLists());
            setTasks(loadTasks());
          }}
          onAddItem={(listId, title) => {
            addTask({ title, listId });
            setTasks(loadTasks());
            setTaskLists(loadTaskLists());
          }}
          onToggleItem={(taskId) => {
            const target = tasks.find((t) => t.id === taskId);
            if (!target) return;
            if (target.status === "done") {
              updateTask(taskId, { status: "open" });
            } else {
              markTaskDone(taskId);
            }
            setTasks(loadTasks());
            setTaskLists(loadTaskLists());
          }}
          onDeleteItem={(taskId) => {
            removeTask(taskId);
            setTasks(loadTasks());
            setTaskLists(loadTaskLists());
          }}
        />
      </div>
    </div>
  );
}

// ── Sektion 1: Termine + Geburtstage ────────────────────────────────────────

function EventsSection({
  events,
  birthdays,
  onOpenClassic,
}: {
  events: DayEventInstance[];
  birthdays: CalendarBirthday[];
  onOpenClassic: () => void;
}) {
  const { t } = useTranslation();
  const empty = events.length === 0 && birthdays.length === 0;

  return (
    <section>
      <SectionHeader
        icon={<CalendarDays size={18} className="text-purple-400" />}
        title={t("day.eventsTitle")}
        action={
          <button
            onClick={onOpenClassic}
            className="text-xs text-blue-400 hover:text-blue-300 font-medium"
          >
            {t("day.openClassic")}
          </button>
        }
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
            onClick={onOpenClassic}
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

/** Maps known Tailwind color IDs to hex; falls back to the value itself. */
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

// ── Sektion 2: Aufgaben ─────────────────────────────────────────────────────

function TasksSection({
  day,
  tasks,
  onAdd,
  onToggle,
  onSnooze,
  onDelete,
}: {
  day: string;
  tasks: Task[];
  onAdd: (title: string) => void;
  onToggle: (id: string) => void;
  onSnooze: (id: string, untilDay: string) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setAdding(false);
      return;
    }
    onAdd(trimmed);
    setDraft("");
    setAdding(false);
  };

  return (
    <section>
      <SectionHeader
        icon={<CheckSquare size={18} className="text-green-400" />}
        title={t("day.tasksTitle")}
        action={
          !adding && (
            <button
              onClick={() => setAdding(true)}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1"
            >
              <Plus size={14} /> {t("day.addTask")}
            </button>
          )
        }
      />
      <div className="mt-3 space-y-2">
        {adding && (
          <div className="flex items-center gap-2 px-3 py-2.5 bg-gray-800 border border-blue-500/40 rounded-2xl">
            <div className="w-5 h-5 rounded-md border-2 border-gray-600 shrink-0" />
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={submit}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                if (e.key === "Escape") {
                  setDraft("");
                  setAdding(false);
                }
              }}
              placeholder={t("day.taskPlaceholder")}
              className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
            />
          </div>
        )}
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            day={day}
            onToggle={() => onToggle(task.id)}
            onSnooze={(until) => onSnooze(task.id, until)}
            onDelete={() => onDelete(task.id)}
          />
        ))}
        {tasks.length === 0 && !adding && (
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
  onToggle,
  onSnooze,
  onDelete,
}: {
  task: Task;
  day: string;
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
        <div className="flex-1 min-w-0">
          <div
            className={`text-sm truncate ${
              isDone ? "line-through text-gray-500" : "text-white"
            }`}
          >
            {task.title}
          </div>
          {isSnoozed && task.snoozedUntil && (
            <div className="text-xs text-amber-400/80 flex items-center gap-1 mt-0.5">
              <AlarmClock size={12} />
              {t("day.snoozedUntil", { date: task.snoozedUntil.slice(0, 10) })}
            </div>
          )}
        </div>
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
  const dow = d.getDay(); // 0=Sun, 6=Sat
  if (dow === 6) return 1; // morgen ist Sonntag
  if (dow === 0) return 6; // morgen ist nächster Samstag
  return 6 - dow;
}

// ── Sektion 3: Tages-Listen ─────────────────────────────────────────────────

function ListsSection({
  lists,
  allTasks,
  onAddList,
  onRenameList,
  onDeleteList,
  onAddItem,
  onToggleItem,
  onDeleteItem,
}: {
  lists: TaskList[];
  allTasks: Task[];
  onAddList: (title: string) => void;
  onRenameList: (id: string, title: string) => void;
  onDeleteList: (id: string) => void;
  onAddItem: (listId: string, title: string) => void;
  onToggleItem: (taskId: string) => void;
  onDeleteItem: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const [newListOpen, setNewListOpen] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");

  const submitNewList = () => {
    const trimmed = newListTitle.trim();
    if (!trimmed) {
      setNewListOpen(false);
      return;
    }
    onAddList(trimmed);
    setNewListTitle("");
    setNewListOpen(false);
  };

  return (
    <section>
      <SectionHeader
        icon={<ListChecks size={18} className="text-orange-400" />}
        title={t("day.listsTitle")}
        action={
          !newListOpen && (
            <button
              onClick={() => setNewListOpen(true)}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1"
            >
              <Plus size={14} /> {t("day.addList")}
            </button>
          )
        }
      />
      <div className="mt-3 space-y-3">
        {newListOpen && (
          <div className="flex items-center gap-2 px-3 py-2.5 bg-gray-800 border border-blue-500/40 rounded-2xl">
            <ListChecks size={16} className="text-orange-400 shrink-0" />
            <input
              autoFocus
              value={newListTitle}
              onChange={(e) => setNewListTitle(e.target.value)}
              onBlur={submitNewList}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitNewList();
                if (e.key === "Escape") {
                  setNewListTitle("");
                  setNewListOpen(false);
                }
              }}
              placeholder={t("day.listPlaceholder")}
              className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
            />
          </div>
        )}
        {lists.map((list) => (
          <ListBlock
            key={list.id}
            list={list}
            allTasks={allTasks}
            onRename={(title) => onRenameList(list.id, title)}
            onDelete={() => onDeleteList(list.id)}
            onAddItem={(title) => onAddItem(list.id, title)}
            onToggleItem={onToggleItem}
            onDeleteItem={onDeleteItem}
          />
        ))}
        {lists.length === 0 && !newListOpen && (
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
  onRename,
  onDelete,
  onAddItem,
  onToggleItem,
  onDeleteItem,
}: {
  list: TaskList;
  allTasks: Task[];
  onRename: (title: string) => void;
  onDelete: () => void;
  onAddItem: (title: string) => void;
  onToggleItem: (taskId: string) => void;
  onDeleteItem: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(list.title);
  const [adding, setAdding] = useState(false);
  const [itemDraft, setItemDraft] = useState("");

  // items werden nicht aus list.items genommen (das ist beim Initial-Load
  // gerendert), sondern reaktiv aus allTasks: so spiegelt sich Toggle/Delete
  // ohne Re-Mount-Glitch.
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

  const submitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== list.title) onRename(trimmed);
    setEditingTitle(false);
  };

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-2xl overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-700">
        <ListChecks size={16} className="text-orange-400 shrink-0" />
        <div className="flex-1 min-w-0">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={submitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitTitle();
                if (e.key === "Escape") {
                  setTitleDraft(list.title);
                  setEditingTitle(false);
                }
              }}
              className="w-full bg-transparent text-sm font-semibold text-white outline-none"
            />
          ) : (
            <button
              onClick={() => {
                setTitleDraft(list.title);
                setEditingTitle(true);
              }}
              className="text-sm font-semibold text-white text-left truncate w-full hover:text-blue-300"
            >
              {list.title}
            </button>
          )}
          <div className="text-xs text-gray-500">
            {t("day.listItemCount", { open: openCount, total: totalCount })}
          </div>
        </div>
        <button
          onClick={onDelete}
          className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg shrink-0"
          aria-label={t("day.listDelete")}
        >
          <Trash2 size={14} />
        </button>
      </div>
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
              <span
                className={`flex-1 text-sm truncate ${
                  done ? "line-through text-gray-500" : "text-gray-200"
                }`}
              >
                {tk.title}
              </span>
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

// ── Section-Header ──────────────────────────────────────────────────────────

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
