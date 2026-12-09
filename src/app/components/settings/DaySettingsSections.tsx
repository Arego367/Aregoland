/**
 * Settings → Alltag: the rows of the groups the Alltag rebuild brought (3240,
 * 3300e; 4947f groups without accordion, card 0.1.5 Structure A).
 *
 *  - „Tagesansicht" — every card of the Alltag view: Aus · Zu · Offen, and
 *    its place in the order (drag at the grip).
 *  - „Wochenansicht"   — how many days side by side, which weekdays, which
 *    hours, the time blocks (moved here from the profile menu) and, as last
 *    row, whether „Neue Woche – kurz planen?" offers itself.
 *  - „Geburtstage"    — show them at all, the reminders that hold for every
 *    birthday, and the birthdays entered by hand (only name and date).
 *  - „Kochen"         — Alltag uses the tile only as an option.
 *  - „Aufgaben"       — how many tasks the card „Aufgaben" shows at once.
 *
 * Each export is the rows of one group of `CalendarSettingsTab` — they stand
 * inside its `Group` card, split by its divide-y, never in a card of their own.
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Building2,
  Cake,
  CalendarDays,
  Check,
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
import TextField from "../TextField";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { SortableList, useSortableItem } from "@/app/components/ui/DragDrop";
import { AnimatePresence } from "@/app/components/ui/motion";
import { TimeBlockEditor } from "../TimeBlockEditor";
import { Row, SwitchRow } from "./SettingsGroup";
import {
  BIRTHDAY_REMINDER_MAX,
  BIRTHDAY_REMINDER_UNITS,
  DAY_LAYOUT_EVENT,
  loadDayLayout,
  moveDayCard,
  setDayCardState,
  updateDayLayout,
  type BirthdayReminderRule,
  type BirthdayReminderUnit,
  type DayCardKey,
  type DayCardState,
  type DayLayout,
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
import { alltagTasksAtOnce, setAlltagTasksAtOnce, TASKS_AT_ONCE, TASK_PLACES_EVENT } from "@/app/lib/task-places";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { compactWeekdays } from "@/app/lib/weekday-summary";
import { PALETTE_TEXT_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import NoticeBox from "../NoticeBox";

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

// ── Tagesansicht ───────────────────────────────────────────────────────────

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

/** The rows of the group „Tagesansicht": one row per card, straight in the group card. */
export function DayLayoutRows() {
  const { t } = useTranslation();
  const layout = useDayLayout();
  const child = useHasChildren();
  const cardName = useCardName();
  // The children's card exists only for whoever has a linked child; it keeps
  // its place in the stored order all the same.
  // 4698: „Aus Häusern" is no card any more — house tasks stand in „Aufgaben".
  const keys = layout.order.filter((k) => k !== "fromSpaces" && (k !== "children" || child.has));
  const allOff = keys.every((k) => layout.cards[k] === "off");

  const handleReorder = (from: number, to: number) => {
    // Indices are those of the shown rows; map them back onto the stored order.
    const fromKey = keys[from];
    const toKey = keys[to];
    moveDayCard(layout.order.indexOf(fromKey), layout.order.indexOf(toKey));
  };

  return (
    <>
      <SortableList items={keys} onReorder={handleReorder} activation={{ distance: 5 }}>
        <div className="divide-y divide-line">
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
        <NoticeBox tone="accent" className="m-3">{t("daySettings.layoutAllOff")}</NoticeBox>
      )}
    </>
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
      className="flex items-center gap-1 pe-3 py-1 bg-surface"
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

// ── Eigene Aufgaben (4698, card 0.1.119) ──────────────────────────────────────

function useTasksAtOnce(): number {
  const [n, setN] = useState(alltagTasksAtOnce);
  useEffect(() => {
    const reload = () => setN(alltagTasksAtOnce());
    window.addEventListener(TASK_PLACES_EVENT, reload);
    return () => window.removeEventListener(TASK_PLACES_EVENT, reload);
  }, []);
  return n;
}

