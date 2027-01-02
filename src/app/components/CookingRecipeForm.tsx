import { useEffect, useRef, useState } from "react";
import { saveStopped } from "./refusal-in-view";
import { Camera, Clock, Globe, Image as ImageIcon, Play, Plus, Trash2, Video, X } from "lucide-react";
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
import { makeImagePreview, makeVideoPreview } from "@/app/lib/media-preview";
import { stripMediaMetadata } from "@/app/lib/media-metadata";
import { deleteRecipeMedia, getRecipeMediaPicture, newRecipeMediaId, putRecipeMedia, type RecipeMedia, type RecipeMediaKind } from "@/app/lib/recipe-media";
import AppMenu from "./AppMenu";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { newIngredientId } from "@/app/lib/recipes";
import { joinAmount, RECIPE_UNIT_KEYS, servingsOf, splitAmount } from "@/app/lib/cooking";
import { updateCookingSettings, type CookingSettings } from "@/app/lib/cooking-settings";
import type { Recipe, RecipeIngredient, RecipeMediaRef, RecipeStepDetail } from "@/app/types";
import type { ImportedRecipe } from "@/app/lib/recipe-import";
import { mealName, sortName } from "@/app/lib/cooking-labels";

/** What the form hands back — the recipe without its stamps. */
export type RecipeInput = Omit<Recipe, "id" | "createdAt" | "updatedAt">;

/** Longest edge of the stored recipe photo. Re-encoded on the device: no place, no camera data. */
const PHOTO_MAX_EDGE = 640;
const NEW_SHOP = "__new_shop__";
const NEW_UNIT = "__new_unit__";
/** The small dashed buttons under a step („Zeit", „Foto oder Video"). */
const STEP_CHIP =
  "inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50";
/** Units whose short sign gets its word in the list („g" · Gramm); „Prise" or „Dose" say it themselves. */
const UNITS_WITH_LONG_NAME = new Set<string>(["g", "kg", "ml", "l", "tsp", "tbsp"]);
const SERVING_CHOICES = ["1", "2", "3", "4", "5", "6"];

/** One ingredient row while editing: the amount split into number and unit (5262). */
type IngredientRow = RecipeIngredient & { number: string; unit: string };

/**
 * One photo or video while editing (5262j). `id` = its id in the device's
 * store (set for every item but a title photo that lives in the record);
 * `pending` = picked now, stored only when the recipe is saved.
 */
interface MediaItem {
  key: string;
  kind: RecipeMediaKind;
  picture?: string;
  id?: string;
  pending?: RecipeMedia;
  /** The title item as the record carries it (`photo`, `photoVideo`). */
  fromRecord?: boolean;
}

/** Where a pick goes: the recipe's „Fotos und Videos", or a step's id. */
type MediaTarget = "recipe" | { step: string };

/** One step while editing; `timeOpen` = the minutes field shows although still empty. */
interface StepRow {
  id: string;
  text: string;
  minutes: string;
  timeOpen: boolean;
  media: MediaItem[];
  /** Media ids of this step not (yet) found on this device — kept as they are on saving. */
  away: RecipeMediaRef[];
}

const emptyStep = (): StepRow => ({ id: newIngredientId(), text: "", minutes: "", timeOpen: false, media: [], away: [] });

/** Resolve media ids against this device's store: found ones as tiles, the rest kept untouched. */
async function resolveMedia(refs: readonly RecipeMediaRef[]): Promise<{ items: MediaItem[]; away: RecipeMediaRef[] }> {
  const items: MediaItem[] = [];
  const away: RecipeMediaRef[] = [];
  for (const ref of refs) {
    const found = await getRecipeMediaPicture(ref.id).catch(() => null);
    if (found) items.push({ key: ref.id, id: ref.id, kind: found.kind, ...(found.picture ? { picture: found.picture } : {}) });
    else away.push(ref);
  }
  return { items, away };
}

