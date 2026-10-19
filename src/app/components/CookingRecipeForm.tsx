import { useRef, useState } from "react";
import { AlertTriangle, Globe, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle, FullScreenDialog } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import SelectField from "./SelectField";
import MultiSelect from "./MultiSelect";
import ChoicePills from "./ChoicePills";
import AddEntryButton from "./AddEntryButton";
import InlineError from "./InlineError";
import NoticeBox from "./NoticeBox";
import { showAppToast } from "@/app/lib/app-toast";
import { makeImagePreview } from "@/app/lib/media-preview";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { newIngredientId } from "@/app/lib/recipes";
import { servingsOf, stepsFromText } from "@/app/lib/cooking";
import { updateCookingSettings, type CookingSettings } from "@/app/lib/cooking-settings";
import type { Recipe, RecipeIngredient } from "@/app/types";
import type { ImportedRecipe } from "@/app/lib/recipe-import";
import { mealName, sortName } from "@/app/lib/cooking-labels";

/** What the form hands back — the recipe without its stamps. */
export type RecipeInput = Omit<Recipe, "id" | "createdAt" | "updatedAt">;

/** Longest edge of the stored recipe photo. Re-encoded on the device: no place, no camera data. */
const PHOTO_MAX_EDGE = 640;
const NEW_SHOP = "__new_shop__";
const SERVING_CHOICES = ["1", "2", "3", "4", "5", "6"];

interface CookingRecipeFormProps {
  recipe: Recipe | null;
  /** A new recipe read from a link or a collection — the form opens filled, the person checks it. */
  prefill?: ImportedRecipe & { uncertainIds?: string[] };
  settings: CookingSettings;
  onClose: () => void;
  /** `false` = the store refused it; the form stays open. */
  onSave: (input: RecipeInput) => boolean;
}

/**
 * „Neues Rezept" / „Rezept bearbeiten" (0.1.106): name, meals (several), sorts,
 * photo, persons, ingredients (name · shop with „+ Neuer Laden …" · amount ·
 * kcal when counting is on), steps one per line.
 */
