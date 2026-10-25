/**
 * Settings → Alltag: the four sections the Alltag rebuild brought (3240, 3300e).
 *
 *  - „Alltag-Ansicht" — every card of the Alltag view: Aus · Zu · Offen, and
 *    its place in the order (drag at the grip).
 *  - „Tage-Ansicht"   — how many days side by side, which weekdays, which
 *    hours, and the time blocks (moved here from the profile menu).
 *  - „Geburtstage"    — show them at all, the reminders that hold for every
 *    birthday, and the birthdays entered by hand (only name and date).
 *  - „Woche planen"   — whether „Neue Woche – kurz planen?" offers itself.
 *  - „Neue Aufgabe"   — which cards the page „Neue Aufgabe" shows, and their
 *    order (3694; drag at the grip).
 *
 * Each section is the body of one accordion section of `CalendarSettingsTab`;
 * the summary in its header comes from the `…Summary` hooks below (0.1.61).
 */

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Building2,
  Cake,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  GripVertical,
  ListChecks,
  Timer,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import type { CalendarBirthday, TimeBlock } from "@/app/types";
import Button from "../Button";
import AddEntryButton from "../AddEntryButton";
import ChoicePills from "../ChoicePills";
import MultiSelect from "../MultiSelect";
import NumberField from "../NumberField";
import SelectField from "../SelectField";
import SettingRow from "../SettingRow";
import TextField from "../TextField";
import Toggle from "../Toggle";
import { TASK_FORM_CARDS } from "../task-form-cards";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { SortableList, useSortableItem } from "@/app/components/ui/DragDrop";
import { AnimatePresence } from "@/app/components/ui/motion";
import { TimeBlockEditor } from "../TimeBlockEditor";
import {
  BIRTHDAY_REMINDER_MAX,
  BIRTHDAY_REMINDER_UNITS,
  DAY_LAYOUT_EVENT,
  loadDayLayout,
  moveDayCard,
  moveTaskFormCard,
  setDayCardState,
  setTaskFormCardShown,
  updateDayLayout,
  type BirthdayReminderRule,
  type BirthdayReminderUnit,
  type DayCardKey,
  type DayCardState,
  type DayLayout,
  type TaskFormCardKey,
} from "@/app/lib/day-layout";
import {
  DAYS_CONFIG_CHANGED_EVENT,
  loadDaysConfig,
  saveDaysConfig,
  type DaysConfig,
} from "@/app/lib/days-config";
import {
  loadTimeBlocks,
  persistTimeBlockList,
  TIME_BLOCKS_CHANGED_EVENT,
} from "@/app/lib/time-blocks-store";
import {
  addOwnBirthday,
  contactBirthdays,
  loadOwnBirthdays,
  removeOwnBirthday,
  subscribeBirthdaySources,
} from "@/app/lib/calendar-birthday-sources";
import { parseBirthdayDE } from "@/app/lib/calendar-birthdays";
import { isCookingMealBlock } from "@/app/lib/cooking-blocks";
import { openCooking } from "@/app/lib/cooking-nav";
import Badge from "../Badge";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { compactWeekdays } from "@/app/lib/weekday-summary";
import { PALETTE_TEXT_CLASS, toPaletteTone } from "@/app/lib/palette-color";

// ── Shared state hooks ───────────────────────────────────────────────────────

/** The stored layout, kept in step with every change (also from the other devices). */
export function useDayLayout(): DayLayout {
  const [layout, setLayout] = useState<DayLayout>(loadDayLayout);
  useEffect(() => {
    const refresh = () => setLayout(loadDayLayout());
    window.addEventListener(DAY_LAYOUT_EVENT, refresh);
    return () => window.removeEventListener(DAY_LAYOUT_EVENT, refresh);
  }, []);
  return layout;
}

