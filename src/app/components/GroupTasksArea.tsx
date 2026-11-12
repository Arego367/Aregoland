import type { ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { CalendarDays, CheckCircle2, EyeOff, LayoutList, ListTodo, Settings } from "lucide-react";
import type { Task } from "@/app/types";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import SettingRow from "./SettingRow";
import SectionTile, { type SectionTileTone } from "./SectionTile";
import AddEntryButton from "./AddEntryButton";
import FixedTaskList from "./FixedTaskList";
import { TaskPersonLine } from "./TaskCardParts";
import { TASKS_AT_ONCE, type AlltagStage } from "@/app/lib/task-places";

/**
 * A group's tasks (card 0.1.119, 4698): the card „Gruppen-Aufgaben" in the
 * group window and its page behind the gear. Both draw the one task card
 * (`renderCard`, the Alltag's), a finished one with „Wieder öffnen".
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

/** A finished task: struck through, with „Wieder öffnen" for whoever may. */
export function DoneTaskCard({ task, myDeviceId, ownIds, onReopen }: {
  task: Task;
  myDeviceId: string;
  ownIds: Set<string>;
  onReopen?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div data-task-card="" className="bg-surface-2 rounded-2xl border border-line overflow-hidden">
      <div className="p-3">
        <div className="text-sm font-semibold truncate line-through text-fg-muted">{task.title}</div>
        <TaskPersonLine task={task} myDeviceId={myDeviceId} ownIds={ownIds} dueDate={task.dueDate} />
        {onReopen && (
          <div className="flex gap-2 mt-2">
            <Button variant="secondary" size="sm" className="flex-1" onClick={onReopen}>{t("day.reopen")}</Button>
          </div>
        )}
      </div>
    </div>
  );
}

export interface GroupTaskEntry {
  /** The card's item: the task, or the occurrence of a series. */
  item: Task;
  done: boolean;
}

/** The card „Gruppen-Aufgaben" in the group window. */
export function GroupTasksCard({ entries, atOnce, showDone, groupName, renderCard, renderDone, onAdd, onSettings, newsMark }: {
  entries: GroupTaskEntry[];
  atOnce: number;
  showDone: boolean;
  groupName: string;
  renderCard: (item: Task) => ReactNode;
  renderDone: (item: Task) => ReactNode;
  onAdd?: () => void;
  onSettings: () => void;
  newsMark?: ReactNode;
}) {
  const { t } = useTranslation();
  const open = entries.filter((e) => !e.done);
  const shown = showDone ? entries : open;
  const title = t("kreis.areaGroupTasks");
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <ListTodo size={13} aria-hidden="true" /> {title}
          </h4>
          {newsMark}
        </span>
        <AreaSettingsButton area={title} groupName={groupName} onOpen={onSettings} />
      </div>
      {entries.length > 0 && (
        <p className="text-xs text-fg-muted">{t("kreis.tasksCounter", { open: open.length, total: entries.length })}</p>
      )}
      {shown.length > 0 && (
        <FixedTaskList atOnce={atOnce} label={title}>
          {shown.map((e) => (e.done ? renderDone(e.item) : renderCard(e.item)))}
        </FixedTaskList>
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

/** The group-tasks page: Offen, Erledigt, Karte in der Gruppe, In meinem Alltag, Ausblenden. */
export function GroupTasksPage({ entries, atOnce, showDone, stage, groupName, renderCard, renderDone, onAdd, onAtOnce, onShowDone, onStage, onHide }: {
  entries: GroupTaskEntry[];
  atOnce: number;
  showDone: boolean;
  stage: AlltagStage;
  groupName: string;
  renderCard: (item: Task) => ReactNode;
  renderDone: (item: Task) => ReactNode;
  onAdd?: () => void;
  onAtOnce: (n: number) => void;
  onShowDone: (on: boolean) => void;
  onStage: (s: AlltagStage) => void;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const open = entries.filter((e) => !e.done);
  const done = entries.filter((e) => e.done);
  return (
    <div className="space-y-4 max-w-lg mx-auto">
      <PageCard title={t("kreis.tasksPageOpen")} sub={t("kreis.tasksPageCount", { count: open.length })} tone="blue" icon={ListTodo}>
        {open.length > 0 && <div className="space-y-2">{open.map((e) => renderCard(e.item))}</div>}
        {onAdd && (
          <div className={open.length > 0 ? "mt-2" : ""}>
            <AddEntryButton size="sm" label={t("kreis.childAddTaskShort")} ariaLabel={t("kreis.groupAddTaskAria", { name: groupName })} onClick={onAdd} />
          </div>
        )}
      </PageCard>
      <PageCard title={t("kreis.tasksPageDone")} sub={t("kreis.tasksPageCount", { count: done.length })} tone="green" icon={CheckCircle2}>
        {done.length > 0 && <div className="space-y-2">{done.map((e) => renderDone(e.item))}</div>}
      </PageCard>
      <PageCard title={t("kreis.tasksPageCardTitle")} tone="violet" icon={LayoutList}>
        <p className="text-xs text-fg-muted mb-2">{t("kreis.tasksPageCardHint")}</p>
        <p className="text-sm font-medium text-fg mb-2">{t("kreis.tasksAtOnce")}</p>
        <ChoicePills<string>
          ariaLabel={t("kreis.tasksAtOnce")}
          value={String(atOnce)}
          onChange={(v) => onAtOnce(Number(v))}
          options={TASKS_AT_ONCE.map((n) => ({ value: String(n), label: String(n) }))}
        />
        <div className="mt-3">
          <SettingRow title={t("kreis.tasksShowDone")} checked={showDone} onChange={onShowDone} />
        </div>
      </PageCard>
      <PageCard title={t("kreis.tasksInAlltag")} tone="teal" icon={CalendarDays}>
        <p className="text-xs text-fg-muted mb-2">{t("kreis.tasksInAlltagHint")}</p>
        <AlltagStagePills value={stage} onChange={onStage} label={t("kreis.tasksInAlltag")} />
      </PageCard>
      <AreaHideCard area={t("kreis.areaTasks")} onHide={onHide} />
    </div>
  );
}
