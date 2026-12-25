import { useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { CalendarDays, CheckCircle2, ChevronDown, EyeOff, History, ListFilter, ListTodo, Pencil, Settings, Trash2 } from "lucide-react";
import type { Task } from "@/app/types";
import Button from "./Button";
import ChoicePills, { choicePillClass } from "./ChoicePills";
import AppMenu, { type AppMenuAction } from "./AppMenu";
import NumberField from "./NumberField";
import { cn } from "./ui/utils";
import SectionTile, { type SectionTileTone } from "./SectionTile";
import AddEntryButton from "./AddEntryButton";
import { ConfirmDialog } from "./ui/AppDialog";
import FixedTaskList from "./FixedTaskList";
import { TaskDoneByLine, TaskPersonLine } from "./TaskCardParts";
import { COMING_AT_ONCE_MAX, TASKS_AT_ONCE, TASKS_AT_ONCE_DEFAULT, filterComing, type AlltagStage, type ComingFilter, type ComingRange } from "@/app/lib/task-places";

/**
 * A group's tasks (card 0.1.119, 4698): the card „Gruppen-Aufgaben" in the
 * group window and its page behind the gear. Both draw the one task card
 * (`renderCard`, the Alltag's); the card shows open ones only, the page also
 * the finished ones with „Wieder öffnen", pencil and trash (4871).
 */

/** The gear on a group's area card: opens that area's page. */
export function AreaSettingsButton({ area, groupName, onOpen }: { area: string; groupName: string; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.areaSettingsAria", { area, name: groupName })}
      className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Settings size={14} aria-hidden="true" />
    </button>
  );
}

/** The small head of a group card and of the group-tasks page's parts (4871). */
export function SmallHead({ icon: Icon, label, count, showZero = false }: {
  icon: typeof ListTodo;
  label: string;
  /** Shown as „label · n"; 0 or none shows no number. */
  count?: number;
  /** 5310p: „Kommend · 0" — the count stands at 0 too (CEO 5310o). */
  showZero?: boolean;
}) {
  return (
    <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
      <Icon size={13} aria-hidden="true" /> {count || (showZero && count === 0) ? `${label} · ${count}` : label}
    </h4>
  );
}

/**
 * A finished task (4871): the title plain and muted, „Wieder öffnen" for
 * whoever may, beside it the pencil (creator only) and the trash. Deleting
 * asks first: it goes on my own devices only, and who else has a task I made
 * is asked whether to keep it.
 */
export function DoneTaskCard({ task, myDeviceId, ownIds, asksOthers, series, onReopen, onEdit, onDelete }: {
  task: Task;
  myDeviceId: string;
  ownIds: Set<string>;
  /** I made it and somebody else has it: they are asked whether to keep it (6659u). */
  asksOthers: boolean;
  /** A day of a series: deleting takes all of it, and the question says so (6659s). */
  series?: boolean;
  onReopen?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  return (
    <div data-task-card="" className="bg-surface-2 rounded-2xl border border-line overflow-hidden">
      <div className="p-3">
        <div className="text-sm font-semibold truncate text-fg-muted">{task.title}</div>
        <TaskPersonLine task={task} myDeviceId={myDeviceId} ownIds={ownIds} dueDate={task.dueDate} />
        <TaskDoneByLine item={task} myDeviceId={myDeviceId} ownIds={ownIds} />
        {(onReopen || onEdit || onDelete) && (
          <div className="flex gap-2 mt-2">
            {onReopen && (
              <Button variant="secondary" size="sm" className="flex-1" onClick={onReopen}>{t("day.reopen")}</Button>
            )}
            {onEdit && (
              <Button variant="secondary" size="sm" className="w-11 px-0" aria-label={t("kreis.taskEditAria", { title: task.title })} onClick={onEdit}>
                <Pencil size={16} aria-hidden="true" />
              </Button>
            )}
            {onDelete && (
              <Button variant="danger" size="sm" className={onReopen ? "w-11 px-0" : "flex-1"} aria-label={t("kreis.taskDeleteAria", { title: task.title })} onClick={() => setAsking(true)}>
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>
      {onDelete && (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={t("kreis.taskDeleteTitle", { title: task.title })}
          description={asksOthers ? t("kreis.taskDeleteAsksOthers") : series ? `${t("day.taskDeleteFinalSeries")} ${t("kreis.taskDeleteForMe")}` : t("kreis.taskDeleteForMe")}
          confirmLabel={t("day.editorDelete")}
          cancelLabel={t("common.cancel")}
          variant="delete"
          onConfirm={onDelete}
        />
      )}
    </div>
  );
}

export interface GroupTaskEntry {
  /** The card's item: the task, or the occurrence of a series. */
  item: Task;
  done: boolean;
}

/** The card „Gruppen-Aufgaben" in the group window: open tasks only (4871). */
export function GroupTasksCard({ entries, atOnce, groupName, renderCard, onAdd, onSettings, newsMark }: {
  entries: GroupTaskEntry[];
  atOnce: number;
  groupName: string;
  renderCard: (item: Task) => ReactNode;
  onAdd?: () => void;
  onSettings: () => void;
  newsMark?: ReactNode;
}) {
  const { t } = useTranslation();
  const open = entries.filter((e) => !e.done);
  const title = t("kreis.areaGroupTasks");
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <SmallHead icon={ListTodo} label={title} />
          {newsMark}
        </span>
        <AreaSettingsButton area={title} groupName={groupName} onOpen={onSettings} />
      </div>
      {open.length > 0 ? (
        <FixedTaskList atOnce={atOnce} label={title}>
          {open.map((e) => renderCard(e.item))}
        </FixedTaskList>
      ) : (
        <p className="text-xs text-fg-muted">{t("kreis.tasksNoneOpen")}</p>
      )}
      {onAdd && (
        <AddEntryButton size="sm" label={t("kreis.childAddTaskShort")} ariaLabel={t("kreis.groupAddTaskAria", { name: groupName })} onClick={onAdd} />
      )}
    </div>
  );
}

/** One plain open card of an area page: tile, title, a line under it, the body. */
export function PageCard({ title, sub, tone, icon, children }: {
  title: string;
  sub?: string;
  tone: SectionTileTone;
  icon: typeof ListTodo;
  children: ReactNode;
}) {
  return (
    <section className="bg-surface rounded-2xl border border-line overflow-hidden" aria-label={title}>
      <div className="flex items-center gap-3 p-3">
        <SectionTile icon={icon} tone={tone} />
        <div className="flex-1 min-w-0">
          <h3 className="font-medium text-fg truncate">{title}</h3>
          {sub && <p className="text-xs text-fg-muted truncate">{sub}</p>}
        </div>
      </div>
      <div className="border-t border-line p-3">{children}</div>
    </section>
  );
}

/** „Ausblenden" — the card every area page carries. */
export function AreaHideCard({ area, onHide }: { area: string; onHide: () => void }) {
  const { t } = useTranslation();
  return (
    <PageCard title={t("kreis.areaHideCard")} tone="pink" icon={EyeOff}>
      <p className="text-xs text-fg-muted mb-2">{t("kreis.areaHideHint")}</p>
      <Button variant="secondary" block onClick={onHide}>
        <EyeOff size={16} aria-hidden="true" /> {t("kreis.areaHideButton", { area })}
      </Button>
    </PageCard>
  );
}

/** The page of an area other than the tasks: only „Ausblenden". */
export function AreaPage({ area, onHide }: { area: string; onHide: () => void }) {
  return (
    <div className="space-y-4 max-w-lg mx-auto">
      <AreaHideCard area={area} onHide={onHide} />
    </div>
  );
}

/** The stage pills „Keine · Nur meine · Alle". */
export function AlltagStagePills({ value, onChange, label }: { value: AlltagStage; onChange: (s: AlltagStage) => void; label: string }) {
  const { t } = useTranslation();
  return (
    <ChoicePills<AlltagStage>
      ariaLabel={label}
      value={value}
      onChange={onChange}
      options={[
        { value: "none", label: t("kreis.stageNone") },
        { value: "mine", label: t("kreis.stageMine") },
        { value: "all", label: t("kreis.stageAll") },
      ]}
    />
  );
}

/** A part of the group-tasks page: a plain card under a small head (4871). */
function PagePart({ label, head, children }: { label: string; head: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-surface rounded-2xl border border-line overflow-hidden" aria-label={label}>
      <div className="px-3 pt-2.5">{head}</div>
      <div className="px-3 pb-3 pt-2">{children}</div>
    </section>
  );
}

/**
 * 5310: one task under „Kommend" — the next round of a series, a one-off
 * from tomorrow on, or one waiting on a trigger (then without a day).
 */
export interface ComingTaskEntry {
  item: Task;
  /** The day it is due (YYYY-MM-DD); none for a waiting one. */
  day?: string;
  /** „Hängt von etwas ab" and not yet free: stands at the end with „Wartet auf: …". */
  waiting: boolean;
  /** For me (Für wen „Nur meine"). */
  mine: boolean;
}

const RANGE_LABEL_KEY: Record<ComingRange, string> = {
  all: "kreis.tasksRangeAll",
  w1: "kreis.tasksRangeWeek",
  w2: "kreis.tasksRangeTwoWeeks",
  m1: "kreis.tasksRangeMonth",
};

/**
 * 5310: the filter at the head of „Kommend" — the vault's icon-only face
 * (accent and a dot once Zeitraum or Für wen is not the default), a menu with
 * „Zeitraum", „Für wen" and the row „Sichtbare Aufgaben [n] [Alle]".
 */
function ComingFilterMenu({ filter, onChange }: { filter: ComingFilter; onChange: (patch: Partial<ComingFilter>) => void }) {
  const { t } = useTranslation();
  const active = filter.range !== "all" || filter.who !== "all";
  const all = filter.atOnce === "all";
  const actions: AppMenuAction[] = [
    {
      id: "range",
      label: t("kreis.tasksFilterRange"),
      submenu: (Object.keys(RANGE_LABEL_KEY) as ComingRange[]).map((r) => ({
        id: `range-${r}`,
        label: t(RANGE_LABEL_KEY[r]),
        active: filter.range === r,
        onClick: () => onChange({ range: r }),
      })),
    },
    {
      id: "who",
      label: t("kreis.tasksFilterWho"),
      separatorBefore: true,
      submenu: [
        { id: "who-all", label: t("kreis.stageAll"), active: filter.who === "all", onClick: () => onChange({ who: "all" }) },
        { id: "who-mine", label: t("kreis.stageMine"), active: filter.who === "mine", onClick: () => onChange({ who: "mine" }) },
      ],
    },
    {
      id: "show",
      label: t("kreis.tasksFilterShow"),
      separatorBefore: true,
      submenu: [{
        id: "show-count",
        label: t("kreis.tasksVisibleCount"),
        content: (
          <>
            <span className="text-sm font-medium text-fg flex-1 whitespace-nowrap">{t("kreis.tasksVisibleCount")}</span>
            <NumberField
              ariaLabel={t("kreis.tasksVisibleCount")}
              min={1}
              max={COMING_AT_ONCE_MAX}
              value={filter.atOnce === "all" ? null : filter.atOnce}
              // Typing a number turns „Alle" off; an empty or half entry changes nothing.
              onChange={(raw) => { if (raw != null && raw >= 1) onChange({ atOnce: Math.min(COMING_AT_ONCE_MAX, Math.round(raw)) }); }}
              className="w-20 shrink-0"
            />
            <button
              type="button"
              role="switch"
              aria-checked={all}
              onClick={() => onChange({ atOnce: all ? TASKS_AT_ONCE_DEFAULT : "all" })}
              className={choicePillClass(all)}
            >
              {t("kreis.tasksShowAll")}
            </button>
          </>
        ),
      }],
    },
  ];
  return (
    <AppMenu
      align="end"
      actions={actions}
      contentClassName="w-[340px] max-w-[calc(100vw-24px)]"
      trigger={
        <button type="button" className="shrink-0 -my-2.5 inline-flex items-center min-h-[44px] focus-visible:outline-none group">
          <span className="sr-only">{t("kreis.tasksFilterAria", { range: t(RANGE_LABEL_KEY[filter.range]) })}</span>
          <span
            className={cn(
              "relative inline-flex items-center gap-1 min-h-[36px] ps-2 pe-1.5 rounded-lg border text-sm font-semibold whitespace-nowrap group-focus-visible:ring-2 group-focus-visible:ring-accent",
              active ? "border-accent bg-accent-soft text-accent" : "border-line-strong bg-surface-2 text-fg group-hover:border-fg-muted",
            )}
          >
            <ListFilter size={17} aria-hidden="true" />
            <ChevronDown size={15} aria-hidden="true" />
            {active && <span className="absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full bg-accent border-2 border-background" aria-hidden="true" />}
          </span>
        </button>
      }
    />
  );
}

/**
 * The group-tasks page (4871): Offen, Kommend (5310), Erledigt (with „Alle
 * erledigten löschen"), and one card „Einstellungen": how many the group card
 * shows, the Alltag stage, hiding the card.
 *
 * 5310 (Aras, Fassung 4): „Offen" holds only what can or must be done now —
 * due today or earlier, or without a date, and not waiting on a trigger.
 * „Kommend" holds the rest, only to look at (no buttons): dated ones by day,
 * the waiting ones at the end; its filter cuts by span and person and sets
 * how high the list is.
 */
export function GroupTasksPage({ open, coming, done, deletable, today, atOnce, stage, comingFilter, groupName, renderCard, renderComing, renderDone, onAdd, onAtOnce, onStage, onComingFilter, onHide, onDeleteDone }: {
  open: Task[];
  coming: ComingTaskEntry[];
  done: Task[];
  /** 6659: those of `done` that „Alle erledigten löschen" takes. */
  deletable: Task[];
  today: string;
  atOnce: number;
  stage: AlltagStage;
  comingFilter: ComingFilter;
  groupName: string;
  renderCard: (item: Task) => ReactNode;
  /** A card under „Kommend": the one task card without buttons. */
  renderComing: (entry: ComingTaskEntry) => ReactNode;
  renderDone: (item: Task) => ReactNode;
  onAdd?: () => void;
  onAtOnce: (n: number) => void;
  onStage: (s: AlltagStage) => void;
  onComingFilter: (patch: Partial<ComingFilter>) => void;
  onHide: () => void;
  /** Deletes the `deletable` ones: mine for everybody, the others only here. */
  onDeleteDone: (items: Task[]) => void;
}) {
  const { t } = useTranslation();
  const [askingAll, setAskingAll] = useState(false);
  const shown = filterComing(coming, comingFilter, today);
  const openLabel = t("kreis.tasksPageOpen");
  const comingLabel = t("kreis.tasksPageComing");
  const doneLabel = t("kreis.tasksPageDone");
  const settingsLabel = t("common.settings");
  return (
    <div className="space-y-4 max-w-lg mx-auto">
      <PagePart label={openLabel} head={<SmallHead icon={ListTodo} label={openLabel} count={open.length} />}>
          {open.length > 0
            ? <div className="space-y-2">{open.map((item) => renderCard(item))}</div>
            : <p className="text-xs text-fg-muted">{t("kreis.tasksNoneOpen")}</p>}
          {onAdd && (
            <div className="mt-2">
              <AddEntryButton size="sm" label={t("kreis.childAddTaskShort")} ariaLabel={t("kreis.groupAddTaskAria", { name: groupName })} onClick={onAdd} />
            </div>
          )}
      </PagePart>
      <PagePart
        label={comingLabel}
        head={
          <div className="flex items-center justify-between gap-2">
            <SmallHead icon={CalendarDays} label={comingLabel} count={shown.length} showZero />
            <ComingFilterMenu filter={comingFilter} onChange={onComingFilter} />
          </div>
        }
      >
          {shown.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("kreis.tasksNoneComing")}</p>
          ) : comingFilter.atOnce === "all" ? (
            <div className="space-y-2">{shown.map((e) => renderComing(e))}</div>
          ) : (
            <FixedTaskList atOnce={comingFilter.atOnce} label={comingLabel}>
              {shown.map((e) => renderComing(e))}
            </FixedTaskList>
          )}
      </PagePart>
      <PagePart label={doneLabel} head={<SmallHead icon={CheckCircle2} label={doneLabel} count={done.length} />}>
          {done.length > 0 ? (
            <>
              <div className="space-y-2">{done.map((item) => renderDone(item))}</div>
              {deletable.length > 0 && (<>
              <Button variant="secondary" block className="mt-2" onClick={() => setAskingAll(true)}>
                <Trash2 size={16} aria-hidden="true" /> {t("kreis.tasksDeleteDone")}
              </Button>
              <ConfirmDialog
                open={askingAll}
                onOpenChange={setAskingAll}
                title={t("kreis.tasksDeleteDoneTitle", { count: deletable.length })}
                description={t("kreis.tasksDeleteDoneAsks")}
                confirmLabel={t("day.editorDelete")}
                cancelLabel={t("common.cancel")}
                variant="delete"
                onConfirm={() => onDeleteDone(deletable)}
              />
              </>)}
            </>
          ) : (
            <p className="text-xs text-fg-muted">{t("kreis.tasksNoneDone")}</p>
          )}
      </PagePart>
      <PagePart label={settingsLabel} head={<SmallHead icon={Settings} label={settingsLabel} />}>
          <p className="text-sm font-medium text-fg mb-2">{t("kreis.tasksVisibleInGroup")}</p>
          <ChoicePills<string>
            ariaLabel={t("kreis.tasksVisibleInGroup")}
            value={String(atOnce)}
            onChange={(v) => onAtOnce(Number(v))}
            options={TASKS_AT_ONCE.map((n) => ({ value: String(n), label: String(n) }))}
          />
          <div className="border-t border-line pt-3 mt-3">
            <p className="text-sm font-medium text-fg mb-2">{t("kreis.tasksShowInAlltag")}</p>
            <AlltagStagePills value={stage} onChange={onStage} label={t("kreis.tasksShowInAlltag")} />
          </div>
          <div className="border-t border-line pt-3 mt-3">
            <Button variant="secondary" block onClick={onHide}>
              <EyeOff size={16} aria-hidden="true" /> {t("kreis.areaHideButton", { area: t("kreis.areaTasks") })}
            </Button>
            <p className="text-xs text-fg-muted mt-2">{t("kreis.areaHideHint")}</p>
          </div>
      </PagePart>
    </div>
  );
}

// ── Group appointments (card 0.1.121, 4699) ─────────────────────────────────

/** One appointment of a group: its row, and whether it lies behind today. */
export interface GroupEventEntry {
  key: string;
  past: boolean;
  row: ReactNode;
}

/**
 * The card „Gruppen-Termine" in the group window (4699): the coming ones, no
 * count, a list as high as „Sichtbare Termine in der Gruppe", the rest
 * scrolls inside; no „N weitere Einträge" — the page behind the gear has all.
 */
export function GroupEventsCard({ entries, atOnce, groupName, onAdd, onSettings, newsMark }: {
  entries: GroupEventEntry[];
  atOnce: number;
  groupName: string;
  onAdd?: () => void;
  onSettings: () => void;
  newsMark?: ReactNode;
}) {
  const { t } = useTranslation();
  const coming = entries.filter((e) => !e.past);
  const title = t("kreis.areaGroupEvents");
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <SmallHead icon={CalendarDays} label={title} />
          {newsMark}
        </span>
        <AreaSettingsButton area={title} groupName={groupName} onOpen={onSettings} />
      </div>
      {coming.length > 0 ? (
        <FixedTaskList atOnce={atOnce} label={title}>
          {coming.map((e) => e.row)}
        </FixedTaskList>
      ) : (
        <p className="text-xs text-fg-muted">{t("kreis.eventsNoneComing")}</p>
      )}
      {onAdd && (
        <AddEntryButton size="sm" label={t("kreis.childAddEventShort")} ariaLabel={t("kreis.groupAddEventAria", { name: groupName })} onClick={onAdd} />
      )}
    </div>
  );
}

/**
 * The page „Termine · <Gruppe>" (4699), like the group-tasks page: Kommend
 * (with „+ Termin"), Vergangen, and one card „Einstellungen": how many the
 * group card shows, the Alltag stage, hiding the card.
 */
export function GroupEventsPage({ entries, atOnce, stage, groupName, onAdd, onAtOnce, onStage, onHide }: {
  entries: GroupEventEntry[];
  atOnce: number;
  stage: AlltagStage;
  groupName: string;
  onAdd?: () => void;
  onAtOnce: (n: number) => void;
  onStage: (s: AlltagStage) => void;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const coming = entries.filter((e) => !e.past);
  const past = entries.filter((e) => e.past);
  const comingLabel = t("kreis.eventsPageComing");
  const pastLabel = t("kreis.eventsPagePast");
  const settingsLabel = t("common.settings");
  return (
    <div className="space-y-4 max-w-lg mx-auto">
      <PagePart label={comingLabel} head={<SmallHead icon={CalendarDays} label={comingLabel} count={coming.length} />}>
        {coming.length > 0
          ? <div className="space-y-1">{coming.map((e) => e.row)}</div>
          : <p className="text-xs text-fg-muted">{t("kreis.eventsNoneComing")}</p>}
        {onAdd && (
          <div className="mt-2">
            <AddEntryButton size="sm" label={t("kreis.childAddEventShort")} ariaLabel={t("kreis.groupAddEventAria", { name: groupName })} onClick={onAdd} />
          </div>
        )}
      </PagePart>
      <PagePart label={pastLabel} head={<SmallHead icon={History} label={pastLabel} count={past.length} />}>
        {past.length > 0
          ? <div className="space-y-1">{past.map((e) => e.row)}</div>
          : <p className="text-xs text-fg-muted">{t("kreis.eventsNonePast")}</p>}
      </PagePart>
      <PagePart label={settingsLabel} head={<SmallHead icon={Settings} label={settingsLabel} />}>
        <p className="text-sm font-medium text-fg mb-2">{t("kreis.eventsVisibleInGroup")}</p>
        <ChoicePills<string>
          ariaLabel={t("kreis.eventsVisibleInGroup")}
          value={String(atOnce)}
          onChange={(v) => onAtOnce(Number(v))}
          options={TASKS_AT_ONCE.map((n) => ({ value: String(n), label: String(n) }))}
        />
        <div className="border-t border-line pt-3 mt-3">
          <p className="text-sm font-medium text-fg mb-2">{t("kreis.tasksShowInAlltag")}</p>
          <AlltagStagePills value={stage} onChange={onStage} label={t("kreis.tasksShowInAlltag")} />
        </div>
        <div className="border-t border-line pt-3 mt-3">
          <Button variant="secondary" block onClick={onHide}>
            <EyeOff size={16} aria-hidden="true" /> {t("kreis.areaHideButton", { area: t("kreis.areaEvents") })}
          </Button>
          <p className="text-xs text-fg-muted mt-2">{t("kreis.areaHideHint")}</p>
        </div>
      </PagePart>
    </div>
  );
}