/** How many tasks the Alltag card „Aufgaben" shows at once; the rest scrolls inside it. */
export function OwnTasksRow() {
  const { t } = useTranslation();
  const n = useTasksAtOnce();
  return (
    <Row label={t("kreis.tasksAtOnce")}>
      <ChoicePills<string>
        ariaLabel={t("kreis.tasksAtOnce")}
        value={String(n)}
        onChange={(v) => setAlltagTasksAtOnce(Number(v))}
        options={TASKS_AT_ONCE.map((k) => ({ value: String(k), label: String(k) }))}
      />
    </Row>
  );
}

// ── Wochenansicht ─────────────────────────────────────────────────────────────

/** The rows of the group „Wochenansicht"; the last one is „Wochenplanung vorschlagen" (Aras Q859). */
/** The one app header's account menu (0.1.1) for a page opened from these rows (5812). */
export type RowsHeader = {
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
};

export function WeekViewRows({ header = {} }: { header?: RowsHeader } = {}) {
  const { t } = useTranslation();
  const cfg = useDaysConfig();
  const blocks = useTimeBlocks();
  const layout = useDayLayout();
  const short = t("calendar.weekdaysShort", { returnObjects: true }) as string[];
  const full = t("calendar.weekdaysFull", { returnObjects: true }) as string[];
  const [editor, setEditor] = useState<null | { adding: boolean }>(null);

  const save = (next: DaysConfig) => saveDaysConfig(next);
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

  return (
    <>
      <Row label={t("daySettings.daysCount")}>
        <ChoicePills
          ariaLabel={t("daySettings.daysCount")}
          value={String(cfg.count)}
          onChange={(v) => save({ ...cfg, count: Number(v) })}
          options={[1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: String(n) }))}
        />
      </Row>

      {/* Mindestens ein Tag muss stehen bleiben, sonst zeigte die Ansicht nichts. */}
      <Row label={t("daySettings.weekdays")}>
        <MultiSelect<number>
          ariaLabel={t("daySettings.weekdays")}
          form="pills"
          requireOne
          value={cfg.selectedDays}
          onChange={(selectedDays) => save({ ...cfg, selectedDays: [...selectedDays].sort((a, b) => a - b) })}
          options={full.map((name, i) => ({ value: i, label: name, shortLabel: short[i] }))}
          summary={compactWeekdays(cfg.selectedDays, short, t("calendar.daysEveryDay"))}
        />
      </Row>

      <Row label={t("calendar.daysHours")}>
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
          <Button variant="ghost" size="sm" className="-ms-3 text-accent" onClick={() => save({ ...cfg, startHour: 0, endHour: 24 })}>
            {t("calendar.daysHoursReset")}
          </Button>
        )}
      </Row>

      {/* Zeitblöcke (3240aa): das Gerüst der Tage — sie stehen als Bänder in
          „Tage". Eine Zeile öffnet die Verwaltung (bearbeiten, ziehen,
          Urlaub, Nicht stören), der Knopf darunter legt gleich einen an. */}
      <Row label={t("calendar.timeBlocks")}>
        <div className="space-y-1.5">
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
        <AddEntryButton label={t("calendar.addTimeBlock")} onClick={() => setEditor({ adding: true })} />
      </Row>

      {/* Woche planen (3300e): the nudge „Neue Woche – kurz planen?" on/off. */}
      <SwitchRow
        label={t("daySettings.weekPlanTitle")}
        checked={layout.weekPlan}
        onChange={(weekPlan) => updateDayLayout((l) => ({ ...l, weekPlan }))}
      />

      <AnimatePresence>
        {editor && (
          <TimeBlockEditor
            blocks={blocks}
            onSave={(next) => { persistTimeBlockList(next); }}
            startAdding={editor.adding}
            onClose={() => setEditor(null)}
            {...header}
          />
        )}
      </AnimatePresence>
    </>
  );
}

