/**
 * Wochenplan-Hilfe (5.63) — der kurze geführte Moment + der Impuls in der Kachel.
 *
 * Kein eigener Bereich, kein Planungs-Werkzeug: ein Impuls-Banner (`WeekPlanImpulse`)
 * oben in der Alltag-Ansicht lädt einmal die Woche ein, Essen und Aufgaben locker
 * auf die sieben Tage zu legen. Der Dialog (`WeekPlanDialog`) fragt in drei
 * Schritten statt zu zeigen — Gerüst (Zeitblöcke) · Essen (von oben) · Aufgaben
 * (von unten) — und schreibt direkt in Essensplan (5.61) und Aufgaben (5.34).
 *
 * Weicher Plan: nichts ist Pflicht. Alles Angelegte bleibt erhalten, auch wenn
 * man mittendrin schließt. Bausteine nur aus dem Design-System (0.1): AdaptiveSheet,
 * StatusCard, NoticeBox, SectionTile, Button. Kein Server (eiserne Regel) — Essen
 * und Aufgaben syncen nur zwischen den eigenen Geräten.
 */

import { useMemo, useState } from "react";
import SelectField from "./SelectField";
import { useTranslation } from "@/i18n/react";
import {
  CalendarRange,
  Utensils,
  ListChecks,
  Plus,
  X,
  Check,
  CalendarClock,
  Repeat,
} from "lucide-react";
import type {
  MealPlanEntry,
  Recipe,
  TimeBlock,
  BlockTypeDef,
  Task,
} from "@/app/types";
import { AdaptiveSheet } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import StatusCard from "./StatusCard";
import NoticeBox from "./NoticeBox";
import SectionTile from "./SectionTile";
import { addMeal, mealDisplayName } from "@/app/lib/meal-plan";
import { findRecipeByName } from "@/app/lib/recipes";
import { addTask } from "@/app/lib/tasks";
import { getBlockTypeDef, blockTypeIconComponent } from "@/app/lib/block-types";
import { parseDate } from "@/app/lib/calendar-grid";
import { weekDayIsos, copyPreviousWeekMeals } from "@/app/lib/week-plan";
import { showAppToast } from "@/app/lib/app-toast";
import { appLocale } from "@/app/lib/clock-format";


// ── Impuls-Banner in der Alltag-Kachel ───────────────────────────────────────

/**
 * Der Wochen-Impuls: eine getönte Status-Karte oben in der Alltag-Ansicht. „Los
 * geht's" öffnet den Dialog, „Später" legt ihn bis nächste Woche weg — beide
 * merken die Woche als behandelt (das erledigt der Aufrufer, DayView).
 */
export function WeekPlanImpulse({
  onStart,
  onLater,
}: {
  onStart: () => void;
  onLater: () => void;
}) {
  const { t } = useTranslation();
  return (
    <StatusCard
      tone="accent"
      icon={<CalendarRange size={20} aria-hidden="true" />}
      title={t("day.weekPlanImpulseTitle")}
      description={t("day.weekPlanImpulseBody")}
      action={
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="sm" onClick={onStart}>
            {t("day.weekPlanStart")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onLater}>
            {t("day.weekPlanLater")}
          </Button>
        </div>
      }
    />
  );
}

// ── Der geführte Dialog ──────────────────────────────────────────────────────

interface WeekPlanDialogProps {
  open: boolean;
  onClose: () => void;
  /** Irgendein Tag der Zielwoche (die Woche wird daraus abgeleitet). */
  day: string;
  /** Echtes Heute (ISO) — markiert „heute" im Tage-Streifen. */
  todayIso: string;
  /** Voller Essensplan (alle Tage) — für die Wochen-Übersicht. */
  allMeals: MealPlanEntry[];
  recipes: Recipe[];
  timeBlocks: TimeBlock[];
  blockTypeCatalog: BlockTypeDef[];
}

const STEP_COUNT = 3;

