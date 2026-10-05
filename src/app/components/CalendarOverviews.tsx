/**
 * Gesamt-Listen für den Alltag (842) — je ein Vollbild-Überblick über ALLE
 * Termine / Aufgaben / Listen, nicht nur den aktuell gezeigten Tag.
 *
 * Aufruf über das Drei-Punkte-Menü im Alltag-Header (5.28) → „Termine" /
 * „Aufgaben" / „Listen". Aufbau je Überblick als Zeitstrahl:
 *   Vergangenes/Erledigtes oben · in der Mitte (bei „jetzt") der Anlege-Knopf ·
 *   Kommendes unten. Beim Öffnen auf „jetzt" positioniert, sofern es Kommendes
 *   gibt (sonst am Anfang).
 *
 * Sortierung: Termine nach Termindatum (Serien am nächsten Vorkommen), Aufgaben
 * nach Fälligkeitsdatum (ohne Datum / überfällig rollen an „jetzt", Erledigtes
 * nach Erledigungsdatum), Listen nach Erstellungsdatum.
 *
 * Reine Anzeige — Anlegen/Öffnen läuft über die Callbacks des CalendarScreen
 * (5.44/5.45/5.46 bzw. 5.4). Recurrence-Master erscheinen als ein Eintrag.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { Clock, ListChecks, Check } from "lucide-react";
import { FullScreenDialog } from "./ui/AppDialog";
import AddEntryButton from "./AddEntryButton";
import { expandRecurrence, parseRRule } from "@/app/lib/rrule";
import { occursOn } from "@/app/lib/event-span";
import { loadTasks, loadTaskLists } from "@/app/lib/tasks";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import type { CalendarEvent, Task, TaskList } from "@/app/types";

// ── Helpers ──────────────────────────────────────────────────────────────────

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function shiftDays(iso: string, n: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + n);
  return toIsoDate(d);
}

/** Wachsendes Suchfenster für das nächste Serien-Vorkommen — analog
 *  `nextOccurrenceAfter` (rrule.ts): 400 Tage decken jährliche Serien ab, der
 *  4000-Tage-Pass auch exotische Intervalle (z.B. `INTERVAL=2`/`5 YEARLY`). Ohne
 *  den zweiten Pass fiele ein noch aktives, aber weit entferntes Vorkommen
 *  fälschlich in die Vergangenheit. */
const NEXT_OCCURRENCE_HORIZON_DAYS = [400, 4000];

/** Farb-Akzent-Balken/-Punkt: gespeicherte Farbe (Ton-Name, alter Farb-Name
 *  oder alte Hex-Farbe) → Palette-Ton, derselbe Weg wie im Kalender (0.1.42).
 *  Ohne Farbe neutral (`bg-fg-muted`) — kein erfundenes Blau. */
function accentClass(color: string | undefined): string {
  return color ? PALETTE_SOLID_CLASS[toPaletteTone(color)] : "bg-fg-muted";
}

/**
 * Nächstes Vorkommen einer Serie am oder nach `today` — `null`, wenn keins
 * kommt. Eine per UNTIL schon beendete Serie wird gar nicht erst vorwärts
 * gesucht; eine COUNT-Serie ist durch ihre Anzahl begrenzt und braucht nur
 * einen Durchgang. Nur offene Serien laufen die wachsenden Fenster ab.
 */
function nextSeriesDate(start: string, rrule: string, today: string, exdates?: string[]): string | null {
  const parsed = parseRRule(rrule);
  if (!parsed) return start >= today ? start : null;
  if (parsed.until !== undefined && parsed.until < today) return null;
  if (parsed.count !== undefined) {
    const all = expandRecurrence(start, rrule, start, shiftDays(today, NEXT_OCCURRENCE_HORIZON_DAYS[1]), exdates);
    return all.find((d) => d >= today) ?? null;
  }
  for (const span of NEXT_OCCURRENCE_HORIZON_DAYS) {
    const upcoming = expandRecurrence(start, rrule, today, shiftDays(today, span), exdates);
    if (upcoming.length > 0) return upcoming[0];
  }
  return null;
}

/** Letztes Vorkommen einer Serie vor `today` (bzw. bis zu ihrem UNTIL) — erst
 *  in einem kurzen Fenster davor gesucht, nicht ab dem Serien-Anfang. */