function useDaysConfig(): DaysConfig {
  const [cfg, setCfg] = useState<DaysConfig>(loadDaysConfig);
  useEffect(() => {
    const refresh = () => setCfg(loadDaysConfig());
    window.addEventListener(DAYS_CONFIG_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(DAYS_CONFIG_CHANGED_EVENT, refresh);
  }, []);
  return cfg;
}

function useTimeBlocks(): TimeBlock[] {
  const [blocks, setBlocks] = useState<TimeBlock[]>(loadTimeBlocks);
  useEffect(() => {
    const refresh = () => setBlocks(loadTimeBlocks());
    window.addEventListener(TIME_BLOCKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(TIME_BLOCKS_CHANGED_EVENT, refresh);
  }, []);
  return blocks;
}

function useBirthdayCounts(): { fromContacts: number; own: CalendarBirthday[] } {
  const read = () => {
    const fromContacts = contactBirthdays();
    const covered = new Set(fromContacts.map((b) => b.contactId));
    // An old imported copy of a contact's birthday stands back behind the contact.
    const own = loadOwnBirthdays().filter((b) => !b.contactId || !covered.has(b.contactId));
    return { fromContacts: fromContacts.length, own };
  };
  const [state, setState] = useState(read);
  useEffect(() => subscribeBirthdaySources(() => setState(read())), []);
  return state;
}

/** Whether a linked child exists — only then the „Aufgaben für …" card is there at all. */
function useHasChildren(): { has: boolean; name: string | null } {
  const children = useMemo(() => loadLinkedChildren(), []);
  return { has: children.length > 0, name: children.length === 1 ? children[0].displayName : null };
}

// ── Alltag-Ansicht ───────────────────────────────────────────────────────────

const CARD_ICON: Record<DayCardKey, { icon: typeof CalendarDays; tone: string }> = {
  events: { icon: CalendarDays, tone: "text-icon-violet" },
  meals: { icon: Utensils, tone: "text-icon-amber" },
  fromSpaces: { icon: Building2, tone: "text-icon-teal" },
  children: { icon: Building2, tone: "text-icon-violet" },
  tasks: { icon: CheckSquare, tone: "text-accent" },
  lists: { icon: ListChecks, tone: "text-warning" },
};

function useCardName(): (key: DayCardKey) => string {
  const { t } = useTranslation();
  const child = useHasChildren();
  return (key) => {
    switch (key) {
      case "events": return t("day.eventsTitle");
      case "meals": return t("day.mealsTitle");
      case "fromSpaces": return t("day.fromSpacesTitle");
      case "children": return child.name ? t("day.fromSpacesChildTitle", { name: child.name }) : t("daySettings.childrenCard");
      case "tasks": return t("day.freestandingTasksTitle");
      case "lists": return t("day.listsTitle");
    }
  };
}

export function useDayLayoutSummary(): string {
  const { t } = useTranslation();
  const layout = useDayLayout();
  const child = useHasChildren();
  const keys = layout.order.filter((k) => k !== "children" || child.has);
  const on = keys.filter((k) => layout.cards[k] !== "off").length;
  return t("daySettings.layoutSummary", { on, total: keys.length });
}

export function DayLayoutSection() {
  const { t } = useTranslation();
  const layout = useDayLayout();
  const child = useHasChildren();
  const cardName = useCardName();
  // The children's card exists only for whoever has a linked child; it keeps
  // its place in the stored order all the same.
  const keys = layout.order.filter((k) => k !== "children" || child.has);
  const allOff = keys.every((k) => layout.cards[k] === "off");

  const handleReorder = (from: number, to: number) => {
    // Indices are those of the shown rows; map them back onto the stored order.
    const fromKey = keys[from];
    const toKey = keys[to];
    moveDayCard(layout.order.indexOf(fromKey), layout.order.indexOf(toKey));
  };

  return (
    <div className="p-3 space-y-3">
      <p className="text-xs text-fg-muted leading-relaxed">{t("daySettings.layoutDesc")}</p>
      <SortableList items={keys} onReorder={handleReorder} activation={{ distance: 5 }}>
        <div className="space-y-2">
          {keys.map((key) => (
            <DayCardRow
              key={key}
              cardKey={key}
              name={cardName(key)}
              state={layout.cards[key]}
            />
          ))}
        </div>
      </SortableList>
      {allOff && (
        <p className="text-xs text-warning">{t("daySettings.layoutAllOff")}</p>
      )}
    </div>
  );
}

function DayCardRow({ cardKey, name, state }: { cardKey: DayCardKey; name: string; state: DayCardState }) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(cardKey);
  const { icon: Icon, tone } = CARD_ICON[cardKey];
  const off = state === "off";
  return (
    <div
      ref={setNodeRef}
      style={{ transform, transition, opacity: isDragging ? 0.5 : 1 }}
      className="flex items-center gap-1 bg-surface-2 border border-line rounded-xl pe-2"
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("dragSort.handle", { name })}
        className="shrink-0 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg min-h-[44px] min-w-[40px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <span className={`flex-1 min-w-0 flex items-center gap-2 text-sm font-medium ${off ? "text-fg-muted" : "text-fg"}`}>
        <Icon size={17} aria-hidden="true" className={`shrink-0 ${off ? "text-fg-muted" : tone}`} />
        <span className="truncate">{name}</span>
      </span>
      <ChoicePills<DayCardState>
        ariaLabel={name}
        value={state}
        onChange={(next) => setDayCardState(cardKey, next)}
        className="shrink-0 w-[160px]"
        options={[
          { value: "off", label: t("daySettings.cardOff") },
          { value: "closed", label: t("daySettings.cardClosed") },
          { value: "open", label: t("daySettings.cardOpen") },
        ]}
      />
    </div>
  );
}

