import { useMemo, useState } from "react";
import { BookOpen, Check, ChefHat, Download, EyeOff, Utensils } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, ConfirmDialog, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import ChoicePills from "./ChoicePills";
import SelectField from "./SelectField";
import AddEntryButton from "./AddEntryButton";
import InlineError from "./InlineError";
import { AreaNewsMark } from "./KreisAreaNews";
import { CircleObjectLine } from "./SendingLine";
import { showAppToast } from "@/app/lib/app-toast";
import { resolveKnownMemberName } from "@/app/lib/app-helpers";
import { addRecipe, findRecipeByName, loadRecipes, newIngredientId } from "@/app/lib/recipes";
import { addDaysIso } from "@/app/lib/cooking";
import { dayLabel } from "@/app/lib/cooking-labels";
import { todayIso } from "@/app/lib/shopping-list";
import {
  announceFoodOffer,
  createFoodOffer,
  eatersOf,
  removeFoodOffer,
  setFoodCook,
  setFoodEating,
  updateFoodOffer,
  foodRecipeOf,
  type FoodOffer,
} from "@/app/lib/food-offers";
import type { ShareableName } from "@/app/lib/shareable-name";

/**
 * The group area „Essen" (0.1.107): offers with a day, „Wer kocht?" /
 * „Ich koch's", „Ich ess mit"; only the author changes or deletes; the others
 * view the recipe and take it into their Kochen. Recipes sent from Kochen
 * („Rezept schicken") stand among them as their own card. Data and merge rules:
 * `food-offers.ts`.
 */

interface Me {
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  myName: ShareableName;
}

/** A member's name: as this device knows them, else the name the offer carries (0.1.60), else „Unbekannt". */
function nameOf(deviceId: string, carried: string | undefined, me: Me, t: (k: string) => string): string {
  return resolveKnownMemberName(deviceId, me.myDeviceId) ?? (carried || t("menschen.unknownLabel"));
}

function isMine(deviceId: string | undefined, me: Me): boolean {
  return !!deviceId && (deviceId === me.myDeviceId || !!me.ownDeviceIds?.has(deviceId));
}

