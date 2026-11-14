import { Globe, Heart, ImageIcon } from "lucide-react";
import type { TFunction } from "@/i18n/lookup";
import type { Recipe } from "@/app/types";
import type { CookingSettings } from "@/app/lib/cooking-settings";
import { kcalPerServing, myAllergensIn } from "@/app/lib/cooking";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { allergenName } from "@/app/lib/cooking-labels";

/** The recipe as tile and row — shared by the Kochen screens (0.1.106). */

/** The second line of a recipe: „5 Zutaten · enthält Nüsse · 480 kcal". */
function RecipeMeta({ recipe, settings, t }: { recipe: Recipe; settings: CookingSettings; t: TFunction }) {
  const allergens = myAllergensIn(recipe, settings.allergens);
  const kcal = settings.kcal ? kcalPerServing(recipe) : null;
  return (
    <span className="block text-xs text-fg-muted truncate">
      {t("cooking.ingredientCount", { count: (recipe.ingredients ?? []).length })}
      {allergens.length > 0 && (
        <>
          {" · "}
          <span className="text-danger">{t("cooking.contains", { list: allergens.map((a) => allergenName(a, t)).join(", ") })}</span>
        </>
      )}
      {kcal !== null && ` · ${t("cooking.kcal", { count: kcal })}`}
      {recipe.source && (
        <>
          {" · "}
          <Globe size={10} className="inline align-[-1px]" aria-label={t("cooking.fromNet")} />
        </>
      )}
    </span>
  );
}

export function RecipePicture({ recipe, className, iconSize = 26 }: { recipe: Recipe; className?: string; iconSize?: number }) {
  // The photo arrives from the person's other devices too: only a picture the device holds goes into `src`.
  const src = localImageSrc(recipe.photo);
  return src ? (
    <img loading="lazy" decoding="async" src={src} alt="" className={`object-cover bg-surface-2 ${className ?? ""}`} />
  ) : (
    <span className={`flex items-center justify-center bg-surface-2 text-fg-muted ${className ?? ""}`} aria-hidden="true">
      <ImageIcon size={iconSize} />
    </span>
  );
}

function HeartButton({ recipe, onToggle, t, className }: { recipe: Recipe; onToggle: () => void; t: TFunction; className?: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={!!recipe.favorite}
      className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${recipe.favorite ? "text-danger" : "text-fg-muted"} ${className ?? ""}`}
    >
      <span className="sr-only">{t("cooking.favoriteAria", { name: recipe.name })}</span>
      <Heart size={18} fill={recipe.favorite ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}

interface RecipeItemProps {
  recipe: Recipe;
  settings: CookingSettings;
  t: TFunction;
  onOpen: () => void;
  onToggleFavorite: () => void;
  /** 4873o (0.1.120): this recipe stands open in the column to the right. */
  current?: boolean;
}

export function RecipeTile({ recipe, settings, t, onOpen, onToggleFavorite, current = false }: RecipeItemProps) {
  return (
    <li className={`relative rounded-2xl border overflow-hidden ${current ? "bg-surface-2 border-accent" : "bg-surface border-line"}`}>
      <button type="button" onClick={onOpen} aria-current={current ? "true" : undefined} className="block w-full text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-2xl">
        <RecipePicture recipe={recipe} className="w-full aspect-[4/3]" />
        <span className="block px-2.5 py-2 pe-10">
          <span className="block text-sm font-semibold text-fg truncate">{recipe.name}</span>
          <RecipeMeta recipe={recipe} settings={settings} t={t} />
        </span>
      </button>
      <HeartButton recipe={recipe} onToggle={onToggleFavorite} t={t} className="absolute top-1 end-1 bg-surface/80" />
    </li>
  );
}

export function RecipeRow({ recipe, settings, t, onOpen, onToggleFavorite, current = false }: RecipeItemProps) {
  return (
    <li className={`flex items-center gap-1 rounded-2xl border ps-2 ${current ? "bg-surface-2 border-accent" : "bg-surface border-line"}`}>
      <button type="button" onClick={onOpen} aria-current={current ? "true" : undefined} className="flex-1 min-w-0 flex items-center gap-3 py-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl">
        <RecipePicture recipe={recipe} className="w-11 h-11 rounded-lg shrink-0" iconSize={16} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-fg truncate">{recipe.name}</span>
          <RecipeMeta recipe={recipe} settings={settings} t={t} />
        </span>
      </button>
      <HeartButton recipe={recipe} onToggle={onToggleFavorite} t={t} />
    </li>
  );
}