// ── Neue Aufgabe ─────────────────────────────────────────────────────────────

export function useTaskFormSummary(): string {
  const { t } = useTranslation();
  const { taskForm } = useDayLayout();
  const on = taskForm.order.filter((k) => taskForm.shown[k]).length;
  return t("daySettings.layoutSummary", { on, total: taskForm.order.length });
}

/**
 * Which cards the page „Neue Aufgabe" shows and in which order (3694). Built
 * like „Alltag-Ansicht": a grip, the card's glyph and name, a switch. Only
 * creating follows it — editing a task always shows every card.
 */
export function TaskFormSection() {
  const { t } = useTranslation();
  const { taskForm } = useDayLayout();
  const keys = taskForm.order;
  return (
    <div className="p-3 space-y-3">
      <p className="text-xs text-fg-muted leading-relaxed">{t("daySettings.taskFormDesc")}</p>
      <SortableList items={keys} onReorder={moveTaskFormCard} activation={{ distance: 5 }}>
        <div className="space-y-2">
          {keys.map((key) => (
            <TaskFormCardRow key={key} cardKey={key} shown={taskForm.shown[key]} />
          ))}
        </div>
      </SortableList>
    </div>
  );
}

function TaskFormCardRow({ cardKey, shown }: { cardKey: TaskFormCardKey; shown: boolean }) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(cardKey);
  const { icon: Icon, tone, nameKey } = TASK_FORM_CARDS[cardKey];
  const name = t(nameKey);
  return (
    <div
      ref={setNodeRef}
      style={{ transform, transition, opacity: isDragging ? 0.5 : 1 }}
      className="flex items-center gap-1 bg-surface-2 border border-line rounded-xl pe-3"
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("dragSort.handle", { name })}
        className="shrink-0 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg min-h-[44px] min-w-[40px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <span className={`flex-1 min-w-0 flex items-center gap-2 text-sm font-medium ${shown ? "text-fg" : "text-fg-muted"}`}>
        <Icon size={17} aria-hidden="true" className={`shrink-0 ${shown ? PALETTE_TEXT_CLASS[tone] : "text-fg-muted"}`} />
        <span className="truncate">{name}</span>
      </span>
      <Toggle checked={shown} onChange={(next) => setTaskFormCardShown(cardKey, next)} aria-label={name} />
    </div>
  );
}

// ── Tage-Ansicht ─────────────────────────────────────────────────────────────

export function useDaysViewSummary(): string {
  const { t } = useTranslation();
  const cfg = useDaysConfig();
  const blocks = useTimeBlocks();
  const short = t("calendar.weekdaysShort", { returnObjects: true }) as string[];
  return [
    t("calendar.daysCountSummary", { count: cfg.count }),
    compactWeekdays(cfg.selectedDays, short, t("calendar.daysEveryDay")),
    t("daySettings.blocksCount", { count: blocks.length }),
  ].join(" · ");
}

