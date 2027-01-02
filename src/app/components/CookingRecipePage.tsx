import { useState } from "react";
import { CalendarPlus, Flame, Globe, Share2, Heart, Minus, Pencil, Play, Plus, Store, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import { ConfirmDialog } from "./ui/AppDialog";
import Button from "./Button";
import Badge from "./Badge";
import ContentLink from "./ContentLink";
import { CookingShareSheet } from "./CookingShare";
import { allergensOfIngredient } from "@/app/lib/allergens";
import { ingredientsByShop, kcalPerServing, MAX_SERVINGS, myAllergensIn, scaleAmount, servingsOf } from "@/app/lib/cooking";
import { isStocked, normalizeName } from "@/app/lib/shopping-list";
import type { CookingSettings } from "@/app/lib/cooking-settings";
import type { Recipe } from "@/app/types";
import { RecipeMediaRow, RecipeMediaViewer, RecipePicture, StepMediaRow, StepMinutes, useShownRecipeMedia, type ShownRecipeMedia } from "./CookingParts";
import { allergenName, mealName, sortName } from "@/app/lib/cooking-labels";

interface CookingRecipePageProps {
  recipe: Recipe;
  settings: CookingSettings;
  onBack: () => void;
  onToggleFavorite: () => void;
  /** „Jetzt kochen" with the persons the stepper stands at. */
  onCook: (persons: number) => void;
  /** Where the stepper starts — back from cooking mode it keeps the chosen persons. */
  initialPersons?: number;
  /** „In den Wochenplan". */
  onPlan: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

/**
 * A recipe as its own page (0.1.106): picture, marks, favourite, persons
 * stepper (amounts scale), ingredients by shop, steps, „Jetzt kochen",
 * „In den Wochenplan", and
 * „Bearbeiten" / „Löschen" sharing the last row.
 */
export default function CookingRecipePage({
  recipe, settings, onBack, onToggleFavorite, onCook, onPlan, onEdit, onDelete,
  onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialPersons,
}: CookingRecipePageProps) {
  const { t } = useTranslation();
  const base = servingsOf(recipe);
  const [persons, setPersons] = useState(() => initialPersons ?? base);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sharing, setSharing] = useState(false);
  const factor = persons / base;
  const meals = (recipe.meals ?? []).map((id) => settings.meals.find((m) => m.id === id)).filter((m) => !!m);
  const sorts = (recipe.sorts ?? []).map((id) => settings.sorts.find((s) => s.id === id)).filter((s) => !!s);
  const mine = myAllergensIn(recipe, settings.allergens);
  const kcal = settings.kcal ? kcalPerServing(recipe) : null;
  const groups = ingredientsByShop(recipe.ingredients ?? [], settings.shops);
  const steps = recipe.steps ?? [];
  const further = useShownRecipeMedia(recipe.media);
  const [viewing, setViewing] = useState<ShownRecipeMedia | null>(null);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={recipe.name}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-6 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-4">
          {recipe.photoVideo ? (
            <button
              type="button"
              aria-label={t("cooking.mediaVideoPlay")}
              onClick={() => setViewing({ id: recipe.photoVideo!, kind: "video" })}
              className="block w-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <RecipePicture recipe={recipe} className="w-full h-44 rounded-2xl" iconSize={30} />
            </button>
          ) : (
            <RecipePicture recipe={recipe} className="w-full h-44 rounded-2xl" iconSize={30} />
          )}
          <RecipeMediaRow items={further} tileClass="w-20 h-20 rounded-xl" t={t} onOpen={setViewing} />

          {(meals.length > 0 || sorts.length > 0 || kcal !== null || mine.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {meals.map((m) => <Badge key={m.id} tone="accent">{mealName(m, t)}</Badge>)}
              {sorts.map((s) => <Badge key={s.id} tone="neutral">{sortName(s, t)}</Badge>)}
              {kcal !== null && <Badge tone="amber" icon={Flame}>{t("cooking.kcalPerServing", { count: kcal })}</Badge>}
              {mine.length > 0 && <Badge tone="danger">{t("cooking.contains", { list: mine.map((a) => allergenName(a, t)).join(", ") })}</Badge>}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={recipe.favorite ? "soft" : "secondary"} aria-pressed={!!recipe.favorite} onClick={onToggleFavorite}>
              <Heart size={15} fill={recipe.favorite ? "currentColor" : "none"} aria-hidden="true" />
              {recipe.favorite ? t("cooking.favorite") : t("cooking.makeFavorite")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSharing(true)}>
              <Share2 size={15} aria-hidden="true" />
              {t("cooking.share.title")}
            </Button>
          </div>

          {recipe.source && (
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted">
              <Globe size={12} aria-hidden="true" />
              {t("cooking.sourceLine", { source: recipe.source.name })}
              {recipe.source.licence && <span>· {recipe.source.licence}</span>}
              {recipe.source.url && (
                <ContentLink
                  href={recipe.source.url}
                  className="inline-flex items-center min-h-[44px] px-1 text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                >
                  {t("cooking.sourceOpen")}
                </ContentLink>
              )}
            </p>
          )}

          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface ps-3 pe-1 py-1">
            <span className="flex-1 text-sm text-fg-muted">{t("cooking.persons")}</span>
            <Button variant="ghost" size="icon" aria-label={t("cooking.personsLess")} disabled={persons <= 1} onClick={() => setPersons((p) => Math.max(1, p - 1))}>
              <Minus size={16} aria-hidden="true" />
            </Button>
            <span className="min-w-[24px] text-center font-bold" aria-live="polite">{persons}</span>
            <Button variant="ghost" size="icon" aria-label={t("cooking.personsMore")} disabled={persons >= MAX_SERVINGS} onClick={() => setPersons((p) => Math.min(MAX_SERVINGS, p + 1))}>
              <Plus size={16} aria-hidden="true" />
            </Button>
          </div>

          <section className="space-y-2">
            <h2 className="text-xs font-semibold text-fg-muted">{t("cooking.ingredients")}</h2>
            {groups.length === 0 ? (
              <p className="text-sm text-fg-muted">{t("cooking.noIngredients")}</p>
            ) : (
              groups.map((g) => (
                <div key={g.shop || "any"} className="rounded-2xl border border-line bg-surface px-3 py-1">
                  <h3 className="flex items-center gap-1.5 pt-1.5 pb-1 text-xs font-semibold text-fg-muted">
                    <Store size={13} aria-hidden="true" />
                    {g.shop || t("cooking.shopAny")}
                  </h3>
                  <ul className="divide-y divide-line">
                    {g.ingredients.map((ing) => {
                      const own = allergensOfIngredient(ing.name).filter((a) => settings.allergens.includes(a));
                      return (
                        <li key={ing.id} className="flex items-center gap-2 py-2">
                          <span className="flex-1 min-w-0 text-sm text-fg">
                            {ing.name}
                            {isStocked(normalizeName(ing.name)) && <Badge tone="neutral" className="ms-1.5">{t("cooking.inStock")}</Badge>}
                            {own.map((a) => <Badge key={a} tone="danger" className="ms-1.5">{allergenName(a, t)}</Badge>)}
                            {ing.note && <span className="block text-xs text-fg-muted">{ing.note}</span>}
                          </span>
                          {settings.kcal && ing.kcal ? (
                            <span className="text-xs text-fg-muted">{t("cooking.kcal", { count: Math.round(ing.kcal * factor) })}</span>
                          ) : null}
                          {ing.amount && <span className="text-sm text-fg-muted">{scaleAmount(ing.amount, factor)}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-semibold text-fg-muted">{t("cooking.steps")}</h2>
            {steps.length === 0 ? (
              <p className="text-sm text-fg-muted">{t("cooking.noSteps")}</p>
            ) : (
              <ol className="rounded-2xl border border-line bg-surface px-3 divide-y divide-line">
                {steps.map((s, i) => (
                  <li key={i} className="flex gap-3 py-2.5 text-sm text-fg">
                    <span className="font-bold text-accent">{i + 1}</span>
                    <span className="flex-1 min-w-0">
                      {s}
                      <StepMinutes minutes={recipe.stepDetails?.[i]?.minutes} className="flex mt-1" />
                      <StepMediaRow refs={recipe.stepDetails?.[i]?.media} className="mt-2" onOpen={setViewing} />
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <Button block onClick={() => onCook(persons)}>
            <Play size={15} aria-hidden="true" />
            {t("cooking.cookNow")}
          </Button>
          <Button variant="secondary" block onClick={onPlan}>
            <CalendarPlus size={16} aria-hidden="true" />
            {t("cooking.week.addTitle")}
          </Button>

          <div className="button-row gap-2">
            <Button variant="secondary" className="flex-1" onClick={onEdit}>
              <Pencil size={15} aria-hidden="true" />
              {t("common.edit")}
            </Button>
            <Button variant="soft" tone="danger" className="flex-1" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={15} aria-hidden="true" />
              {t("cooking.delete")}
            </Button>
          </div>
        </div>
      </div>
      {viewing && <RecipeMediaViewer item={viewing} name={recipe.name} onClose={() => setViewing(null)} />}
      {sharing && <CookingShareSheet recipe={recipe} onClose={() => setSharing(false)} />}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("cooking.deleteConfirm", { name: recipe.name })}
        description={t("cooking.deleteBody")}
        confirmLabel={t("cooking.delete")}
        variant="delete"
        onConfirm={onDelete}
      />
    </div>
  );
}