/** „Lena, Karin und du" — the eaters' names, me as „du". */
function eaterNames(offer: FoodOffer, me: Me, t: (k: string) => string): string {
  const names = eatersOf(offer).map((e) => (isMine(e.deviceId, me) ? t("kreis.foodYou") : nameOf(e.deviceId, e.name, me, t)));
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${t("kreis.foodAnd")} ${names[names.length - 1]}`;
}

/** Is a recipe of this name already in my Kochen? */
function isFoodRecipeTaken(offer: FoodOffer): boolean {
  return !!findRecipeByName(loadRecipes(), offer.title);
}

/** „In mein Kochen übernehmen" — a copy of the carried recipe; says how it went. */
function takeFoodRecipe(offer: FoodOffer, t: (k: string) => string): boolean {
  const recipe = offer.recipe;
  if (!recipe) return false;
  const saved = addRecipe({
    name: offer.title,
    ingredients: recipe.ingredients.map((i) => ({ id: newIngredientId(), name: i.name, ...(i.amount ? { amount: i.amount } : {}) })),
    steps: recipe.steps,
    ...(recipe.servings ? { servings: recipe.servings } : {}),
    meals: [],
    sorts: [],
  });
  if (!saved) { showAppToast({ type: "danger", text: t("kreis.composeSaveFailed") }); return false; }
  showAppToast({ type: "success", text: t("kreis.foodTaken") });
  return true;
}

/** A recipe sent from Kochen („Rezept schicken"): read it, take it over; only the sender deletes it. */
function SentRecipeCard({ offer, me, readOnly, onAnnounce, onView }: {
  offer: FoodOffer;
  me: Me;
  readOnly?: boolean;
  onAnnounce: (o: FoodOffer | null) => void;
  onView: () => void;
}) {
  const { t } = useTranslation();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = isMine(offer.createdBy, me);
  const [taken, setTaken] = useState(() => isFoodRecipeTaken(offer));
  const count = offer.recipe?.ingredients.length ?? 0;
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
      <div className="flex items-center gap-2">
        <BookOpen size={15} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="flex-1 min-w-0 text-sm font-semibold text-fg truncate">{t("kreis.foodSentTitle", { title: offer.title })}</span>
        {mine && !readOnly && (
          <button type="button" onClick={() => setConfirmDelete(true)} className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {t("common.delete")}
          </button>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        {mine ? t("kreis.foodSentByMe") : t("kreis.foodSentBy", { name: nameOf(offer.createdBy, offer.createdByName, me, t) })}
        {" · "}
        {t("cooking.ingredientCount", { count })}
      </p>
      <CircleObjectLine object="food" id={offer.id} className="mt-0.5" />
      <div className="mt-1.5 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={onView}>{t("kreis.foodViewRecipe")}</Button>
        {!mine && (
          <Button variant={taken ? "soft" : "primary"} size="sm" disabled={taken} onClick={() => { if (takeFoodRecipe(offer, t)) setTaken(true); }}>
            {taken ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
            {taken ? t("kreis.foodInMyCooking") : t("kreis.foodTakeShort")}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("kreis.foodDeleteConfirm", { title: offer.title })}
        confirmLabel={t("common.delete")}
        variant="delete"
        finalDescription={t(offer.audience ? "kreis.foodDeleteFinalChosen" : "kreis.foodDeleteFinal")}
        onConfirm={() => onAnnounce(removeFoodOffer(offer.id))}
      />
    </div>
  );
}

function FoodOfferCard({ offer, me, readOnly, onAnnounce, onEdit, onView }: {
  offer: FoodOffer;
  me: Me;
  readOnly?: boolean;
  onAnnounce: (o: FoodOffer | null) => void;
  onEdit: () => void;
  onView: () => void;
}) {
  const { t } = useTranslation();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mineOffer = isMine(offer.createdBy, me) && !readOnly;
  const iCook = isMine(offer.cookDeviceId, me);
  const iEat = eatersOf(offer).some((e) => isMine(e.deviceId, me));
  const eaters = eatersOf(offer);
  const cookName = offer.cookDeviceId ? (iCook ? t("kreis.foodYou") : nameOf(offer.cookDeviceId, offer.cookName, me, t)) : "";
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="flex-1 min-w-0 text-sm font-semibold text-fg truncate">{offer.title}</span>
        {offer.day && <span className="shrink-0 text-xs text-fg-muted">{dayLabel(offer.day, t)}</span>}
        {mineOffer && (
          <>
            <button type="button" onClick={onEdit} className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-fg rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t("kreis.foodEdit")}
            </button>
            <button type="button" onClick={() => setConfirmDelete(true)} className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t("common.delete")}
            </button>
          </>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        {mineOffer || isMine(offer.createdBy, me) ? t("kreis.foodByMe") : t("kreis.foodBy", { name: nameOf(offer.createdBy, offer.createdByName, me, t) })}
        {offer.recipe && (
          <>
            {" · "}
            <button type="button" onClick={onView} className="text-xs text-accent font-medium min-h-[32px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">
              {t("kreis.foodViewRecipe")}
            </button>
          </>
        )}
      </p>
      <CircleObjectLine object="food" id={offer.id} className="mt-0.5" />
      <ul className="mt-1 divide-y divide-line/60">
        <li className="flex items-center gap-2 min-h-[44px]">
          <ChefHat size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="flex-1 min-w-0 text-sm text-fg">
            {offer.cookDeviceId ? <>{t("kreis.foodCookIs")} <strong>{cookName}</strong></> : <span className="text-fg-muted">{t("kreis.foodCookOpen")}</span>}
          </span>
          {!readOnly && !offer.cookDeviceId && (
            <Button variant="secondary" size="sm" onClick={() => onAnnounce(setFoodCook(offer.id, { deviceId: me.myDeviceId, name: me.myName }))}>
              {t("kreis.foodICook")}
            </Button>
          )}
          {!readOnly && iCook && !mineOffer && (
            <button type="button" onClick={() => onAnnounce(setFoodCook(offer.id, null))} className="shrink-0 min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-fg rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t("kreis.foodNotAfterAll")}
            </button>
          )}
        </li>
        <li className="flex items-center gap-2 min-h-[44px]">
          <Utensils size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="flex-1 min-w-0 text-xs text-fg-muted">
            {eaters.length === 0
              ? t("kreis.foodNobody")
              : eaters.length === 1 && iEat
                ? <span className="text-fg">{t("kreis.foodOnlyYou")}</span>
                : <><span className="text-fg">{eaterNames(offer, me, t)}</span> {eaters.length === 1 ? t("kreis.foodWantsOne") : t("kreis.foodWantsMany")}</>}
          </span>
          {!readOnly && (
            <Button
              variant={iEat ? "soft" : "secondary"}
              size="sm"
              aria-pressed={iEat}
              onClick={() => onAnnounce(setFoodEating(offer.id, { deviceId: me.myDeviceId, name: me.myName }, !iEat))}
            >
              {iEat && <Check size={14} aria-hidden="true" />}
              {iEat ? t("kreis.foodIn") : t("kreis.foodIEat")}
            </Button>
          )}
        </li>
      </ul>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("kreis.foodDeleteConfirm", { title: offer.title })}
        confirmLabel={t("common.delete")}
        variant="delete"
        finalDescription={t(offer.audience ? "kreis.foodDeleteFinalChosen" : "kreis.foodDeleteFinal")}
        onConfirm={() => onAnnounce(removeFoodOffer(offer.id))}
      />
    </div>
  );
}

/** The area „Essen" in a group window (11.17 / 0.1.107). */
export function GroupFoodSection({ offers, me, canAdd, readOnly, onCreate, onEdit, onAnnounce, onHide, groupName }: {
  offers: FoodOffer[];
  me: Me;
  canAdd: boolean;
  /** 0.1.78: no longer a member — the offers read, nothing sends. */
  readOnly?: boolean;
  onCreate: () => void;
  onEdit: (offer: FoodOffer) => void;
  onAnnounce: (o: FoodOffer | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  const [viewing, setViewing] = useState<FoodOffer | null>(null);
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Utensils size={13} aria-hidden="true" /> {t("kreis.areaFood")}
          </h4>
          <AreaNewsMark />
        </span>
        <button
          type="button"
          onClick={onHide}
          aria-label={t("kreis.areaHideAria", { area: t("kreis.areaFood"), name: groupName })}
          className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <EyeOff size={14} aria-hidden="true" />
        </button>
      </div>
      {offers.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.foodEmpty")}</p>
      ) : (
        <div className="space-y-2">
          {offers.map((o) => o.kind === "recipe" ? (
            <SentRecipeCard key={o.id} offer={o} me={me} readOnly={readOnly} onAnnounce={onAnnounce} onView={() => setViewing(o)} />
          ) : (
            <FoodOfferCard key={o.id} offer={o} me={me} readOnly={readOnly} onAnnounce={onAnnounce} onEdit={() => onEdit(o)} onView={() => setViewing(o)} />
          ))}
        </div>
      )}
      {canAdd && <AddEntryButton className="mt-2" onClick={onCreate} label={t("kreis.foodAdd")} />}
      {viewing && <FoodRecipeSheet offer={viewing} me={me} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** An offer's recipe: read it; someone else's can be taken into my Kochen. */
function FoodRecipeSheet({ offer, me, onClose }: { offer: FoodOffer; me: Me; onClose: () => void }) {
  const { t } = useTranslation();
  const mine = isMine(offer.createdBy, me);
  const [taken, setTaken] = useState(() => isFoodRecipeTaken(offer));
  const recipe = offer.recipe;
  const take = () => { if (takeFoodRecipe(offer, t)) setTaken(true); };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={offer.title}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{offer.title}</DialogTitle>
        <p className="text-xs text-fg-muted">
          {mine ? t("kreis.foodRecipeMine") : t("kreis.foodRecipeBy", { name: nameOf(offer.createdBy, offer.createdByName, me, t) })}
        </p>
        {recipe && recipe.ingredients.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs font-semibold text-fg-muted">{t("cooking.ingredients")}</h3>
            <ul className="rounded-xl border border-line bg-surface px-3 divide-y divide-line">
              {recipe.ingredients.map((i, n) => (
                <li key={n} className="flex gap-2 py-2 text-sm text-fg">
                  <span className="flex-1">{i.name}</span>
                  {i.amount && <span className="text-fg-muted">{i.amount}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {recipe && recipe.steps.length > 0 && (
          <section className="space-y-1">
            <h3 className="text-xs font-semibold text-fg-muted">{t("cooking.steps")}</h3>
            <ol className="rounded-xl border border-line bg-surface px-3 divide-y divide-line">
              {recipe.steps.map((s, n) => (
                <li key={n} className="flex gap-3 py-2 text-sm text-fg">
                  <span className="font-bold text-accent">{n + 1}</span>
                  <span className="flex-1">{s}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {!mine && (
          <Button block variant={taken ? "secondary" : "primary"} disabled={taken} onClick={take}>
            {taken ? <Check size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
            {taken ? t("kreis.foodInMyCooking") : t("kreis.foodTakeOver")}
          </Button>
        )}
      </div>
    </AdaptiveSheet>
  );
}

/**
 * „Essen anbieten" / „Angebot ändern": from my Kochen (pick a recipe) or
 * without a recipe (free text); „Wann?"; „Wer kocht?". Also opened from a
 * recipe's „Teilen › In einer Gruppe anbieten" with that recipe chosen.
 */
export function FoodOfferSheet({ groupId, offer, presetRecipeId, me, memberDeviceIds, audience, onClose }: {
  groupId: string;
  offer?: FoodOffer | null;
  presetRecipeId?: string;
  me: Me;
  /** The group's devices; `announceFoodOffer` narrows them to the offer's audience. */
  memberDeviceIds: string[];
  /**
   * 4115t: the people ticked in „Essen zuweisen" for a NEW offer (`undefined`
   * = the whole group). A change keeps the audience the offer was made with.
   */
  audience?: string[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const recipes = useMemo(() => [...loadRecipes()].sort((a, b) => a.name.localeCompare(b.name, i18n.language)), [i18n.language]);
  const editingRecipeId = offer?.recipe ? recipes.find((r) => r.name === offer.title)?.id : undefined;
  const [source, setSource] = useState<"recipe" | "free">(
    presetRecipeId || editingRecipeId || (!offer && recipes.length > 0) ? "recipe" : "free",
  );
  const [recipeId, setRecipeId] = useState<string>(presetRecipeId ?? editingRecipeId ?? recipes[0]?.id ?? "");
  const [free, setFree] = useState(offer && !offer.recipe ? offer.title : "");
  const today = todayIso();
  const [day, setDay] = useState<string>(offer?.day ?? "");
  const [iCook, setICook] = useState(offer ? isMine(offer.cookDeviceId, me) : true);
  const [error, setError] = useState<string | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i));
  const dayOptions = [
    { value: "", label: t("kreis.foodNoDay") },
    ...days.map((d, i) => ({ value: d, label: i === 0 ? t("cooking.today") : i === 1 ? t("kreis.foodTomorrow") : dayLabel(d, t, false) })),
    ...(offer?.day && !days.includes(offer.day) ? [{ value: offer.day, label: dayLabel(offer.day, t, false) }] : []),
  ];

  const save = () => {
    const recipe = source === "recipe" ? recipes.find((r) => r.id === recipeId) : undefined;
    const title = recipe ? recipe.name : free.trim();
    if (!title) { setError(t("kreis.foodNeedWhat")); return; }
    const input = { title, ...(day ? { day } : {}), ...(recipe ? { recipe: foodRecipeOf(recipe) } : {}), iCook };
    const meRef = { deviceId: me.myDeviceId, name: me.myName };
    const saved = offer ? updateFoodOffer(offer.id, input, meRef) : createFoodOffer(groupId, { ...input, ...(audience ? { audience } : {}) }, meRef);
    if (!saved) { setError(t("kreis.composeSaveFailed")); return; }
    announceFoodOffer(saved, memberDeviceIds);
    if (!offer) showAppToast({ type: "success", text: t(saved.audience ? "kreis.foodOfferedChosen" : "kreis.foodOffered", { title }) });
    onClose();
  };

  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={offer ? t("kreis.foodEditTitle") : t("kreis.foodAdd")}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{offer ? t("kreis.foodEditTitle") : t("kreis.foodAdd")}</DialogTitle>
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg">{t("kreis.foodWhat")}</p>
          <ChoicePills<"recipe" | "free">
            ariaLabel={t("kreis.foodWhat")}
            value={source}
            onChange={(v) => { setSource(v); setError(null); }}
            options={[
              { value: "recipe", label: t("kreis.foodFromCooking") },
              { value: "free", label: t("kreis.foodNoRecipe") },
            ]}
          />
        </div>
        {source === "recipe" ? (
          recipes.length === 0 ? (
            <p className="text-sm text-fg-muted">{t("kreis.foodNoRecipes")}</p>
          ) : (
            <>
              <SelectField<string>
                ariaLabel={t("kreis.foodPickRecipe")}
                value={recipeId}
                onChange={(v) => { setRecipeId(v); setError(null); }}
                options={recipes.map((r) => ({ value: r.id, label: r.name }))}
              />
              <p className="text-xs text-fg-muted">{t("kreis.foodRecipeTravels")}</p>
            </>
          )
        ) : (
          <TextField
            ariaLabel={t("kreis.foodWhat")}
            value={free}
            onChange={(v) => { setFree(v); setError(null); }}
            maxLength={120}
            placeholder={t("kreis.foodFreePlaceholder")}
          />
        )}
        <SelectField<string> label={t("kreis.foodWhen")} value={day} onChange={setDay} options={dayOptions} />
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg">{t("kreis.foodWhoCooks")}</p>
          <ChoicePills<"me" | "open">
            ariaLabel={t("kreis.foodWhoCooks")}
            value={iCook ? "me" : "open"}
            onChange={(v) => setICook(v === "me")}
            options={[
              { value: "me", label: t("kreis.foodICookPill") },
              { value: "open", label: t("kreis.foodOpenPill") },
            ]}
          />
        </div>
        <InlineError>{error}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} className="flex-1">{offer ? t("common.save") : t("kreis.foodOffer")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}