/** A tile of „Fotos und Videos" or of a step: picture (or a dark box), play mark, X. */
function MediaTile({ item, title, height, removeLabel, titleLabel, onRemove }: {
  item: MediaItem;
  title: boolean;
  height: string;
  removeLabel: string;
  titleLabel: string;
  onRemove: () => void;
}) {
  return (
    <div className="relative">
      {item.picture ? (
        <img src={item.picture} alt="" className={`w-full ${height} object-cover rounded-xl`} />
      ) : (
        <div className={`w-full ${height} rounded-xl bg-surface-2`} aria-hidden="true" />
      )}
      {item.kind === "video" && (
        <span className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
          <span className="w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center">
            <Play size={14} />
          </span>
        </span>
      )}
      {title && (
        <span className="absolute bottom-1 start-1 rounded-lg bg-black/60 text-white text-xs font-semibold px-2 py-0.5">{titleLabel}</span>
      )}
      <Button variant="ghost" size="icon" aria-label={removeLabel} className="absolute top-0 end-0 bg-black/60 text-white" onClick={onRemove}>
        <X size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}

function ingredientRow(i: RecipeIngredient): IngredientRow {
  return { ...i, ...splitAmount(i.amount) };
}

function stepRows(steps: readonly string[] | undefined, details: readonly RecipeStepDetail[] | undefined): StepRow[] {
  const rows = (steps ?? []).map((text, i) => {
    const m = details?.[i]?.minutes;
    const minutes = typeof m === "number" && m > 0 ? String(m) : "";
    // Until the store has answered, a step's media count as away — so nothing is lost if it is saved at once.
    return { ...emptyStep(), text, minutes, away: [...(details?.[i]?.media ?? [])] };
  });
  return rows.length ? rows : [emptyStep()];
}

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
 * „Neues Rezept" / „Rezept bearbeiten" (0.1.106, 5262): name, meals (several),
 * sorts, photo, persons, ingredients (name · shop with „+ Neuer Laden …" ·
 * amount as number and unit with „+ Neue Einheit …" · kcal when counting is
 * on · a note), steps each in its own field with its minutes.
 */
export default function CookingRecipeForm({ recipe, prefill, settings, onClose, onSave }: CookingRecipeFormProps) {
  const { t } = useTranslation();
  const seed: Partial<Recipe> | undefined = recipe ?? prefill;
  const source = recipe?.source ?? prefill?.source;
  const [name, setName] = useState(seed?.name ?? "");
  const [nameError, setNameError] = useState<string | undefined>();
  const [meals, setMeals] = useState<string[]>(() => (seed?.meals ?? []).filter((id) => settings.meals.some((m) => m.id === id)));
  const [sorts, setSorts] = useState<string[]>(() => (seed?.sorts ?? []).filter((id) => settings.sorts.some((s) => s.id === id)));
  const [media, setMedia] = useState<MediaItem[]>(() => {
    const picture = localImageSrc(recipe?.photo);
    if (recipe?.photoVideo) return [{ key: recipe.photoVideo, id: recipe.photoVideo, kind: "video", fromRecord: true, ...(picture ? { picture } : {}) }];
    return picture ? [{ key: "title", kind: "photo", picture, fromRecord: true }] : [];
  });
  // The recipe's further media not (yet) found on this device — kept untouched on saving.
  const [mediaAway, setMediaAway] = useState<RecipeMediaRef[]>(() => [...(recipe?.media ?? [])]);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  // Every id of the store this recipe had when the form opened: what is not kept on saving is deleted.
  const loadedIds = useRef<Set<string>>(new Set());
  const pickTarget = useRef<MediaTarget>("recipe");
  const photoCameraRef = useRef<HTMLInputElement>(null);
  const videoCameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [servings, setServings] = useState(() => String(recipe ? servingsOf(recipe) : prefill?.servings ?? 4));
  const [ingredients, setIngredients] = useState<IngredientRow[]>(() =>
    seed?.ingredients?.length ? seed.ingredients.map(ingredientRow) : [ingredientRow({ id: newIngredientId(), name: "" })],
  );
  const [steps, setSteps] = useState<StepRow[]>(() => stepRows(seed?.steps, recipe?.stepDetails));
  const initialStepIds = useRef<string[]>(steps.map((r) => r.id));
  // The field to focus once it is drawn (a new step, an opened minutes field).
  const [focusId, setFocusId] = useState<string | null>(null);
  const [shopFor, setShopFor] = useState<string | null>(null);
  const [unitFor, setUnitFor] = useState<string | null>(null);
  const [newUnit, setNewUnit] = useState("");
  const [unitError, setUnitError] = useState<string | null>(null);
  // „Von einem Foto": amounts read uncertainly stay marked until the person touches them.
  const [uncertain, setUncertain] = useState<Set<string>>(() => new Set(prefill?.uncertainIds ?? []));
  const [newShop, setNewShop] = useState("");
  const [shopError, setShopError] = useState<string | null>(null);

  const patch = (id: string, change: Partial<IngredientRow>) =>
    setIngredients((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const patchStep = (id: string, change: Partial<StepRow>) =>
    setSteps((rows) => rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const touched = (id: string) => {
    if (uncertain.has(id)) setUncertain((u) => { const n = new Set(u); n.delete(id); return n; });
  };

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(focusId)?.focus();
    setFocusId(null);
  }, [focusId]);

  // The media of the recipe and of its steps, looked up on this device once.
  useEffect(() => {
    if (!recipe) return;
    let gone = false;
    void (async () => {
      if (recipe.photoVideo) loadedIds.current.add(recipe.photoVideo);
      const main = await resolveMedia(recipe.media ?? []);
      const perStep = await Promise.all((recipe.stepDetails ?? []).map((d) => resolveMedia(d.media ?? [])));
      if (gone) return;
      for (const it of [...main.items, ...perStep.flatMap((p) => p.items)]) if (it.id) loadedIds.current.add(it.id);
      setMedia((m) => [...m.filter((x) => x.fromRecord), ...main.items, ...m.filter((x) => !x.fromRecord)]);
      setMediaAway(main.away);
      // Steps are matched by their place as the form opened them (`initialStepIds`).
      setSteps((rows) => rows.map((r) => {
        const at = initialStepIds.current.indexOf(r.id);
        const found = at >= 0 ? perStep[at] : undefined;
        return found ? { ...r, media: [...found.items, ...r.media], away: found.away } : r;
      }));
    })();
    return () => { gone = true; };
    // Once per opened form: the recipe it was opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addMedia = (target: MediaTarget, items: MediaItem[]) => {
    if (target === "recipe") setMedia((m) => [...m, ...items]);
    else setSteps((rows) => rows.map((r) => (r.id === target.step ? { ...r, media: [...r.media, ...items] } : r)));
  };

  const readPicked = async (files: FileList | null, input: HTMLInputElement | null) => {
    const list = Array.from(files ?? []);
    if (input) input.value = "";
    if (list.length === 0) return;
    const target = pickTarget.current;
    setMediaBusy(true);
    const items: MediaItem[] = [];
    for (const file of list) {
      const id = newRecipeMediaId();
      if (file.type.startsWith("video/")) {
        // Kept on this device only — still, no place or camera data inside it.
        const clean = await stripMediaMetadata(file).catch(() => file);
        const picture = await makeVideoPreview(clean, PHOTO_MAX_EDGE).catch(() => undefined);
        const pending: RecipeMedia = { id, kind: "video", video: clean, mime: clean.type || file.type || "video/mp4", ...(picture ? { picture } : {}) };
        items.push({ key: id, id, kind: "video", pending, ...(picture ? { picture } : {}) });
      } else {
        try {
          const picture = await makeImagePreview(file, PHOTO_MAX_EDGE);
          items.push({ key: id, id, kind: "photo", picture, pending: { id, kind: "photo", picture } });
        } catch {
          showAppToast({ type: "warning", text: t("cooking.photoFailed") });
        }
      }
    }
    addMedia(target, items);
    setMediaBusy(false);
  };

  const pick = (target: MediaTarget, how: "photo" | "video" | "gallery") => {
    pickTarget.current = target;
    (how === "photo" ? photoCameraRef : how === "video" ? videoCameraRef : galleryRef).current?.click();
  };

  const mediaActions = (target: MediaTarget) => [
    { id: "photo", label: t("cooking.mediaTakePhoto"), icon: Camera, onClick: () => pick(target, "photo") },
    { id: "video", label: t("cooking.mediaTakeVideo"), icon: Video, onClick: () => pick(target, "video") },
    { id: "gallery", label: t("cooking.mediaGallery"), icon: ImageIcon, onClick: () => pick(target, "gallery") },
  ];

  const removeLabel = (m: MediaItem) => (m.kind === "video" ? t("cooking.mediaRemoveVideo") : t("cooking.formPhotoRemove"));

  const insertStep = (at: number) => {
    const row = emptyStep();
    setSteps((rows) => [...rows.slice(0, at), row, ...rows.slice(at)]);
    setFocusId(`recipe-step-${row.id}`);
  };
  const removeStep = (id: string) =>
    setSteps((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== id) : [emptyStep()]));

  const fixedUnits = RECIPE_UNIT_KEYS.map((k) => t(`cooking.unit.${k}`));
  const knownUnit = (u: string) => [...fixedUnits, ...settings.units].find((x) => x.toLocaleLowerCase() === u.toLocaleLowerCase());

  const unitOptions = (current: string) => {
    const own = settings.units;
    // A unit written before — an own one since deleted, or older free text — stays choosable on its ingredient.
    const written = current && !knownUnit(current) ? [{ value: current, label: current }] : [];
    return [
      // No unit: the list shows a dash, the closed field its name like the mock-up („Einheit").
      { value: "", label: "—", fieldLabel: t("cooking.formUnitAria") },
      ...RECIPE_UNIT_KEYS.map((k) => {
        const label = t(`cooking.unit.${k}`);
        return { value: label, label, ...(UNITS_WITH_LONG_NAME.has(k) ? { aside: t(`cooking.unitLong.${k}`) } : {}) };
      }),
      ...own.map((u) => ({ value: u, label: u, aside: t("cooking.unitOwn") })),
      ...written,
      { value: NEW_UNIT, label: t("cooking.unitNew") },
    ];
  };

  // „250 G" shows on the option „g": the list matches case aside, as the store does.
  const shownUnit = (u: string) => knownUnit(u) ?? u;

  const addUnit = () => {
    const n = newUnit.trim();
    if (!n) return;
    const known = knownUnit(n);
    if (!known && !updateCookingSettings((s) => ({ ...s, units: [...s.units, n] }))) {
      setUnitError(t("cooking.notSaved"));
      return;
    }
    if (unitFor) {
      patch(unitFor, { unit: known ?? n });
      touched(unitFor);
    }
    setUnitFor(null);
    setNewUnit("");
    setUnitError(null);
  };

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

  const save = async () => {
    if (saving) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t("cooking.formNameMissing"));
      saveStopped();
      return;
    }
    const rows = ingredients
      .map((i) => {
        // An amount nobody touched stays exactly as it was written.
        const before = splitAmount(i.amount);
        const amount = before.number === i.number && before.unit === i.unit ? (i.amount ?? "").trim() : joinAmount(i.number, i.unit);
        return { i, amount };
      })
      .map(({ i, amount }) => ({
        id: i.id,
        name: i.name.trim(),
        ...(i.store?.trim() ? { store: i.store.trim() } : {}),
        ...(amount ? { amount } : {}),
        // kcal stay on the ingredient while counting is off — switching it on again shows them.
        ...(typeof i.kcal === "number" && i.kcal > 0 ? { kcal: i.kcal } : {}),
        ...(i.note?.trim() ? { note: i.note.trim() } : {}),
      }))
      .filter((i) => i.name);
    // What goes into the device's store now, and the ids the saved recipe keeps.
    const toPut: RecipeMedia[] = [];
    const refOf = (it: MediaItem): RecipeMediaRef => {
      if (it.pending) toPut.push(it.pending);
      return { id: it.id ?? it.key, kind: it.kind };
    };
    const kept = steps
      .map((r) => ({ text: r.text.replace(/\s+/g, " ").trim(), minutes: parseInt(r.minutes, 10), row: r }))
      .filter((r) => r.text);
    const stepDetails: RecipeStepDetail[] = kept.map(({ minutes, row }) => {
      const refs = [...row.media.map(refOf), ...row.away];
      return { ...(Number.isFinite(minutes) && minutes > 0 ? { minutes } : {}), ...(refs.length ? { media: refs } : {}) };
    });
    // The title item: a photo lives in the record only; a video lies in the store, its still in the record.
    const title = media[0];
    const photoVideo = title?.kind === "video" ? refOf(title).id : undefined;
    const further = [...media.slice(1).map(refOf), ...mediaAway];
    setSaving(true);
    try {
      await putRecipeMedia(toPut);
    } catch {
      setSaving(false);
      showAppToast({ type: "warning", text: t("cooking.notSaved") });
      return;
    }
    const input: RecipeInput = {
      name: trimmed,
      ingredients: rows,
      meals,
      sorts,
      servings: Number(servings) || 4,
      steps: kept.map((r) => r.text),
      // Always named: an edit that took every minute away must clear them on the stored recipe.
      stepDetails: stepDetails.some((d) => d.minutes || d.media) ? stepDetails : undefined,
      favorite: !!recipe?.favorite,
      // Always named, like `stepDetails`: a removed title picture or media list is cleared on the stored recipe.
      photo: title?.picture,
      photoVideo,
      media: further.length ? further : undefined,
      ...(source ? { source } : {}),
    };
    const keptIds = new Set([...(photoVideo ? [photoVideo] : []), ...further.map((r) => r.id), ...stepDetails.flatMap((d) => (d.media ?? []).map((r) => r.id))]);
    if (onSave(input)) {
      // Removed tiles, removed steps, a photo that moved up to be the title (now in the record): gone from the store.
      void deleteRecipeMedia([...loadedIds.current].filter((id) => !keptIds.has(id))).catch(() => {});
    } else {
      void deleteRecipeMedia(toPut.map((m) => m.id)).catch(() => {});
      setSaving(false);
    }
  };

  return (
    <FullScreenDialog open onClose={onClose} title={recipe ? t("cooking.formEditTitle") : t("cooking.formNewTitle")}>
      <div className="space-y-5 pb-4">
        {uncertain.size > 0 && (
          <NoticeBox tone="accent">{t("cooking.formFromPhoto")}</NoticeBox>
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
          <p className="text-sm font-medium text-fg">{t("cooking.formMedia")}</p>
          <input ref={photoCameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void readPicked(e.target.files, e.currentTarget)} />
          <input ref={videoCameraRef} type="file" accept="video/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void readPicked(e.target.files, e.currentTarget)} />
          <input ref={galleryRef} type="file" accept="image/*,video/*" multiple className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void readPicked(e.target.files, e.currentTarget)} />
          {media.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {media.map((m, i) => (
                <MediaTile
                  key={m.key}
                  item={m}
                  title={i === 0}
                  height="h-24"
                  removeLabel={removeLabel(m)}
                  titleLabel={t("cooking.mediaTitle")}
                  onRemove={() => setMedia((all) => all.filter((x) => x.key !== m.key))}
                />
              ))}
            </div>
          )}
          <div className="button-row gap-2">
            <AddEntryButton icon={Camera} label={t("cooking.mediaTakePhoto")} disabled={mediaBusy} onClick={() => pick("recipe", "photo")} />
            <AddEntryButton icon={Video} label={t("cooking.mediaTakeVideo")} disabled={mediaBusy} onClick={() => pick("recipe", "video")} />
            <AddEntryButton className="w-full" icon={ImageIcon} label={t("cooking.mediaGallery")} disabled={mediaBusy} onClick={() => pick("recipe", "gallery")} />
          </div>
          {media.length > 0 && <p className="text-xs text-fg-muted">{t("cooking.mediaTitleHint")}</p>}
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
                  onClick={() => setIngredients((rows) => (rows.length > 1 ? rows.filter((r) => r.id !== ing.id) : [ingredientRow({ id: newIngredientId(), name: "" })]))}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </div>
              <div className="pair-grid gap-2">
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
                <div className="flex gap-2 min-w-0">
                  <TextField
                    className="w-[max(4rem,calc(5ch+1.5rem))] shrink-0"
                    size="sm"
                    inputMode="decimal"
                    ariaLabel={t("cooking.formAmountAria")}
                    value={ing.number}
                    onChange={(v) => {
                      patch(ing.id, { number: v.replace(/[^\d.,/]/g, "") });
                      touched(ing.id);
                    }}
                    placeholder={t("cooking.formAmountPlaceholder")}
                  />
                  <SelectField<string>
                    className="flex-1 min-w-0"
                    size="sm"
                    ariaLabel={t("cooking.formUnitAria")}
                    value={shownUnit(ing.unit)}
                    options={unitOptions(ing.unit)}
                    onChange={(v) => {
                      if (v === NEW_UNIT) {
                        setUnitFor(ing.id);
                        setNewUnit("");
                        setUnitError(null);
                      } else {
                        patch(ing.id, { unit: v });
                        touched(ing.id);
                      }
                    }}
                  />
                </div>
              </div>
              {uncertain.has(ing.id) && <p className="text-xs text-warning px-1">{t("cooking.formAmountCheck")}</p>}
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
              <TextField
                size="sm"
                ariaLabel={t("cooking.formNoteAria", { name: ing.name.trim() || t("cooking.formIngredientPlaceholder") })}
                value={ing.note ?? ""}
                onChange={(v) => patch(ing.id, { note: v })}
                placeholder={t("cooking.formNotePlaceholder")}
              />
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setIngredients((rows) => [...rows, ingredientRow({ id: newIngredientId(), name: "" })])}>
            <Plus size={14} aria-hidden="true" />
            {t("cooking.formIngredientAdd")}
          </Button>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-fg">{t("cooking.steps")}</p>
          <p className="text-xs text-fg-muted">{t("cooking.formStepsHint")}</p>
          {steps.map((step, idx) => {
            const n = idx + 1;
            const timeId = `recipe-step-time-${step.id}`;
            return (
              <div key={step.id} className="rounded-2xl border border-line bg-surface p-2 flex items-start gap-1">
                <span className="w-7 h-7 mt-2 ms-1 shrink-0 rounded-full bg-accent-soft text-accent text-xs font-bold flex items-center justify-center" aria-hidden="true">
                  {n}
                </span>
                <div className="flex-1 w-0 min-w-0 space-y-2">
                  <TextField
                    form="multiline"
                    rows={1}
                    size="sm"
                    id={`recipe-step-${step.id}`}
                    ariaLabel={t("cooking.formStepAria", { n })}
                    value={step.text}
                    // One step is one paragraph: a pasted line break stays a space.
                    onChange={(v) => patchStep(step.id, { text: v.replace(/\r?\n/g, " ") })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        insertStep(idx + 1);
                      }
                    }}
                    placeholder={t("cooking.formStepPlaceholder")}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {step.minutes || step.timeOpen ? (
                      <div className="flex items-center gap-1.5 text-fg-muted">
                        <Clock size={16} aria-hidden="true" />
                        <TextField
                          className="w-20"
                          size="sm"
                          id={timeId}
                          inputMode="numeric"
                          ariaLabel={t("cooking.formStepTimeAria", { n })}
                          value={step.minutes}
                          onChange={(v) => patchStep(step.id, { minutes: v.replace(/\D/g, "").slice(0, 4) })}
                          placeholder="0"
                        />
                        <span className="text-xs">{t("cooking.formStepMinutes")}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          patchStep(step.id, { timeOpen: true });
                          setFocusId(timeId);
                        }}
                        className={STEP_CHIP}
                      >
                        <Clock size={14} aria-hidden="true" />
                        {t("cooking.formStepTime")}
                      </button>
                    )}
                    <AppMenu
                      align="start"
                      actions={mediaActions({ step: step.id })}
                      trigger={
                        <button type="button" className={STEP_CHIP} disabled={mediaBusy}>
                          <Camera size={14} aria-hidden="true" />
                          {t("cooking.formStepMedia")}
                        </button>
                      }
                    />
                  </div>
                  {step.media.length > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {step.media.map((m) => (
                        <MediaTile
                          key={m.key}
                          item={m}
                          title={false}
                          height="h-20"
                          removeLabel={removeLabel(m)}
                          titleLabel={t("cooking.mediaTitle")}
                          onRemove={() => setSteps((rows) => rows.map((r) => (r.id === step.id ? { ...r, media: r.media.filter((x) => x.key !== m.key) } : r)))}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <Button variant="ghost" size="icon" aria-label={t("cooking.formStepRemove", { n })} onClick={() => removeStep(step.id)}>
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </div>
            );
          })}
          <Button variant="secondary" size="sm" onClick={() => insertStep(steps.length)}>
            <Plus size={14} aria-hidden="true" />
            {t("cooking.formStepAdd")}
          </Button>
        </div>

        <Button block onClick={() => void save()} disabled={saving || mediaBusy}>{recipe ? t("common.save") : t("cooking.formCreate")}</Button>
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

      <CenteredDialog open={unitFor !== null} onClose={() => setUnitFor(null)} layer="stacked" size="sm">
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold">{t("cooking.unitNewTitle")}</DialogTitle>
          <TextField
            label={t("cooking.formName")}
            value={newUnit}
            onChange={setNewUnit}
            placeholder={t("cooking.unitNewPlaceholder")}
            autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") addUnit(); }}
          />
          <InlineError>{unitError}</InlineError>
          <Button block onClick={addUnit} disabled={!newUnit.trim()}>{t("cooking.unitNewCreate")}</Button>
        </div>
      </CenteredDialog>
    </FullScreenDialog>
  );
}