export default function CookingRecipeForm({ recipe, prefill, settings, onClose, onSave }: CookingRecipeFormProps) {
  const { t } = useTranslation();
  const seed: Partial<Recipe> | undefined = recipe ?? prefill;
  const source = recipe?.source ?? prefill?.source;
  const [name, setName] = useState(seed?.name ?? "");
  const [nameError, setNameError] = useState<string | undefined>();
  const [meals, setMeals] = useState<string[]>(() => (seed?.meals ?? []).filter((id) => settings.meals.some((m) => m.id === id)));
  const [sorts, setSorts] = useState<string[]>(() => (seed?.sorts ?? []).filter((id) => settings.sorts.some((s) => s.id === id)));
  const [photo, setPhoto] = useState<string | undefined>(() => localImageSrc(recipe?.photo));
  const [photoBusy, setPhotoBusy] = useState(false);
  const [servings, setServings] = useState(() => String(recipe ? servingsOf(recipe) : prefill?.servings ?? 4));
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(() =>
    seed?.ingredients?.length ? seed.ingredients.map((i) => ({ ...i })) : [{ id: newIngredientId(), name: "" }],
  );
  const [stepsText, setStepsText] = useState(() => (seed?.steps ?? []).join("\n"));
  const [shopFor, setShopFor] = useState<string | null>(null);
  // „Von einem Foto": amounts read uncertainly stay marked until the person touches them.
  const [uncertain, setUncertain] = useState<Set<string>>(() => new Set(prefill?.uncertainIds ?? []));
  const [newShop, setNewShop] = useState("");
  const [shopError, setShopError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const patch = (id: string, change: Partial<RecipeIngredient>) =>
    setIngredients((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));

  const shopOptions = (current?: string) => {
    const list = [...settings.shops];
    // A shop written before „Meine Läden" knew it stays choosable on its recipe.
    if (current && !list.some((s) => s.toLocaleLowerCase() === current.toLocaleLowerCase())) list.push(current);
    return [
      { value: "", label: t("cooking.shopAny") },
      ...list.map((s) => ({ value: s, label: s })),
      { value: NEW_SHOP, label: t("cooking.shopNew") },
    ];
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      setPhoto(await makeImagePreview(file, PHOTO_MAX_EDGE));
    } catch {
      showAppToast({ type: "warning", text: t("cooking.photoFailed") });
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const addShop = () => {
    const n = newShop.trim();
    if (!n) return;
    const known = settings.shops.find((s) => s.toLocaleLowerCase() === n.toLocaleLowerCase());
    if (!known && !updateCookingSettings((s) => ({ ...s, shops: [...s.shops, n] }))) {
      setShopError(t("cooking.notSaved"));
      return;
    }
    if (shopFor) patch(shopFor, { store: known ?? n });
    setShopFor(null);
    setNewShop("");
    setShopError(null);
  };

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t("cooking.formNameMissing"));
      return;
    }
    const rows = ingredients
      .map((i) => ({
        id: i.id,
        name: i.name.trim(),
        ...(i.store?.trim() ? { store: i.store.trim() } : {}),
        ...(i.amount?.trim() ? { amount: i.amount.trim() } : {}),
        // kcal stay on the ingredient while counting is off — switching it on again shows them.
        ...(typeof i.kcal === "number" && i.kcal > 0 ? { kcal: i.kcal } : {}),
      }))
      .filter((i) => i.name);
    const input: RecipeInput = {
      name: trimmed,
      ingredients: rows,
      meals,
      sorts,
      servings: Number(servings) || 4,
      steps: stepsFromText(stepsText),
      favorite: !!recipe?.favorite,
      ...(photo ? { photo } : {}),
      ...(source ? { source } : {}),
    };
    onSave(input);
  };

  return (
    <FullScreenDialog open onClose={onClose} title={recipe ? t("cooking.formEditTitle") : t("cooking.formNewTitle")}>
      <div className="space-y-5 pb-4">
        {uncertain.size > 0 && (
          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t("cooking.formFromPhoto")}</NoticeBox>
        )}
        {source && (
          <p className="flex items-center gap-1.5 text-xs text-fg-muted">
            <Globe size={12} aria-hidden="true" />
            {t("cooking.formSource", { source: source.url ?? source.name })}
          </p>
        )}
        <TextField
          label={t("cooking.formName")}
          value={name}
          onChange={(v) => {
            setName(v);
            if (nameError && v.trim()) setNameError(undefined);
          }}
          placeholder={t("cooking.formNamePlaceholder")}
          error={nameError}
          required
        />

        {settings.meals.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-fg">
              {t("cooking.formMeals")} <span className="font-normal text-fg-muted">· {t("cooking.formMealsSeveral")}</span>
            </p>
            <MultiSelect
              form="list"
              ariaLabel={t("cooking.formMeals")}
              options={settings.meals.map((m) => ({ value: m.id, label: mealName(m, t) }))}
              value={meals}
              onChange={setMeals}
            />
          </div>
        )}

        {settings.sorts.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-fg">{t("cooking.formSorts")}</p>
            <MultiSelect
              form="list"
              ariaLabel={t("cooking.formSorts")}
              options={settings.sorts.map((s) => ({ value: s.id, label: sortName(s, t) }))}
              value={sorts}
              onChange={setSorts}
            />
          </div>
        )}
        <p className="text-xs text-fg-muted">{t("cooking.formMealsSortsWhere")}</p>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg">{t("cooking.formPhoto")}</p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void pickPhoto(e.target.files?.[0])}
          />
          {photo ? (
            <div className="relative">
              <img src={photo} alt="" className="w-full h-32 object-cover rounded-2xl" />
              <Button size="sm" variant="secondary" className="absolute bottom-2 end-2" onClick={() => setPhoto(undefined)}>
                {t("cooking.formPhotoRemove")}
              </Button>
            </div>
          ) : (
            <AddEntryButton label={t("cooking.formPhotoPick")} disabled={photoBusy} onClick={() => fileRef.current?.click()} />
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg">{t("cooking.persons")}</p>
          <ChoicePills
            ariaLabel={t("cooking.persons")}
            value={servings}
            onChange={setServings}
            options={(SERVING_CHOICES.includes(servings) ? SERVING_CHOICES : [...SERVING_CHOICES, servings]).map((v) => ({ value: v, label: v }))}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-fg">{t("cooking.ingredients")}</p>
          {ingredients.map((ing, idx) => (
            <div key={ing.id} className={`rounded-2xl border p-2 space-y-2 ${uncertain.has(ing.id) ? "border-warning bg-warning-soft" : "border-line bg-surface"}`}>
              <div className="flex items-center gap-1">
                <TextField
                  className="flex-1"
                  size="sm"
                  ariaLabel={t("cooking.formIngredientAria", { n: idx + 1 })}
                  value={ing.name}
                  onChange={(v) => patch(ing.id, { name: v })}
                  placeholder={t("cooking.formIngredientPlaceholder")}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("cooking.formIngredientRemove", { name: ing.name || t("cooking.formIngredientPlaceholder") })}
                  onClick={() => setIngredients((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== ing.id) : [{ id: newIngredientId(), name: "" }]))}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <SelectField<string>
                  size="sm"
                  ariaLabel={t("cooking.formShopAria")}
                  value={ing.store ?? ""}
                  options={shopOptions(ing.store)}
                  onChange={(v) => {
                    if (v === NEW_SHOP) {
                      setShopFor(ing.id);
                      setNewShop("");
                      setShopError(null);
                    } else patch(ing.id, { store: v || undefined });
                  }}
                />
                <TextField
                  size="sm"
                  ariaLabel={t("cooking.formAmountAria")}
                  value={ing.amount ?? ""}
                  onChange={(v) => {
                    patch(ing.id, { amount: v });
                    if (uncertain.has(ing.id)) setUncertain((u) => { const n = new Set(u); n.delete(ing.id); return n; });
                  }}
                  placeholder={t("cooking.formAmountPlaceholder")}
                  hint={uncertain.has(ing.id) ? t("cooking.formAmountCheck") : undefined}
                />
              </div>
              {settings.kcal && (
                <TextField
                  size="sm"
                  inputMode="numeric"
                  ariaLabel={t("cooking.formKcalAria")}
                  value={ing.kcal ? String(ing.kcal) : ""}
                  onChange={(v) => {
                    const n = parseInt(v.replace(/\D/g, ""), 10);
                    patch(ing.id, { kcal: Number.isFinite(n) && n > 0 ? n : undefined });
                  }}
                  placeholder={t("cooking.formKcalPlaceholder")}
                />
              )}
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setIngredients((rows) => [...rows, { id: newIngredientId(), name: "" }])}>
            <Plus size={14} aria-hidden="true" />
            {t("cooking.formIngredientAdd")}
          </Button>
        </div>

        <TextField
          form="multiline"
          rows={4}
          label={t("cooking.steps")}
          value={stepsText}
          onChange={setStepsText}
          placeholder={t("cooking.formStepsPlaceholder")}
        />

        <Button block onClick={save}>{recipe ? t("common.save") : t("cooking.formCreate")}</Button>
      </div>

      <CenteredDialog open={shopFor !== null} onClose={() => setShopFor(null)} layer="stacked" size="sm">
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold">{t("cooking.shopNewTitle")}</DialogTitle>
          <TextField
            label={t("cooking.formName")}
            value={newShop}
            onChange={setNewShop}
            placeholder={t("cooking.shopNewPlaceholder")}
            autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") addShop(); }}
          />
          <InlineError>{shopError}</InlineError>
          <Button block onClick={addShop} disabled={!newShop.trim()}>{t("cooking.shopNewCreate")}</Button>
        </div>
      </CenteredDialog>
    </FullScreenDialog>
  );
}
