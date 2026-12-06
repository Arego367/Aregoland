/**
 * Wochenplan-Hilfe (5.63) — der kurze geführte Moment + der Impuls in der Kachel.
 *
 * Kein eigener Bereich, kein Planungs-Werkzeug: ein Impuls-Banner (`WeekPlanImpulse`)
 * oben in der Tagesansicht lädt einmal die Woche ein, Essen und Aufgaben locker
 * auf die sieben Tage zu legen. Der Dialog (`WeekPlanDialog`) fragt in drei
 * Schritten statt zu zeigen — Gerüst (Zeitblöcke) · Aufgaben (von unten); das
 * Essen plant der Wochenplan in Kochen (0.1.106), der Gerüst-Schritt weist dorthin.
 *
 * Weicher Plan: nichts ist Pflicht. Alles Angelegte bleibt erhalten, auch wenn
 * man mittendrin schließt. Eine eigene Seite (0.1.124, 5812). Bausteine nur aus dem Design-System (0.1): AppHeader, PageBar,
 * StatusCard, NoticeBox, SectionTile, Button. Kein Server (eiserne Regel) — Essen
 * und Aufgaben syncen nur zwischen den eigenen Geräten.
 */

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import SelectField from "./SelectField";
import { useTranslation } from "@/i18n/react";
import {
  CalendarRange,
  Utensils,
  ListChecks,
  Plus,
  Check,
  CalendarClock,
} from "lucide-react";
import type {
  TimeBlock,
  BlockTypeDef,
  Task,
} from "@/app/types";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import { PageBar } from "./PageBar";
import Button from "./Button";
import TextField from "./TextField";
import StatusCard from "./StatusCard";
import NoticeBox from "./NoticeBox";
import SectionTile from "./SectionTile";
import { addTask } from "@/app/lib/tasks";
import { getBlockTypeDef, blockTypeIconComponent } from "@/app/lib/block-types";
import { parseDate } from "@/app/lib/calendar-grid";
import { weekDayIsos, WEEK_PLAN_STEP_COUNT } from "@/app/lib/week-plan";
import { appLocale } from "@/app/lib/clock-format";
import { openCooking } from "@/app/lib/cooking-nav";
import { DAY_LAYOUT_EVENT, loadDayLayout, updateDayLayout } from "@/app/lib/day-layout";


// ── Impuls-Banner in der Alltag-Kachel ───────────────────────────────────────

/**
 * Der Wochen-Impuls: eine getönte Status-Karte oben in der Tagesansicht. „Los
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
  timeBlocks: TimeBlock[];
  blockTypeCatalog: BlockTypeDef[];
  /** The one app header's account menu (0.1.1) — a page of its own since 5812. */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
}

const STEP_COUNT = WEEK_PLAN_STEP_COUNT;
const noop = () => {};

export default function WeekPlanDialog({
  open,
  onClose,
  day,
  timeBlocks,
  blockTypeCatalog,
  onOpenProfile = noop,
  onOpenQRCode = noop,
  onOpenSettings = noop,
  onOpenHelp,
}: WeekPlanDialogProps) {
  const { t } = useTranslation();
  const [cookingUse, setCookingUse] = useState(() => loadDayLayout().cooking.use);
  useEffect(() => {
    const reload = () => setCookingUse(loadDayLayout().cooking.use);
    window.addEventListener(DAY_LAYOUT_EVENT, reload);
    return () => window.removeEventListener(DAY_LAYOUT_EVENT, reload);
  }, []);

  const weekDays = useMemo(() => weekDayIsos(day), [day]);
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

  const [step, setStep] = useState(0);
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
      setTaskTitle("");
      setTaskDay("");
      setTaskBlockId("");
      setCreatedTasks([]);
    }
  }

  const dayNum = (iso: string): number => parseDate(iso).getDate();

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


  if (!open) return null;

  // 5812 (0.1.124 „The page pattern"): „Woche planen" is a page of its own —
  // the one header (back closes), each step one card with its heading, the
  // step's actions fixed in the bottom bar: „Weiter" in step 0; „Zurück" above
  // „Fertig" in the last step. Before 5812 an AdaptiveSheet.
  const heading = (text: string) => (
    <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{text}</h3>
  );
  const card = "bg-surface rounded-2xl border border-line divide-y divide-line";
  return createPortal(
    <div className="inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges" data-week-plan-page="">
      <AppHeader
        title={t("day.weekPlanTitle")}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <section className="max-w-lg mx-auto">
          {heading(step === 0 ? t("day.weekPlanStepBlocks") : t("day.weekPlanTasksTitle"))}
          <div className={card}>
            {/* Kachel + Wochen-Spanne + Schritt-Punkte */}
            <div className="p-3 flex items-start gap-3">
              <SectionTile icon={step === 0 ? CalendarRange : ListChecks} tone="violet" />
              <div className="flex-1 min-w-0">
                <p className="text-xs text-fg-muted">{rangeLabel}</p>
                <div className="flex items-center gap-1.5 mt-2" aria-hidden="true">
                  {Array.from({ length: STEP_COUNT }, (_, i) => (
                    <span
                      key={i}
                      className={`h-2 rounded-full transition-all ${
                        i === step ? "w-6 bg-accent" : "w-2 bg-line"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* ── Schritt 0: Gerüst (Zeitblöcke) ── */}
            {step === 0 && (
              <>
                <p className="p-3 text-sm text-fg-muted leading-relaxed">{t("day.weekPlanIntro")}</p>
                <div className="p-3 space-y-3">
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
                  {/* Essen is planned in Kochen's Wochenplan (0.1.106) — this step points there. */}
                  <NoticeBox tone="info" icon={<Utensils size={16} aria-hidden="true" />}>
                    <span className="block">{t("day.weekPlanMealsInCooking")}</span>
                    {cookingUse ? (
                      <Button variant="ghost" size="sm" className="ps-0" onClick={() => { onClose(); openCooking({ view: "week" }); }}>
                        {t("day.weekPlanToWeek")}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" className="ps-0" onClick={() => updateDayLayout((l) => ({ ...l, cooking: { ...l.cooking, use: true } }))}>
                        {t("day.weekPlanCookingOn")}
                      </Button>
                    )}
                  </NoticeBox>
                </div>
              </>
            )}

            {/* ── Schritt 1: Aufgaben (von unten) ── */}
            {step === 1 && (
              <>
                <p className="p-3 text-sm text-fg-muted leading-relaxed">{t("day.weekPlanTasksHint")}</p>
                <form onSubmit={handleAddTask} className="p-3 space-y-2">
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
                  <div className="p-3 space-y-1">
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

                <div className="p-3">
                  <NoticeBox tone="info">{t("day.weekPlanSoftNote")}</NoticeBox>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
      {/* The bar (0.1.124): the main action — „Weiter", in the last step
          „Fertig" (the exit of a guided flow, 0.1.8 fourth case) — full width
          and last; „Zurück" stands above it. */}
      <PageBar>
        {step > 0 && (
          <Button variant="secondary" onClick={() => setStep((s) => s - 1)} block>
            {t("common.back")}
          </Button>
        )}
        {step < STEP_COUNT - 1 ? (
          <Button variant="primary" onClick={() => setStep((s) => s + 1)} block className="font-bold">
            {t("common.next")}
          </Button>
        ) : (
          <Button variant="primary" onClick={onClose} block className="font-bold">
            {t("day.weekPlanDone")}
          </Button>
        )}
      </PageBar>
    </div>,
    document.body,
  );
}