// ── Geburtstage ──────────────────────────────────────────────────────────────

function unitLabel(t: (k: string, o?: Record<string, unknown>) => string, unit: BirthdayReminderUnit, count: number): string {
  return t(`daySettings.unit_${unit}`, { count });
}

/** The rows of the group „Geburtstage"; the entry fields stand always open (4947f). */
export function BirthdaysRows() {
  const { t, i18n } = useTranslation();
  const layout = useDayLayout();
  const counts = useBirthdayCounts();
  const rules = layout.birthdays.reminders;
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
    setName(""); setDate(""); setError(null);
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
    <>
      <SwitchRow
        label={t("daySettings.birthdaysShow")}
        checked={layout.birthdays.show}
        onChange={(show) => updateDayLayout((l) => ({ ...l, birthdays: { ...l.birthdays, show } }))}
      />

      <Row label={t("daySettings.remindersTitle")}>
        {rules.length === 0 && (
          <p className="text-sm text-fg-muted italic">{t("daySettings.remindersNone")}</p>
        )}
        {rules.length > 0 && (
          <div className="space-y-1.5">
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
        )}
        {rules.length < BIRTHDAY_REMINDER_MAX && (
          <Button
            variant="ghost"
            size="sm"
            className="-ms-3 text-accent"
            onClick={() => setRules([...rules, { count: 1, unit: "days" }])}
          >
            {t("daySettings.remindAdd")}
          </Button>
        )}
      </Row>

      {/* Selbst eingetragen: the list, then name + date + tick always open —
          no „Geburtstag eintragen" button, no Abbrechen (4947f). */}
      <Row label={t("daySettings.ownTitle")}>
        {counts.own.length > 0 && (
          <div className="space-y-1.5">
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
        )}
        <TextField
          ariaLabel={t("daySettings.ownName")}
          value={name}
          onChange={(v) => { setName(v); setError(null); }}
          placeholder={t("daySettings.ownNamePlaceholder")}
        />
        <div className="flex items-start gap-2">
          <TextField
            className="flex-1 min-w-0"
            ariaLabel={t("daySettings.ownDate")}
            value={date}
            onChange={(v) => { setDate(v); setError(null); }}
            placeholder={t("daySettings.ownDatePlaceholder")}
            inputMode="numeric"
            error={error ?? undefined}
          />
          <Button size="icon" onClick={save} aria-label={t("daySettings.ownSave")}>
            <Check size={20} aria-hidden="true" />
          </Button>
        </div>
      </Row>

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
    </>
  );
}

// ── Kochen (0.1.106) ─────────────────────────────────────────────────────────

/**
 * Einstellungen › Alltag › Kochen: Alltag uses Kochen only as an option.
 * „Kochen nutzen" makes the Essen card today's day of the Wochenplan; the two
 * below it only work while it is on.
 */
export function CookingRows() {
  const { t } = useTranslation();
  const { cooking } = useDayLayout();
  const set = (patch: Partial<typeof cooking>) => updateDayLayout((l) => ({ ...l, cooking: { ...l.cooking, ...patch } }));
  return (
    <>
      <SwitchRow label={t("daySettings.cookingUse")} checked={cooking.use} onChange={(use) => set({ use })} />
      {cooking.use && (
        <>
          <SwitchRow label={t("daySettings.cookingSuggest")} checked={cooking.suggest} onChange={(suggest) => set({ suggest })} />
          <SwitchRow label={t("daySettings.cookingShop")} checked={cooking.shop} onChange={(shop) => set({ shop })} />
        </>
      )}
      <div className="px-3 py-1">
        <Button variant="ghost" size="sm" className="ps-0 shrink whitespace-normal text-start" onClick={() => openCooking()}>
          <Utensils size={14} aria-hidden="true" />
          {t("daySettings.cookingSignpost")}
        </Button>
      </div>
    </>
  );
}