export function DaysViewSection() {
  const { t } = useTranslation();
  const cfg = useDaysConfig();
  const blocks = useTimeBlocks();
  const short = t("calendar.weekdaysShort", { returnObjects: true }) as string[];
  const full = t("calendar.weekdaysFull", { returnObjects: true }) as string[];
  const [editor, setEditor] = useState<null | { adding: boolean }>(null);

  const save = (next: DaysConfig) => saveDaysConfig(next);
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

  return (
    <div className="p-3 space-y-4">
      <p className="text-xs text-fg-muted leading-relaxed">{t("daySettings.daysDesc")}</p>

      <div>
        <p className="text-xs font-semibold text-fg-muted mb-1.5">{t("daySettings.daysCount")}</p>
        <ChoicePills
          ariaLabel={t("daySettings.daysCount")}
          value={String(cfg.count)}
          onChange={(v) => save({ ...cfg, count: Number(v) })}
          options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
        />
      </div>

      {/* Mindestens ein Tag muss stehen bleiben, sonst zeigte die Ansicht nichts. */}
      <div>
        <p className="text-xs font-semibold text-fg-muted mb-1.5">{t("calendar.daysWhich")}</p>
        <MultiSelect<number>
          ariaLabel={t("calendar.daysWhich")}
          form="pills"
          requireOne
          value={cfg.selectedDays}
          onChange={(selectedDays) => save({ ...cfg, selectedDays: [...selectedDays].sort((a, b) => a - b) })}
          options={full.map((name, i) => ({ value: i, label: name, shortLabel: short[i] }))}
          summary={compactWeekdays(cfg.selectedDays, short, t("calendar.daysEveryDay"))}
        />
      </div>

      <div>
        <p className="text-xs font-semibold text-fg-muted mb-1.5">{t("calendar.daysHours")}</p>
        <div className="flex items-center gap-2">
          <SelectField<number>
            ariaLabel={t("calendar.from")}
            value={cfg.startHour}
            onChange={(startHour) => save({ ...cfg, startHour, endHour: Math.max(startHour + 1, cfg.endHour) })}
            size="sm"
            className="flex-1 min-w-0"
            options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: hour(h) }))}
          />
          <span className="text-xs text-fg-muted" aria-hidden="true">–</span>
          <SelectField<number>
            ariaLabel={t("calendar.to")}
            value={cfg.endHour}
            onChange={(endHour) => save({ ...cfg, endHour, startHour: Math.min(endHour - 1, cfg.startHour) })}
            size="sm"
            className="flex-1 min-w-0"
            options={Array.from({ length: 24 }, (_, i) => i + 1).map((h) => ({ value: h, label: hour(h) }))}
          />
        </div>
        {(cfg.startHour !== 0 || cfg.endHour !== 24) && (
          <Button variant="ghost" size="sm" className="mt-1.5 -ms-3 text-accent" onClick={() => save({ ...cfg, startHour: 0, endHour: 24 })}>
            {t("calendar.daysHoursReset")}
          </Button>
        )}
      </div>

      {/* Zeitblöcke (3240aa): das Gerüst der Tage — sie stehen als Bänder in
          „Tage". Eine Zeile öffnet die Verwaltung (bearbeiten, ziehen,
          Urlaub, Nicht stören), der Knopf darunter legt gleich einen an. */}
      <div>
        <p className="text-xs font-semibold text-fg-muted">{t("calendar.timeBlocks")}</p>
        <p className="text-xs text-fg-muted leading-relaxed mt-0.5">{t("daySettings.blocksDesc")}</p>
        <div className="mt-2 space-y-1.5">
          {blocks.length === 0 && (
            <p className="text-sm text-fg-muted italic">{t("calendar.noTimeBlocks")}</p>
          )}
          {blocks.map((b, i) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setEditor({ adding: false })}
              className="w-full min-h-[44px] flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-2 border border-line text-start hover:border-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span className="text-xs text-fg-muted tabular-nums">{i + 1}.</span>
              <Timer size={16} aria-hidden="true" className={`shrink-0 ${b.color ? PALETTE_TEXT_CLASS[toPaletteTone(b.color)] : "text-fg-muted"}`} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-fg truncate">
                  {b.name}
                  {isCookingMealBlock(b) && <Badge tone="accent" className="ms-1.5">{t("daySettings.fromCooking")}</Badge>}
                </span>
                <span className="block text-xs text-fg-muted truncate">
                  {b.daysOfWeek.length === 0
                    ? t("calendar.substituteOnly")
                    : `${compactWeekdays(b.daysOfWeek, short, t("calendar.daysEveryDay"))} · ${b.startTime}–${b.endTime}`}
                </span>
              </span>
              <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-muted rtl-mirror" />
            </button>
          ))}
        </div>
        {blocks.some(isCookingMealBlock) && (
          <p className="text-xs text-fg-muted mt-2">{t("daySettings.fromCookingHint")}</p>
        )}
        <AddEntryButton className="mt-2" label={t("calendar.addTimeBlock")} onClick={() => setEditor({ adding: true })} />
      </div>

      <AnimatePresence>
        {editor && (
          <TimeBlockEditor
            blocks={blocks}
            onSave={(next) => { persistTimeBlockList(next); }}
            startAdding={editor.adding}
            onClose={() => setEditor(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Geburtstage ──────────────────────────────────────────────────────────────

export function useBirthdaysSummary(): string {
  const { t } = useTranslation();
  const layout = useDayLayout();
  const counts = useBirthdayCounts();
  if (!layout.birthdays.show) return t("daySettings.off");
  return t("daySettings.birthdaysSummary", { contacts: counts.fromContacts, own: counts.own.length });
}

function unitLabel(t: (k: string, o?: Record<string, unknown>) => string, unit: BirthdayReminderUnit, count: number): string {
  return t(`daySettings.unit_${unit}`, { count });
}

export function BirthdaysSection() {
  const { t, i18n } = useTranslation();
  const layout = useDayLayout();
  const counts = useBirthdayCounts();
  const rules = layout.birthdays.reminders;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CalendarBirthday | null>(null);

  const setRules = (next: BirthdayReminderRule[]) =>
    updateDayLayout((l) => ({ ...l, birthdays: { ...l.birthdays, reminders: next } }));

  const save = () => {
    if (!name.trim()) { setError(t("daySettings.birthdayNameMissing")); return; }
    const parsed = parseBirthdayDE(date.trim());
    if (!parsed) { setError(t("daySettings.birthdayDateInvalid")); return; }
    const mmdd = `${String(parsed.month).padStart(2, "0")}-${String(parsed.day).padStart(2, "0")}`;
    if (!addOwnBirthday({ name, date: mmdd, year: parsed.year })) { setError(t("daySettings.birthdaySaveFailed")); return; }
    setName(""); setDate(""); setError(null); setAdding(false);
  };

  const showDate = (bd: CalendarBirthday) => {
    const [mm, dd] = bd.date.split("-").map(Number);
    const d = new Date(2000, mm - 1, dd);
    if (bd.year) d.setFullYear(bd.year, mm - 1, dd);
    return d.toLocaleDateString(i18n.language, bd.year
      ? { day: "2-digit", month: "2-digit", year: "numeric" }
      : { day: "2-digit", month: "2-digit" });
  };

  return (
    <div className="p-3 space-y-4">
      <p className="text-xs text-fg-muted leading-relaxed">{t("daySettings.birthdaysDesc")}</p>

      <SettingRow
        title={t("daySettings.birthdaysShow")}
        description={t("daySettings.birthdaysShowHint")}
        checked={layout.birthdays.show}
        onChange={(show) => updateDayLayout((l) => ({ ...l, birthdays: { ...l.birthdays, show } }))}
      />

      <div>
        <p className="text-xs font-semibold text-fg-muted">{t("daySettings.remindersTitle")}</p>
        {rules.length === 0 && (
          <p className="text-sm text-fg-muted italic mt-1">{t("daySettings.remindersNone")}</p>
        )}
        <div className="mt-1.5 space-y-1.5">
          {rules.map((rule, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className="text-xs text-fg whitespace-nowrap">{t("daySettings.remindBefore")}</span>
              <NumberField
                value={rule.count}
                onChange={(v) => {
                  if (v === null || v < 1 || v > 99) return;
                  setRules(rules.map((r, j) => (j === i ? { ...r, count: Math.round(v) } : r)));
                }}
                ariaLabel={t("daySettings.remindCount")}
                min={1}
                max={99}
                maxLength={2}
                className="w-14 shrink-0"
              />
              <SelectField<BirthdayReminderUnit>
                ariaLabel={t("daySettings.remindUnit")}
                value={rule.unit}
                onChange={(unit) => setRules(rules.map((r, j) => (j === i ? { ...r, unit } : r)))}
                size="sm"
                className="flex-1 min-w-[5.5rem]"
                options={BIRTHDAY_REMINDER_UNITS.map((u) => ({ value: u, label: unitLabel(t, u, rule.count) }))}
              />
              <span className="text-xs text-fg whitespace-nowrap">{t("daySettings.remindAfter")}</span>
              <button
                type="button"
                onClick={() => setRules(rules.filter((_, j) => j !== i))}
                aria-label={t("daySettings.remindRemove")}
                className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        {rules.length < BIRTHDAY_REMINDER_MAX && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 -ms-3 text-accent"
            onClick={() => setRules([...rules, { count: 1, unit: "days" }])}
          >
            {t("daySettings.remindAdd")}
          </Button>
        )}
      </div>

      <div>
        <p className="text-xs font-semibold text-fg-muted">{t("daySettings.ownTitle")}</p>
        {counts.own.length === 0 && !adding && (
          <p className="text-sm text-fg-muted italic mt-1">{t("daySettings.ownNone")}</p>
        )}
        <div className="mt-1.5 space-y-1.5">
          {counts.own.map((bd) => (
            <div key={bd.id} className="flex items-center gap-2 ps-3 rounded-xl bg-surface-2 border border-line">
              <Cake size={15} aria-hidden="true" className="shrink-0 text-icon-pink" />
              <span className="flex-1 min-w-0 py-2">
                <span className="block text-sm font-medium text-fg truncate">{bd.name}</span>
                <span className="block text-xs text-fg-muted">{showDate(bd)}</span>
              </span>
              <button
                type="button"
                onClick={() => setRemoving(bd)}
                aria-label={t("daySettings.ownRemove", { name: bd.name })}
                className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        {adding ? (
          <div className="mt-2 p-3 rounded-xl border border-line bg-surface space-y-2">
            <TextField
              label={t("daySettings.ownName")}
              value={name}
              onChange={(v) => { setName(v); setError(null); }}
              placeholder={t("daySettings.ownNamePlaceholder")}
              autoFocus
            />
            <TextField
              label={t("daySettings.ownDate")}
              value={date}
              onChange={(v) => { setDate(v); setError(null); }}
              placeholder={t("daySettings.ownDatePlaceholder")}
              inputMode="numeric"
              error={error ?? undefined}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => { setAdding(false); setName(""); setDate(""); setError(null); }}>
                {t("common.cancel")}
              </Button>
              <Button size="sm" onClick={save}>
                {t("daySettings.ownSave")}
              </Button>
            </div>
          </div>
        ) : (
          <AddEntryButton className="mt-2" label={t("daySettings.ownAdd")} onClick={() => setAdding(true)} />
        )}
        <p className="text-xs text-fg-muted mt-2">{t("daySettings.contactsHint")}</p>
      </div>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={t("daySettings.ownRemoveTitle", { name: removing?.name ?? "" })}
        // 0.1.8: a delete question says „Löschen“ (stage 2 „Ja, löschen“);
        // `common.delete` reads „Entfernen“ (3200g, P47).
        confirmLabel={t("daySettings.ownRemoveConfirm")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        onConfirm={() => { if (removing) removeOwnBirthday(removing.id); setRemoving(null); }}
      />
    </div>
  );
}

// ── Woche planen ─────────────────────────────────────────────────────────────

export function useWeekPlanSummary(): string {
  const { t } = useTranslation();
  const layout = useDayLayout();
  return layout.weekPlan ? t("daySettings.on") : t("daySettings.off");
}

export function WeekPlanSection() {
  const { t } = useTranslation();
  const layout = useDayLayout();
  return (
    <div className="p-3">
      <SettingRow
        title={t("daySettings.weekPlanTitle")}
        description={t("daySettings.weekPlanHint")}
        checked={layout.weekPlan}
        onChange={(weekPlan) => updateDayLayout((l) => ({ ...l, weekPlan }))}
      />
    </div>
  );
}

// ── Kochen (0.1.106) ─────────────────────────────────────────────────────────

export function useCookingSummary(): string {
  const { t } = useTranslation();
  return useDayLayout().cooking.use ? t("daySettings.cookingOn") : t("daySettings.cookingOff");
}

/**
 * Einstellungen › Alltag › Kochen: Alltag uses Kochen only as an option.
 * „Kochen nutzen" makes the Essen card today's day of the Wochenplan; the two
 * below it only work while it is on.
 */
export function CookingSection() {
  const { t } = useTranslation();
  const { cooking } = useDayLayout();
  const set = (patch: Partial<typeof cooking>) => updateDayLayout((l) => ({ ...l, cooking: { ...l.cooking, ...patch } }));
  return (
    <div className="p-3 space-y-3">
      <SettingRow
        title={t("daySettings.cookingUse")}
        hint={t("daySettings.cookingUseHint")}
        checked={cooking.use}
        onChange={(use) => set({ use })}
      />
      {cooking.use && (
        <div className="ms-4 space-y-3">
          <SettingRow
            title={t("daySettings.cookingSuggest")}
            hint={t("daySettings.cookingSuggestHint")}
            checked={cooking.suggest}
            onChange={(suggest) => set({ suggest })}
          />
          <SettingRow
            title={t("daySettings.cookingShop")}
            hint={t("daySettings.cookingShopHint")}
            checked={cooking.shop}
            onChange={(shop) => set({ shop })}
          />
        </div>
      )}
      <Button variant="ghost" size="sm" className="ps-0 shrink whitespace-normal text-start" onClick={() => openCooking()}>
        <Utensils size={14} aria-hidden="true" />
        {t("daySettings.cookingSignpost")}
      </Button>
    </div>
  );
}
