import { useMemo, useState } from "react";
import { Heart, Plus, Repeat, ShoppingCart, Trash2, Utensils } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { TFunction } from "@/i18n/lookup";
import { BottomSheet, ConfirmDialog, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import ChoicePills from "./ChoicePills";
import SelectField from "./SelectField";
import { showAppToast } from "@/app/lib/app-toast";
import { addMeal, mealDisplayName, removeMeal } from "@/app/lib/meal-plan";
import { weekDayIsos, copyPreviousWeekMeals } from "@/app/lib/week-plan";
import { loadPantry, pantryStateOf, reconcileFromMealPlan, todayIso } from "@/app/lib/shopping-list";
import { cookingShopsIngredients, loadDayLayout } from "@/app/lib/day-layout";
import { addDaysIso, kcalPerServing, shoppingEffect } from "@/app/lib/cooking";
import { dayLabel, mealName } from "@/app/lib/cooking-labels";
import type { CookingMeal, CookingSettings } from "@/app/lib/cooking-settings";
import type { MealPlanEntry, Recipe } from "@/app/types";

function stockedNames(): Set<string> {
  return new Set(loadPantry().filter((p) => pantryStateOf(p) === "full").map((p) => p.id));
}

/**
 * The message after planning: „„Linsensuppe“ am Fr, 16. · 4 Zutaten auf der Einkaufsliste, 1 im Vorrat."
 * Ends in one full stop — a day label („So, 25.") already carries its own.
 */
function plannedMessage(recipe: Recipe | null, title: string, date: string, t: TFunction): string {
  const head = date === todayIso()
    ? t("cooking.week.plannedToday", { name: title })
    : t("cooking.week.planned", { name: title, day: dayLabel(date, t) });
  if (!recipe || !cookingShopsIngredients()) return withFullStop(head);
  const fx = shoppingEffect([recipe], stockedNames());
  return withFullStop(`${head} · ${shopText(fx, t)}`);
}

function withFullStop(text: string): string {
  return text.endsWith(".") ? text : `${text}.`;
}

function shopText(fx: { onList: number; inStock: number }, t: TFunction): string {
  const list = t("cooking.week.onList", { count: fx.onList });
  return fx.inStock ? `${list}, ${t("cooking.week.inStock", { count: fx.inStock })}` : list;
}

/** The meal choice: pills while they fit, else the select field. */
function MealChoice({ meals, value, onChange, t }: { meals: CookingMeal[]; value: string; onChange: (v: string) => void; t: TFunction }) {
  const label = t("cooking.week.mealLabel");
  if (meals.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-fg">{label}</p>
      {/* Pills only while they fit one line on a phone (0.1.15); beyond that the select field (0.1.32). */}
      {meals.length <= 3 && meals.every((m) => mealName(m, t).length <= 12) ? (
        <ChoicePills ariaLabel={label} value={value} onChange={onChange} options={meals.map((m) => ({ value: m.id, label: mealName(m, t) }))} />
      ) : (
        <SelectField<string> ariaLabel={label} value={value} onChange={onChange} options={meals.map((m) => ({ value: m.id, label: mealName(m, t) }))} />
      )}
    </div>
  );
}

interface CookingWeekProps {
  recipes: Recipe[];
  meals: MealPlanEntry[];
  settings: CookingSettings;
  /** Weeks from the current one (0 = this week). */
  weekOffset: number;
  onOpenRecipe: (id: string) => void;
}

/**
 * The view „Wochenplan" (0.1.106): seven days, each with its meal chips, „+"
 * per day, „Letzte Woche übernehmen" and — with the Alltag option — „Zutaten
 * der Woche einkaufen". Its entries are Alltag's meal plan (`meal-plan.ts`).
 */
export function CookingWeek({ recipes, meals, settings, weekOffset, onOpenRecipe }: CookingWeekProps) {
  const { t } = useTranslation();
  const today = todayIso();
  const days = useMemo(() => weekDayIsos(addDaysIso(today, weekOffset * 7)), [today, weekOffset]);
  const [picking, setPicking] = useState<string | null>(null);
  const [entry, setEntry] = useState<MealPlanEntry | null>(null);
  const recipeOf = (m: MealPlanEntry) => (m.recipeId ? recipes.find((r) => r.id === m.recipeId) ?? null : null);
  const mealOf = (id?: string) => (id ? settings.meals.find((m) => m.id === id) : undefined);
  const shops = cookingShopsIngredients(loadDayLayout());

  const copyLast = () => {
    const n = copyPreviousWeekMeals(days[0]);
    showAppToast({ type: n ? "success" : "info", text: n ? t("cooking.week.copied", { count: n }) : t("cooking.week.copiedNone") });
  };

  const shopWeek = () => {
    reconcileFromMealPlan();
    const planned = meals
      .filter((m) => m.date >= today && days.includes(m.date))
      .map(recipeOf)
      .filter((r): r is Recipe => !!r);
    showAppToast({ type: "success", text: `${shopText(shoppingEffect(planned, stockedNames()), t)}.` });
  };

  return (
    <div className="space-y-3">
      <ul className="rounded-2xl border border-line bg-surface divide-y divide-line" aria-label={t("cooking.viewWeek")}>
        {days.map((iso) => {
          const dayMeals = meals.filter((m) => m.date === iso);
          const kcal = settings.kcal
            ? dayMeals.reduce((s, m) => { const r = recipeOf(m); return s + (r ? kcalPerServing(r) ?? 0 : 0); }, 0)
            : 0;
          const isToday = iso === today;
          const label = isToday ? `${t("cooking.today")} · ${dayLabel(iso, t, false)}` : dayLabel(iso, t);
          return (
            <li key={iso} className={`px-3 py-2 ${isToday ? "bg-accent-soft" : ""}`}>
              <div className="flex items-center gap-2">
                <h3 className="flex-1 text-sm font-semibold text-fg">{label}</h3>
                {kcal > 0 && <span className="text-xs text-fg-muted">{t("cooking.kcalApprox", { count: kcal })}</span>}
                <Button variant="ghost" size="icon" aria-label={t("cooking.week.addFor", { day: dayLabel(iso, t, false) })} onClick={() => setPicking(iso)}>
                  <Plus size={17} aria-hidden="true" />
                </Button>
              </div>
              {dayMeals.length === 0 ? (
                <p className="text-xs text-fg-muted pb-1">{t("cooking.week.nothing")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {dayMeals.map((m) => {
                    const meal = mealOf(m.meal);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setEntry(m)}
                        className={`inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${m.recipeId ? "border-line-strong bg-surface-2 text-fg" : "border-dashed border-line-strong text-fg"}`}
                      >
                        {meal && <span className="text-fg-muted">{mealName(meal, t)}:</span>}
                        {mealDisplayName(m, recipes)}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" block onClick={copyLast}>
        <Repeat size={15} aria-hidden="true" />
        {t("cooking.week.copyLast")}
      </Button>
      {shops && (
        <Button block onClick={shopWeek}>
          <ShoppingCart size={15} aria-hidden="true" />
          {t("cooking.week.shopWeek")}
        </Button>
      )}

      {picking && (
        <PickSheet
          day={picking}
          recipes={recipes}
          settings={settings}
          onClose={() => setPicking(null)}
        />
      )}
      {entry && (
        <EntrySheet
          entry={entry}
          title={mealDisplayName(entry, recipes)}
          meal={mealOf(entry.meal)}
          recipe={recipeOf(entry)}
          onOpenRecipe={(id) => { setEntry(null); onOpenRecipe(id); }}
          onClose={() => setEntry(null)}
        />
      )}
    </div>
  );
}

/** „Was gibt's?": the meal, then a fitting recipe or free text. */
function PickSheet({ day, recipes, settings, onClose }: { day: string; recipes: Recipe[]; settings: CookingSettings; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [meal, setMeal] = useState(settings.meals[0]?.id ?? "");
  const [free, setFree] = useState("");
  const sorted = [...recipes].sort((a, b) => a.name.localeCompare(b.name, i18n.language));
  const fitting = sorted.filter((r) => (r.meals ?? []).includes(meal));
  const others = sorted.filter((r) => !(r.meals ?? []).includes(meal));
  const mealObj = settings.meals.find((m) => m.id === meal);

  const plan = (recipe: Recipe | null, title: string) => {
    const created = addMeal({ date: day, title, ...(recipe ? { recipeId: recipe.id } : {}), ...(meal ? { meal } : {}) });
    if (!created) {
      showAppToast({ type: "danger", text: t("cooking.notSaved") });
      return;
    }
    showAppToast({ type: "success", text: plannedMessage(recipe, title, day, t) });
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-4">
        <div>
          <DialogTitle className="text-lg font-bold">{t("cooking.week.pickTitle")}</DialogTitle>
          <p className="text-xs text-fg-muted">{dayLabel(day, t)}</p>
        </div>
        <MealChoice meals={settings.meals} value={meal} onChange={setMeal} t={t} />
        {mealObj && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-fg-muted">{t("cooking.week.fitsTo", { meal: mealName(mealObj, t) })}</p>
            {fitting.length === 0 ? (
              <p className="text-sm text-fg-muted">{t("cooking.week.noneFor", { meal: mealName(mealObj, t) })}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {fitting.map((r) => (
                  <Button key={r.id} size="sm" variant="secondary" onClick={() => plan(r, r.name)}>
                    {r.favorite && <Heart size={12} fill="currentColor" aria-hidden="true" />}
                    {r.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
        {others.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-fg-muted">{mealObj ? t("cooking.week.otherRecipes") : t("cooking.viewRecipes")}</p>
            <div className="flex flex-wrap gap-1.5">
              {others.map((r) => (
                <Button key={r.id} size="sm" variant="ghost" className="border border-dashed border-line-strong" onClick={() => plan(r, r.name)}>
                  {r.name}
                </Button>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-end gap-1.5">
          <TextField
            className="flex-1"
            label={t("cooking.week.free")}
            value={free}
            onChange={setFree}
            placeholder={t("cooking.week.freePlaceholder")}
            onKeyDown={(e) => { if (e.key === "Enter" && free.trim()) plan(null, free.trim()); }}
          />
          <Button size="icon" aria-label={t("cooking.week.freeAdd")} disabled={!free.trim()} onClick={() => plan(null, free.trim())}>
            <Plus size={18} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/** A planned meal: open its recipe, or take it out of the plan (asks twice). */
function EntrySheet({ entry, title, meal, recipe, onOpenRecipe, onClose }: {
  entry: MealPlanEntry;
  title: string;
  meal?: CookingMeal;
  recipe: Recipe | null;
  onOpenRecipe: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <div>
          <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
          <p className="text-xs text-fg-muted">{dayLabel(entry.date, t)}{meal ? ` · ${mealName(meal, t)}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {recipe && (
            <Button variant="secondary" onClick={() => onOpenRecipe(recipe.id)}>
              <Utensils size={15} aria-hidden="true" />
              {t("cooking.week.openRecipe")}
            </Button>
          )}
          <Button variant="soft" tone="danger" onClick={() => setConfirm(true)}>
            <Trash2 size={15} aria-hidden="true" />
            {t("cooking.week.remove")}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("cooking.week.removeConfirm", { name: title })}
        confirmLabel={t("cooking.week.remove")}
        variant="delete"
        finalDescription={t("cooking.week.removeFinal")}
        finalLabel={t("cooking.week.removeYes")}
        onConfirm={() => {
          if (!removeMeal(entry.id)) showAppToast({ type: "danger", text: t("cooking.notSaved") });
          onClose();
        }}
      />
    </BottomSheet>
  );
}

/** „In den Wochenplan" from a recipe page: which day, as which meal. */
export function AddToWeekSheet({ recipe, settings, onClose }: { recipe: Recipe; settings: CookingSettings; onClose: () => void }) {
  const { t } = useTranslation();
  const today = todayIso();
  const [day, setDay] = useState(today);
  const own = settings.meals.filter((m) => (recipe.meals ?? []).includes(m.id));
  const [meal, setMeal] = useState((own[0] ?? settings.meals[0])?.id ?? "");
  const layout = loadDayLayout();
  const hint = t("cooking.week.addHint", { name: recipe.name })
    + (layout.cooking.use ? t("cooking.week.addHintAlltag") : "")
    + (cookingShopsIngredients(layout) ? t("cooking.week.addHintShop") : ".");
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i));
  const go = () => {
    const created = addMeal({ date: day, title: recipe.name, recipeId: recipe.id, ...(meal ? { meal } : {}) });
    if (!created) {
      showAppToast({ type: "danger", text: t("cooking.notSaved") });
      return;
    }
    showAppToast({ type: "success", text: plannedMessage(recipe, recipe.name, day, t) });
    onClose();
  };
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-4">
        <DialogTitle className="text-lg font-bold">{t("cooking.week.addTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{hint}</p>
        <SelectField<string>
          label={t("cooking.week.whichDay")}
          value={day}
          onChange={setDay}
          options={days.map((d) => ({ value: d, label: dayLabel(d, t) }))}
        />
        <MealChoice meals={settings.meals} value={meal} onChange={setMeal} t={t} />
        <Button block onClick={go}>{t("cooking.week.addGo")}</Button>
      </div>
    </BottomSheet>
  );
}
