/**
 * Kochbuch-Manager (5.61) — Verwaltungs-Bottom-Sheet für eigene Rezepte, geöffnet
 * aus dem Alltag-Plus-Dropdown. Gleiches Muster wie Geburtstage-/Termin-Anfragen-
 * Manager: `EntityManagerSheet` + `EntityManagerRow` (aufklappbarer Inline-Editor
 * + zweistufiger Papierkorb). CRUD läuft direkt gegen `recipes.ts`; der Manager
 * hört auf `aregoland-recipes-changed` und zieht Fern-Sync live nach.
 *
 * Rezept = Name + Zutaten. Eine Zutat ist vollständig im Rezept beschrieben:
 * Name (Pflicht), Laden (optional), Menge (optional, Freitext — keine Rechnerei).
 */

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Utensils, Trash2 } from "lucide-react";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import Button from "./Button";
import type { Recipe, RecipeIngredient } from "@/app/types";
import {
  loadRecipes,
  addRecipe,
  updateRecipe,
  removeRecipe,
  newIngredientId,
  RECIPES_CHANGED_EVENT,
} from "@/app/lib/recipes";

const INPUT_CLASS =
  "w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface border border-line text-fg placeholder:text-fg-muted text-sm focus:outline-none focus:ring-2 focus:ring-accent";

/**
 * Gemeinsames Formular fürs Anlegen UND Bearbeiten eines Rezepts. Name-Feld +
 * Zutaten-Zeilen (Name/Laden/Menge) mit „+ Zutat" und Zeilen-Papierkorb. Leere
 * Zutat-Zeilen (ohne Namen) werden beim Speichern verworfen.
 */
function RecipeForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Recipe;
  submitLabel: string;
  onSubmit: (name: string, ingredients: RecipeIngredient[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name ?? "");
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(() =>
    initial?.ingredients?.length
      ? initial.ingredients.map((i) => ({ ...i }))
      : [{ id: newIngredientId(), name: "" }],
  );

  const patchIngredient = (id: string, patch: Partial<RecipeIngredient>) =>
    setIngredients((rows) =>
      rows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );

  const addIngredientRow = () =>
    setIngredients((rows) => [...rows, { id: newIngredientId(), name: "" }]);

  const removeIngredientRow = (id: string) =>
    setIngredients((rows) => rows.filter((r) => r.id !== id));

  const canSave = name.trim().length > 0;

  const handleSave = () => {
    if (!canSave) return;
    const cleaned: RecipeIngredient[] = ingredients
      .map((i) => ({
        id: i.id,
        name: i.name.trim(),
        store: i.store?.trim() || undefined,
        amount: i.amount?.trim() || undefined,
      }))
      .filter((i) => i.name.length > 0);
    onSubmit(name.trim(), cleaned);
  };

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="text-xs text-fg-muted font-bold mb-1 block">
          {t("cookbook.nameLabel")}
        </span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("cookbook.namePlaceholder")}
          className={INPUT_CLASS}
          autoFocus={!initial}
        />
      </label>

      <div
        className="space-y-2"
        role="group"
        aria-label={t("cookbook.ingredientsLabel")}
      >
        <span className="text-xs text-fg-muted font-bold block">
          {t("cookbook.ingredientsLabel")}
        </span>
        {ingredients.map((ing) => (
          <div
            key={ing.id}
            className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-2"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={ing.name}
                onChange={(e) => patchIngredient(ing.id, { name: e.target.value })}
                placeholder={t("cookbook.ingredientNamePlaceholder")}
                className={`flex-1 min-w-0 ${INPUT_CLASS}`}
                aria-label={t("cookbook.ingredientNamePlaceholder")}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeIngredientRow(ing.id)}
                aria-label={t("cookbook.ingredientRemove")}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={ing.store ?? ""}
                onChange={(e) => patchIngredient(ing.id, { store: e.target.value })}
                placeholder={t("cookbook.ingredientStorePlaceholder")}
                className={`flex-1 min-w-0 ${INPUT_CLASS}`}
                aria-label={t("cookbook.ingredientStorePlaceholder")}
              />
              <input
                type="text"
                value={ing.amount ?? ""}
                onChange={(e) => patchIngredient(ing.id, { amount: e.target.value })}
                placeholder={t("cookbook.ingredientAmountPlaceholder")}
                className={`w-28 shrink-0 ${INPUT_CLASS}`}
                aria-label={t("cookbook.ingredientAmountPlaceholder")}
              />
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={addIngredientRow}
          className="w-full min-h-[44px] py-2 rounded-lg border border-dashed border-line text-fg-muted hover:text-fg text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          + {t("cookbook.ingredientAdd")}
        </button>
      </div>

      <div className="flex gap-2 pt-1">
        <Button type="button" variant="secondary" onClick={onCancel} className="flex-1">
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          onClick={handleSave}
          disabled={!canSave}
          className="flex-1"
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

export default function CookbookManager({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [recipes, setRecipes] = useState<Recipe[]>(loadRecipes);

  useEffect(() => {
    const refresh = () => setRecipes(loadRecipes());
    window.addEventListener(RECIPES_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(RECIPES_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const sorted = useMemo(
    () => [...recipes].sort((a, b) => a.name.localeCompare(b.name)),
    [recipes],
  );

  const renderPreview = (r: Recipe) => (
    <div className="flex items-center gap-2 min-w-0">
      <Utensils size={16} className="text-icon-amber shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold truncate">{r.name}</div>
        <div className="text-xs text-fg-muted truncate">
          {t("cookbook.ingredientCount", { count: r.ingredients?.length ?? 0 })}
        </div>
      </div>
    </div>
  );

  return (
    <EntityManagerSheet
      title={t("cookbook.title")}
      addLabel={t("cookbook.add")}
      hint={t("cookbook.hint")}
      renderAddForm={(close) => (
        <RecipeForm
          submitLabel={t("cookbook.addSubmit")}
          onSubmit={(name, ingredients) => {
            addRecipe({ name, ingredients });
            close();
          }}
          onCancel={close}
        />
      )}
      onClose={onClose}
    >
      {sorted.length === 0 ? (
        <p className="text-sm text-fg-muted py-6 text-center">
          {t("cookbook.empty")}
        </p>
      ) : (
        sorted.map((r) => (
          <EntityManagerRow
            key={r.id}
            preview={renderPreview(r)}
            onDelete={() => removeRecipe(r.id)}
            expandedContent={(close) => (
              <RecipeForm
                initial={r}
                submitLabel={t("common.save")}
                onSubmit={(name, ingredients) => {
                  updateRecipe(r.id, { name, ingredients });
                  close();
                }}
                onCancel={close}
              />
            )}
          />
        ))
      )}
    </EntityManagerSheet>
  );
}