export default function WeekPlanDialog({
  open,
  onClose,
  day,
  todayIso,
  allMeals,
  recipes,
  timeBlocks,
  blockTypeCatalog,
}: WeekPlanDialogProps) {
  const { t } = useTranslation();

  const weekDays = useMemo(() => weekDayIsos(day), [day]);
  const mealBlocks = useMemo(
    () => timeBlocks.filter((b) => b.blockType === "meal"),
    [timeBlocks],
  );
  const weekdaysShort = useMemo(
    () => t("calendar.weekdaysShort", { returnObjects: true }) as string[],
    [t],
  );
  // Wochen-Spanne in der App-Sprache (0.1.84): `formatRange` fasst gleichen
  // Monat/gleiches Jahr selbst zusammen („13.–19. Juli 2026", „Jul 13 – 19, 2026").
  // `useTranslation` rendert bei einem Sprachwechsel neu, `locale` ändert sich
  // mit — die Spanne rechnet dann neu.
  const locale = appLocale();
  const rangeLabel = useMemo(() => {
    const s = parseDate(weekDays[0]);
    const e = parseDate(weekDays[6]);
    const fmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" });
    try {
      return fmt.formatRange(s, e);
    } catch {
      return `${fmt.format(s)} – ${fmt.format(e)}`;
    }
  }, [weekDays, locale]);

  // Essen je Wochentag (aus dem vollen Plan gefiltert).
  const mealsByDay = useMemo(() => {
    const map = new Map<string, MealPlanEntry[]>();
    for (const iso of weekDays) map.set(iso, []);
    for (const m of allMeals) {
      const bucket = map.get(m.date);
      if (bucket) bucket.push(m);
    }
    return map;
  }, [allMeals, weekDays]);

  const [step, setStep] = useState(0);
  // Essen-Schritt: gewählter Tag (Default = heute, falls in dieser Woche, sonst Montag).
  const initialMealIdx = Math.max(0, weekDays.indexOf(todayIso));
  const [mealDayIdx, setMealDayIdx] = useState(initialMealIdx);
  const [mealName, setMealName] = useState("");
  const [mealSlot, setMealSlot] = useState("");
  // Aufgaben-Schritt.
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDay, setTaskDay] = useState(""); // "" = ohne Tag
  const [taskBlockId, setTaskBlockId] = useState("");
  const [createdTasks, setCreatedTasks] = useState<Task[]>([]);

  // Der Dialog bleibt eingehängt (DayView steuert nur `open`). Jedes Öffnen ist ein
  // neuer geführter Moment: Schritt 0, Tag = heute/Montag der (evtl. anderen) Woche,
  // leere Felder, keine „Gerade angelegt"-Liste der letzten Woche. Zurückgesetzt
  // wird WÄHREND des Renderns beim Wechsel zu `open` — so blitzt der alte Stand
  // nicht für einen Frame auf (wie ein Effekt es täte).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStep(0);
      setMealDayIdx(initialMealIdx);
      setMealName("");
      setMealSlot("");
      setTaskTitle("");
      setTaskDay("");
      setTaskBlockId("");
      setCreatedTasks([]);
    }
  }

  const dayNum = (iso: string): number => parseDate(iso).getDate();

  const handleCopyLast = () => {
    const n = copyPreviousWeekMeals(day);
    showAppToast({
      text: n > 0 ? t("day.weekPlanCopyDone", { count: n }) : t("day.weekPlanCopyEmpty"),
      type: n > 0 ? "success" : "info",
    });
  };

  // Kochbuch-Rezepte als Vorschläge (0.1.37). Die Herkunft steht als leise
  // Zweitzeile daneben, damit erkennbar ist, woher der Vorschlag kommt.
  const mealSuggestions = useMemo(
    () => recipes.map((r) => ({ value: r.name, hint: t("cookbook.title") })),
    [recipes, t],
  );

  const handleAddMeal = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = mealName.trim();
    if (!trimmed) return;
    const matched = findRecipeByName(recipes, trimmed);
    const created = addMeal({
      date: weekDays[mealDayIdx],
      title: matched ? matched.name : trimmed,
      recipeId: matched?.id,
      timeBlockId: mealSlot || undefined,
    });
    // Nicht abgelegt (Speicher voll): die Eingabe stehen lassen — der
    // Speicher-Hinweis der Alltag-Ansicht sagt, warum.
    if (!created) return;
    setMealName("");
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = taskTitle.trim();
    if (!trimmed) return;
    const created = addTask({
      title: trimmed,
      dueDate: taskDay || undefined,
      timeBlockId: taskBlockId || undefined,
    });
    setCreatedTasks((prev) => [created, ...prev]);
    setTaskTitle("");
  };

  const selectedMeals = mealsByDay.get(weekDays[mealDayIdx]) ?? [];

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      ariaLabel={t("day.weekPlanTitle")}
    >
      <div className="space-y-4">
        {/* Kopf: Kachel + Titel + Wochen-Spanne + Schließen */}
        <header className="flex items-start gap-3">
          <SectionTile icon={CalendarRange} tone="violet" />
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-bold text-fg">{t("day.weekPlanTitle")}</h2>
            <p className="text-xs text-fg-muted mt-0.5">{rangeLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="shrink-0 min-h-[44px] min-w-[44px] -me-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        {/* Schritt-Punkte */}
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: STEP_COUNT }, (_, i) => (
            <span
              key={i}
              className={`h-2 rounded-full transition-all ${
                i === step ? "w-6 bg-accent" : "w-2 bg-line"
              }`}
            />
          ))}
        </div>

        {/* ── Schritt 0: Gerüst (Zeitblöcke) ── */}
        {step === 0 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <CalendarRange size={18} className="text-accent" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-fg">{t("day.weekPlanStepBlocks")}</h3>
            </div>
            <p className="text-sm text-fg-muted leading-relaxed">{t("day.weekPlanIntro")}</p>
            {timeBlocks.length === 0 ? (
              <NoticeBox tone="accent" icon={<CalendarClock size={16} />}>
                {t("day.weekPlanBlocksNone")}
              </NoticeBox>
            ) : (
              <StatusCard
                tone="accent"
                icon={<Check size={20} aria-hidden="true" />}
                title={t("day.weekPlanBlocksHave", { count: timeBlocks.length })}
                description={t("day.weekPlanBlocksHaveDesc")}
              />
            )}
          </div>
        )}

        {/* ── Schritt 1: Essen (von oben) ── */}
        {step === 1 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Utensils size={18} className="text-accent" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-fg">{t("day.weekPlanMealsTitle")}</h3>
            </div>
            <p className="text-sm text-fg-muted leading-relaxed">{t("day.weekPlanMealsHint")}</p>

            <Button variant="secondary" size="sm" block onClick={handleCopyLast}>
              <Repeat size={16} aria-hidden="true" />
              {t("day.weekPlanCopyLast")}
            </Button>

            {/* Tage-Streifen */}
            <div className="grid grid-cols-7 gap-1">
              {weekDays.map((iso, i) => {
                const count = (mealsByDay.get(iso) ?? []).length;
                const selected = i === mealDayIdx;
                const isToday = iso === todayIso;
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${weekdaysShort[i]} ${dayNum(iso)}.${count > 0 ? ` — ${t("day.weekPlanMealsPlanned", { count })}` : ""}`}
                    onClick={() => setMealDayIdx(i)}
                    className={`flex flex-col items-center gap-0.5 min-h-[52px] py-1.5 rounded-lg text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      selected
                        ? "bg-accent-soft text-accent ring-1 ring-accent"
                        : "bg-surface-2 text-fg-muted hover:brightness-110"
                    }`}
                  >
                    <span className="font-medium">{weekdaysShort[i]}</span>
                    <span className={`text-sm ${isToday ? "font-bold" : ""}`}>{dayNum(iso)}</span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${count > 0 ? "bg-current" : "bg-transparent"}`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>

            {/* Essen des gewählten Tages */}
            <div className="space-y-1" aria-live="polite">
              {selectedMeals.length === 0 ? (
                <p className="text-sm text-fg-muted italic px-1 py-1">
                  {t("day.weekPlanMealsEmptyDay")}
                </p>
              ) : (
                selectedMeals.map((m) => {
                  const slot = m.timeBlockId
                    ? timeBlocks.find((b) => b.id === m.timeBlockId)
                    : undefined;
                  return (
                    <div
                      key={m.id}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-2 text-sm text-fg"
                    >
                      <Utensils size={14} className="shrink-0 text-icon-amber" aria-hidden="true" />
                      <span className="flex-1 min-w-0 truncate">{mealDisplayName(m, recipes)}</span>
                      {slot && (
                        <span className="shrink-0 text-xs text-fg-muted">{slot.name}</span>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Anlege-Form für den gewählten Tag */}
            <form onSubmit={handleAddMeal} className="space-y-2">
              <div className="flex gap-2">
                {/* Vorschläge aus dem Kochbuch (0.1.37): getippt wird frei,
                    die Liste bietet nur an. */}
                <TextField
                  value={mealName}
                  onChange={setMealName}
                  suggestions={mealSuggestions}
                  placeholder={t("day.mealPlaceholder")}
                  ariaLabel={t("day.weekPlanMealAddFor", { day: `${weekdaysShort[mealDayIdx]} ${dayNum(weekDays[mealDayIdx])}.` })}
                  className="flex-1 min-w-0"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="icon"
                  disabled={!mealName.trim()}
                  aria-label={t("day.mealAdd")}
                  className="shrink-0"
                >
                  <Plus size={18} aria-hidden="true" />
                </Button>
              </div>
              {mealBlocks.length > 0 && (
                <SelectField
                  value={mealSlot}
                  onChange={setMealSlot}
                  ariaLabel={t("day.mealSlotLabel")}
                  options={[
                    { value: "", label: t("day.mealSlotNone") },
                    ...mealBlocks.map((b) => ({ value: b.id, label: b.name })),
                  ]}
                />
              )}
            </form>
          </div>
        )}

        {/* ── Schritt 2: Aufgaben (von unten) ── */}
        {step === 2 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ListChecks size={18} className="text-accent" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-fg">{t("day.weekPlanTasksTitle")}</h3>
            </div>
            <p className="text-sm text-fg-muted leading-relaxed">{t("day.weekPlanTasksHint")}</p>

            <form onSubmit={handleAddTask} className="space-y-2">
              <div className="flex gap-2">
                <TextField
                  value={taskTitle}
                  onChange={setTaskTitle}
                  placeholder={t("day.weekPlanTaskPlaceholder")}
                  ariaLabel={t("day.weekPlanTaskPlaceholder")}
                  className="flex-1 min-w-0"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="icon"
                  disabled={!taskTitle.trim()}
                  aria-label={t("day.weekPlanTaskAdd")}
                  className="shrink-0"
                >
                  <Plus size={18} aria-hidden="true" />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <SelectField
                  value={taskDay}
                  onChange={setTaskDay}
                  ariaLabel={t("day.weekPlanTaskDayLabel")}
                  options={[
                    { value: "", label: t("day.weekPlanTaskDayNone") },
                    ...weekDays.map((iso, i) => ({
                      value: iso,
                      label: `${weekdaysShort[i]} ${dayNum(iso)}.`,
                    })),
                  ]}
                />
                {timeBlocks.length > 0 && (
                  <SelectField
                    value={taskBlockId}
                    onChange={setTaskBlockId}
                    ariaLabel={t("day.weekPlanTaskBlockLabel")}
                    options={[
                      { value: "", label: t("day.weekPlanTaskBlockNone") },
                      ...timeBlocks.map((b) => ({
                        value: b.id,
                        label: `${b.name} · ${b.startTime}–${b.endTime}`,
                      })),
                    ]}
                  />
                )}
              </div>
            </form>

            {createdTasks.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-fg-muted px-1">
                  {t("day.weekPlanTasksAdded")}
                </p>
                {createdTasks.map((tk) => {
                  const block = tk.timeBlockId
                    ? timeBlocks.find((b) => b.id === tk.timeBlockId)
                    : undefined;
                  const BlockIcon = block
                    ? blockTypeIconComponent(getBlockTypeDef(block.blockType, blockTypeCatalog).icon)
                    : null;
                  return (
                    <div
                      key={tk.id}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-2 text-sm text-fg"
                    >
                      <Check size={14} className="shrink-0 text-icon-green" aria-hidden="true" />
                      <span className="flex-1 min-w-0 truncate">{tk.title}</span>
                      {BlockIcon && block && (
                        <span className="shrink-0 inline-flex items-center gap-1 text-xs text-fg-muted">
                          <BlockIcon size={12} aria-hidden="true" />
                          {block.name}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <NoticeBox tone="info">{t("day.weekPlanSoftNote")}</NoticeBox>
          </div>
        )}

        {/* Navigation. „Fertig" tritt im letzten Schritt an die Stelle von „Weiter"
            und bleibt in DIESER Zeile — es ist der Ausgang eines geführten Ablaufs
            (0.1.8, vierter Fall), kein eigener Fuß-Knopf unter der Anlege-Form.
            Als solcher stünde er in Konkurrenz zum Anlegen darüber — genau der
            Fehler aus dem Zeitblock-Editor (5.10). */}
        <div className="flex gap-2 pt-1">
          {step > 0 && (
            <Button variant="secondary" onClick={() => setStep((s) => s - 1)} className="flex-1">
              {t("common.back")}
            </Button>
          )}
          {step < STEP_COUNT - 1 ? (
            <Button variant="primary" onClick={() => setStep((s) => s + 1)} className="flex-1">
              {t("common.next")}
            </Button>
          ) : (
            <Button variant="primary" onClick={onClose} className="flex-1">
              {t("day.weekPlanDone")}
            </Button>
          )}
        </div>
      </div>
    </AdaptiveSheet>
  );
}