function lastSeriesDateBefore(start: string, rrule: string, today: string, exdates?: string[]): string | null {
  const parsed = parseRRule(rrule);
  const end = parsed?.until !== undefined && parsed.until < today ? parsed.until : shiftDays(today, -1);
  if (end < start) return null;
  for (const back of NEXT_OCCURRENCE_HORIZON_DAYS) {
    const from = shiftDays(end, -back);
    const past = expandRecurrence(start, rrule, from > start ? from : start, end, exdates);
    if (past.length > 0) return past[past.length - 1];
    if (from <= start) return null;
  }
  const past = expandRecurrence(start, rrule, start, end, exdates);
  return past.length > 0 ? past[past.length - 1] : null;
}

/**
 * Das heutige Datum (YYYY-MM-DD), das um Mitternacht weiterspringt — ein
 * Überblick, der über Nacht offen bleibt, ordnet sonst nach dem Vortag ein.
 * Beim Zurückkehren in die App wird ebenfalls nachgesehen (ein schlafendes
 * Gerät verpasst den Zeitgeber).
 */
function useTodayIso(): string {
  const [today, setToday] = useState(() => toIsoDate(new Date()));
  useEffect(() => {
    const refresh = () => setToday(toIsoDate(new Date()));
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = window.setTimeout(refresh, nextMidnight.getTime() - now.getTime());
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [today]);
  return today;
}

// ── Gemeinsame Vollbild-Hülle (Zeitstrahl mit „jetzt"-Trenner) ───────────────

function OverviewShell({
  title,
  onClose,
  pastRows,
  futureRows,
  createLabel,
  onCreate,
  emptyText,
}: {
  title: string;
  onClose: () => void;
  pastRows: ReactNode[];
  futureRows: ReactNode[];
  createLabel: string;
  onCreate: () => void;
  emptyText: string;
}) {
  const { t } = useTranslation();
  const nowRef = useRef<HTMLDivElement>(null);
  const isEmpty = pastRows.length === 0 && futureRows.length === 0;
  const hasFuture = futureRows.length > 0;

  // Beim Öffnen auf „jetzt" positionieren — aber nur, wenn es Kommendes gibt,
  // das sonst unter dem Falz läge. Ohne Zukunft (z.B. nur Erledigtes/Listen)
  // bleibt der Blick oben, damit die Einträge sichtbar sind.
  useEffect(() => {
    if (!hasFuture) return;
    const raf = requestAnimationFrame(() => {
      nowRef.current?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(raf);
  }, [hasFuture]);

  return (
    <FullScreenDialog open onClose={onClose} title={title} padding="compact">
      <div className="space-y-2 pb-4">
        {pastRows}
        <div ref={nowRef} className="py-1">
          <div className="flex items-center gap-2" aria-hidden="true">
            <span className="h-px flex-1 bg-accent/40" />
            <span className="text-xs font-semibold uppercase tracking-wider text-accent">
              {t("calendar.overview.now")}
            </span>
            <span className="h-px flex-1 bg-accent/40" />
          </div>
          {/* Anlege-Muster aus dem Baustein (0.4). Der Nachbau hier zog dazu
              seine eigene Umrandung — `border-2 border-dashed border-accent/50`
              statt der einfachen `border-line` des Musters. Die geht mit auf:
              ein Muster, das an jeder Stelle anders aussieht, ist keins. */}
          <AddEntryButton className="mt-2" label={createLabel} onClick={onCreate} />
        </div>
        {futureRows}
        {isEmpty && (
          <p className="text-sm text-fg-muted text-center py-4">{emptyText}</p>
        )}
      </div>
    </FullScreenDialog>
  );
}

const ROW_CLASS =
  "w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] bg-surface hover:bg-surface-2 border border-line rounded-2xl text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

// ── Termine ──────────────────────────────────────────────────────────────────

/** Ein Termin plus das für die Einordnung maßgebliche Datum (Serien am
 *  nächsten Vorkommen ≥ heute, sonst am letzten vergangenen). */
function eventAnchorDate(ev: CalendarEvent, today: string): string {
  // Mehrtägig und gerade laufend (5.4.4): der Termin gehört nach vorn, nicht
  // unter „vergangen" — sein erster Tag liegt zwar hinter uns, er läuft aber
  // noch. Als Anker zählt dann der heutige Tag.
  if (occursOn(ev, today)) return today;
  if (!ev.rrule) return ev.date;
  return nextSeriesDate(ev.date, ev.rrule, today, ev.exdates)
    ?? lastSeriesDateBefore(ev.date, ev.rrule, today, ev.exdates)
    ?? ev.date;
}

export function EventsOverviewSheet({
  events,
  onOpenEvent,
  onCreateEvent,
  onClose,
}: {
  events: CalendarEvent[];
  onOpenEvent: (displayEv: CalendarEvent) => void;
  onCreateEvent: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const today = useTodayIso();

  const { past, future } = useMemo(() => {
    const entries = events.map((ev) => ({ ev, date: eventAnchorDate(ev, today) }));
    const byDateTime = (
      a: { ev: CalendarEvent; date: string },
      b: { ev: CalendarEvent; date: string },
    ) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (a.ev.startTime || "").localeCompare(b.ev.startTime || "");
    };
    return {
      past: entries.filter((e) => e.date < today).sort(byDateTime),
      future: entries.filter((e) => e.date >= today).sort(byDateTime),
    };
  }, [events, today]);

  const fmt = (iso: string) =>
    parseIsoDate(iso).toLocaleDateString(i18n.language || "de", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  const renderRow = ({ ev, date }: { ev: CalendarEvent; date: string }) => {
    const accent = accentClass(ev.color);
    const timeSuffix =
      ev.duration !== "allday" && ev.startTime && ev.startTime !== "00:00"
        ? ` · ${ev.startTime}`
        : "";
    return (
      <button
        key={`${ev.id}@${date}`}
        onClick={() => onOpenEvent({ ...ev, date })}
        aria-label={`${ev.title} — ${fmt(date)}${timeSuffix}${ev.organizerAttending === false ? ` · ${t("calendar.eventAssignedByMe")}` : ""}`}
        className={ROW_CLASS}
      >
        <span
          className={`w-1.5 h-9 rounded-full shrink-0 ${accent}`}
          aria-hidden="true"
        />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-fg truncate">{ev.title}</span>
          <span className="text-xs text-fg-muted flex items-center gap-1.5">
            <Clock size={12} aria-hidden="true" />
            {fmt(date)}
            {timeSuffix}
            {/* Selbst-Teilnahme (5.66): nur für andere gestellt — kein Termin
                von mir, darum benannt statt stumm wie ein eigener auszusehen. */}
            {ev.organizerAttending === false && (
              <span className="truncate">· {t("calendar.eventAssignedByMe")}</span>
            )}
          </span>
        </span>
      </button>
    );
  };

  return (
    <OverviewShell
      title={t("calendar.overview.eventsTitle")}
      onClose={onClose}
      pastRows={past.map(renderRow)}
      futureRows={future.map(renderRow)}
      createLabel={t("day.eventNew")}
      onCreate={onCreateEvent}
      emptyText={t("calendar.overview.eventsEmpty")}
    />
  );
}

// ── Aufgaben ─────────────────────────────────────────────────────────────────

/** Einordnungs-Datum einer offenen Aufgabe: künftig datiert an ihrem Datum,
 *  ohne Datum bzw. überfällig „jetzt" (heute), Serie am nächsten Vorkommen. */
function openTaskAnchorDate(task: Task, today: string): string {
  if (task.recurrence && task.dueDate) {
    return nextSeriesDate(task.dueDate, task.recurrence, today) ?? today;
  }
  if (!task.dueDate) return today;
  return task.dueDate < today ? today : task.dueDate;
}

export function TasksOverviewSheet({
  onOpenTask,
  onCreateTask,
  onClose,
}: {
  onOpenTask: (task: Task) => void;
  onCreateTask: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const today = useTodayIso();
  const [tasks, setTasks] = useState<Task[]>(() => loadTasks());
  const [lists, setLists] = useState<TaskList[]>(() => loadTaskLists());

  useEffect(() => {
    const refresh = () => {
      setTasks(loadTasks());
      setLists(loadTaskLists());
    };
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    return () => {
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
    };
  }, []);

  const listTitleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lists) m.set(l.id, l.title);
    return m;
  }, [lists]);

  const { done, open } = useMemo(() => {
    // Erledigt (oben): einmalige Aufgaben mit status 'done', nach Erledigungs-
    // Datum aufsteigend (jüngste knapp über „jetzt").
    const doneTasks = tasks
      .filter((task) => !task.recurrence && task.status === "done")
      .map((task) => ({
        task,
        stamp: (task.completedAt ?? task.updatedAt ?? task.createdAt ?? "").slice(0, 10),
      }))
      .sort((a, b) => {
        if (a.stamp !== b.stamp) return a.stamp < b.stamp ? -1 : 1;
        return (a.task.title || "").localeCompare(b.task.title || "");
      });
    // Offen (unten): alles Nicht-Erledigte + Serien, nach Fälligkeit aufsteigend.
    const openTasks = tasks
      .filter((task) => task.recurrence || task.status !== "done")
      .map((task) => ({ task, date: openTaskAnchorDate(task, today) }))
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return (a.task.title || "").localeCompare(b.task.title || "");
      });
    return { done: doneTasks, open: openTasks };
  }, [tasks, today]);

  const fmt = (iso: string) =>
    parseIsoDate(iso).toLocaleDateString(i18n.language || "de", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  const renderRow = (task: Task, secondaryDate: string | null, isDone: boolean) => {
    const accent = accentClass(task.color);
    const listTitle = task.listId ? listTitleById.get(task.listId) : undefined;
    const dueLabel = secondaryDate
      ? fmt(secondaryDate)
      : task.recurrence
        ? t("day.taskRecurring")
        : t("calendar.overview.noDueDate");
    const secondary = [dueLabel, listTitle].filter(Boolean).join(" · ");
    return (
      <button
        key={task.id}
        onClick={() => onOpenTask(task)}
        aria-label={`${task.title} — ${secondary}`}
        className={ROW_CLASS}
      >
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${accent}`}
          aria-hidden="true"
        />
        <span className="flex-1 min-w-0">
          <span
            className={`block text-sm font-semibold truncate ${isDone ? "line-through text-fg-muted" : "text-fg"}`}
          >
            {task.title}
          </span>
          <span className="text-xs text-fg-muted truncate flex items-center gap-1.5">
            <span className="truncate">{secondary}</span>
            {task.recurrence && (
              <span aria-hidden="true" title={t("day.taskRecurring")}>
                ↻
              </span>
            )}
          </span>
        </span>
        {isDone && <Check size={16} className="text-accent shrink-0" aria-hidden="true" />}
      </button>
    );
  };

  return (
    <OverviewShell
      title={t("calendar.overview.tasksTitle")}
      onClose={onClose}
      pastRows={done.map(({ task, stamp }) => renderRow(task, stamp || null, true))}
      futureRows={open.map(({ task, date }) =>
        // Serien am NÄCHSTEN Vorkommen beschriften (nicht am Serien-Anker),
        // einmalige Aufgaben an ihrem Fälligkeitsdatum.
        renderRow(task, task.recurrence ? date : (task.dueDate ?? null), false),
      )}
      createLabel={t("day.taskNew")}
      onCreate={onCreateTask}
      emptyText={t("calendar.overview.tasksEmpty")}
    />
  );
}

// ── Listen ───────────────────────────────────────────────────────────────────

export function ListsOverviewSheet({
  onOpenList,
  onCreateList,
  onClose,
}: {
  onOpenList: (list: TaskList) => void;
  onCreateList: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [lists, setLists] = useState<TaskList[]>(() => loadTaskLists());

  useEffect(() => {
    const refresh = () => setLists(loadTaskLists());
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    return () => {
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
    };
  }, []);

  // Listen sind nicht zeitlich — alle liegen „in der Vergangenheit" (angelegt),
  // sortiert nach Erstellungsdatum aufsteigend; der Anlege-Knopf sitzt darunter.
  const sorted = useMemo(
    () =>
      [...lists].sort((a, b) => {
        const ac = a.createdAt ?? "";
        const bc = b.createdAt ?? "";
        if (ac !== bc) return ac < bc ? -1 : 1;
        return (a.title || "").localeCompare(b.title || "");
      }),
    [lists],
  );

  const renderRow = (list: TaskList) => {
    const total = list.items.length;
    const open = list.items.filter((i) => i.status !== "done").length;
    const countLabel = t("day.bubbleCount", { open, total });
    return (
      <button
        key={list.id}
        onClick={() => onOpenList(list)}
        aria-label={`${list.title} — ${countLabel}`}
        className={ROW_CLASS}
      >
        <ListChecks size={18} className="text-warning shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-fg truncate">{list.title}</span>
          <span className="block text-xs text-fg-muted">{countLabel}</span>
        </span>
      </button>
    );
  };

  return (
    <OverviewShell
      title={t("calendar.overview.listsTitle")}
      onClose={onClose}
      pastRows={sorted.map(renderRow)}
      futureRows={[]}
      createLabel={t("day.listNew")}
      onCreate={onCreateList}
      emptyText={t("calendar.overview.listsEmpty")}
    />
  );
}
