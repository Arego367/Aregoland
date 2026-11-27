import { useEffect, useState } from "react";
import { Clock, Globe, Heart, ImageIcon, Play } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { TFunction } from "@/i18n/lookup";
import type { Recipe, RecipeMediaRef } from "@/app/types";
import { getRecipeMedia, getRecipeMediaPicture } from "@/app/lib/recipe-media";
import { Lightbox } from "./CloudFolderGalleryView";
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

/** A photo or video of a recipe found on this device, as a tile shows it (5283h). */
export interface ShownRecipeMedia {
  id: string;
  kind: "photo" | "video";
  /** Photo, or a video's still; missing = a dark box. */
  picture?: string;
}

/**
 * The media of `refs` that lie on this device, in their order (5283h). What
 * is not found here is left out silently — another own device has the id only.
 */
export function useShownRecipeMedia(refs: readonly RecipeMediaRef[] | undefined): ShownRecipeMedia[] {
  const key = (refs ?? []).map((r) => r.id).join("|");
  const [shown, setShown] = useState<ShownRecipeMedia[]>([]);
  useEffect(() => {
    let alive = true;
    const ids = key ? key.split("|") : [];
    if (ids.length === 0) { setShown([]); return; }
    void Promise.all(ids.map((id) => getRecipeMediaPicture(id).catch(() => null))).then((found) => {
      if (!alive) return;
      const out: ShownRecipeMedia[] = [];
      found.forEach((f, i) => { if (f) out.push({ id: ids[i], kind: f.kind, ...(f.picture ? { picture: f.picture } : {}) }); });
      setShown(out);
    });
    return () => { alive = false; };
  }, [key]);
  return shown;
}

/** A tile of a recipe's or a step's media: picture, play mark on a video; a tap opens it large (5283h). */
export function RecipeMediaTile({ item, className, t, onOpen }: {
  item: ShownRecipeMedia;
  /** Size and shape, e.g. `w-20 h-20 rounded-xl`. */
  className: string;
  t: TFunction;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={item.kind === "video" ? t("cooking.mediaVideoPlay") : t("cooking.mediaPhotoView")}
      className={`relative shrink-0 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
    >
      {item.picture ? (
        <img src={item.picture} alt="" className="w-full h-full object-cover" />
      ) : (
        <span className="block w-full h-full bg-surface-2" aria-hidden="true" />
      )}
      {item.kind === "video" && (
        <span className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
          <span className="w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center">
            <Play size={14} />
          </span>
        </span>
      )}
    </button>
  );
}

/** A row of tiles; nothing when none is found on this device. */
export function RecipeMediaRow({ items, tileClass, className, t, onOpen }: {
  items: readonly ShownRecipeMedia[];
  tileClass: string;
  className?: string;
  t: TFunction;
  onOpen: (item: ShownRecipeMedia) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className={`flex gap-2 overflow-x-auto pb-1 ${className ?? ""}`}>
      {items.map((m) => <RecipeMediaTile key={m.id} item={m} className={tileClass} t={t} onOpen={() => onOpen(m)} />)}
    </div>
  );
}

/**
 * A recipe medium opened large — the Wolke's lightbox (5283h). A video's
 * bytes are opened only now, as an object URL that goes with the view.
 */
export function RecipeMediaViewer({ item, name, onClose }: {
  item: { id: string; kind: "photo" | "video"; picture?: string };
  /** The line under the medium: the recipe's name. */
  name: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ url: string | null; mime: string; loading: boolean; error: string | null }>(() =>
    item.kind === "photo" && item.picture
      ? { url: item.picture, mime: "image/jpeg", loading: false, error: null }
      : { url: null, mime: item.kind === "video" ? "video/mp4" : "image/jpeg", loading: true, error: null },
  );
  useEffect(() => {
    if (item.kind === "photo" && item.picture) return;
    let alive = true;
    let objectUrl: string | null = null;
    void getRecipeMedia(item.id).catch(() => null).then((m) => {
      if (!alive) return;
      if (m?.kind === "video" && m.video) {
        objectUrl = URL.createObjectURL(m.video);
        setState({ url: objectUrl, mime: m.mime ?? m.video.type ?? "video/mp4", loading: false, error: null });
      } else if (m?.picture) {
        setState({ url: m.picture, mime: "image/jpeg", loading: false, error: null });
      } else {
        // Gone from this device since the tile was drawn: nothing to show.
        onClose();
      }
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one medium per view
  }, [item.id]);
  const mime = state.mime.startsWith("video/") || state.mime.startsWith("image/") ? state.mime : item.kind === "video" ? "video/mp4" : "image/jpeg";
  return <Lightbox file={{ name, mime }} state={state} onClose={onClose} />;
}

/** „Clock 20 Min." under a step — only when the step has minutes (5283h). Display only, no timer. */
export function StepMinutes({ minutes, className }: { minutes: number | undefined; className?: string }) {
  const { t } = useTranslation();
  if (typeof minutes !== "number" || !(minutes > 0)) return null;
  return (
    <span className={`items-center gap-1 text-xs text-fg-muted ${className ?? ""}`}>
      <Clock size={12} aria-hidden="true" />
      <span aria-hidden="true">{minutes} {t("cooking.formStepMinutes")}</span>
      <span className="sr-only">{t("cooking.stepMinutesAria", { n: minutes })}</span>
    </span>
  );
}

/** A step's photos and videos found on this device, as 64×64 tiles (5283h). */
export function StepMediaRow({ refs, className, onOpen }: {
  refs: RecipeMediaRef[] | undefined;
  className?: string;
  onOpen: (item: ShownRecipeMedia) => void;
}) {
  const { t } = useTranslation();
  const items = useShownRecipeMedia(refs);
  return <RecipeMediaRow items={items} tileClass="w-16 h-16 rounded-xl" className={className} t={t} onOpen={onOpen} />;
}
