import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Filter, Plus, Search } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import ColumnFrame from "./ColumnFrame";
import { useReplaceConfirm } from "./ColumnReplaceConfirm";
import AppMenu from "./AppMenu";
import Button from "./Button";
import TextField from "./TextField";
import StorageFailureNotice from "./StorageFailureNotice";
import CookingRecipeForm, { type RecipeInput } from "./CookingRecipeForm";
import CookingRecipePage from "./CookingRecipePage";
import CookingMode from "./CookingMode";
import CookingSettingsTab, { type CookingSettingsSection } from "./settings/CookingSettingsTab";
import { AddRecipeSheet, LinkImportSheet, NetSearchBlock, PhotoImportSheet } from "./CookingImport";
import { isNativeHttpAvailable } from "@/app/lib/native/http";
import type { ImportedRecipe } from "@/app/lib/recipe-import";
import { CookingFilterEditor, CookingFilterSheet } from "./CookingFilters";
import { RecipeRow, RecipeTile } from "./CookingParts";
import { AddToWeekSheet, CookingWeek } from "./CookingWeek";
import { CookingStock } from "./CookingStock";
import { dayLabel, filterName, mealName } from "@/app/lib/cooking-labels";
import { weekDayIsos } from "@/app/lib/week-plan";
import { todayIso } from "@/app/lib/shopping-list";
import { showAppToast } from "@/app/lib/app-toast";
import { COOKING_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { addRecipe, loadRecipes, removeRecipe, updateRecipe, RECIPES_CHANGED_EVENT } from "@/app/lib/recipes";
import { addDaysIso, sectionsByMeal, visibleRecipes } from "@/app/lib/cooking";
import {
  COOKING_SETTINGS_EVENT,
  loadCookingSettings,
  updateCookingSettings,
  type CookingFilter,
  type CookingSettings,
} from "@/app/lib/cooking-settings";
import { loadMealPlan, MEAL_PLAN_CHANGED_EVENT } from "@/app/lib/meal-plan";
import type { CookingView } from "@/app/lib/cooking-nav";
import type { MealPlanEntry, Recipe } from "@/app/types";

/**
 * The tile „Kochen" (0.1.106, card 5.61): own recipes grouped by meal, saved
 * filters, a recipe as its own page, the cooking mode and Settings › Kochen.
 * The recipes are the cookbook's (`recipes.ts`, `aregoland_recipes`) — the same
 * store Alltag's meal suggestions read.
 */

interface CookingScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Where Kochen opens when Alltag sends someone here (`cooking-nav.ts`). */
  initialView?: CookingView;
  initialRecipeId?: string;
}

type Editing = { recipe: Recipe | null; prefill?: ImportedRecipe & { uncertainIds?: string[] } } | null;
type FilterEditing = { filter: CookingFilter | null } | null;

export default function CookingScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialView, initialRecipeId }: CookingScreenProps) {
  const { t, i18n } = useTranslation();
  const [recipes, setRecipes] = useState<Recipe[]>(() => loadRecipes());
  const [settings, setSettings] = useState<CookingSettings>(() => loadCookingSettings());
  const [view, setView] = useState<CookingView>(initialView ?? "recipes");
  const [weekOffset, setWeekOffset] = useState(0);
  const [plan, setPlan] = useState<MealPlanEntry[]>(() => loadMealPlan());
  const [planning, setPlanning] = useState<Recipe | null>(null);
  // The chosen filter lives only while Kochen is open — the main window shows no filter state (0.1.106).
  const [filterId, setFilterId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(initialRecipeId ?? null);
  // 6050o: the recipe entered from OUTSIDE Kochen (a meal in Alltag, a notice:
  // `initialRecipeId`). Its back leaves Kochen to the screen before — one
  // step (Vision 1B.2A.3V.4A) — instead of showing the recipe list the
  // person never saw. A recipe opened from the list goes back to the list.
  const enteredRecipeRef = useRef<string | null>(initialRecipeId ?? null);
  const replace = useReplaceConfirm();
  const [cookingId, setCookingId] = useState<string | null>(null);
  // The persons chosen on the recipe page travel into cooking mode and back (3968b); the stored recipe stays as it is.
  const [cookPersons, setCookPersons] = useState<{ id: string; n: number } | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [filterSheet, setFilterSheet] = useState(false);
  const [filterEditing, setFilterEditing] = useState<FilterEditing>(null);
  const [settingsOpen, setSettingsOpen] = useState<false | { section?: CookingSettingsSection }>(false);
  const [adding, setAdding] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);

  useEffect(() => {
    const reload = () => setRecipes(loadRecipes());
    const reloadSettings = () => setSettings(loadCookingSettings());
    const reloadPlan = () => setPlan(loadMealPlan());
    window.addEventListener(MEAL_PLAN_CHANGED_EVENT, reloadPlan);
    window.addEventListener(RECIPES_CHANGED_EVENT, reload);
    window.addEventListener(COOKING_SETTINGS_EVENT, reloadSettings);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(RECIPES_CHANGED_EVENT, reload);
      window.removeEventListener(MEAL_PLAN_CHANGED_EVENT, reloadPlan);
      window.removeEventListener(COOKING_SETTINGS_EVENT, reloadSettings);
      window.removeEventListener("storage", reload);
    };
  }, []);

  // A filter deleted (here or on another device) falls back to „Alle Rezepte".
  const filter = filterId ? settings.filters.find((f) => f.id === filterId) ?? null : null;
  const list = useMemo(
    () => visibleRecipes(recipes, filter, settings, searchOpen ? query : "", i18n.language),
    [recipes, filter, settings, searchOpen, query, i18n.language],
  );
  const opened = openId ? recipes.find((r) => r.id === openId) ?? null : null;
  const cooking = cookingId ? recipes.find((r) => r.id === cookingId) ?? null : null;
  const refuseStore = () => showAppToast({ type: "danger", text: t("cooking.notSaved") });

  const toggleFavorite = (r: Recipe) => {
    if (!updateRecipe(r.id, { favorite: !r.favorite })) refuseStore();
  };

  const saveRecipe = (input: RecipeInput): boolean => {
    const target = editing?.recipe;
    const saved = target ? updateRecipe(target.id, input) : addRecipe(input);
    if (!saved) {
      refuseStore();
      return false;
    }
    setEditing(null);
    setOpenId(saved.id);
    return true;
  };

  const deleteRecipe = (r: Recipe) => {
    if (!removeRecipe(r.id)) {
      refuseStore();
      return;
    }
    setOpenId(null);
    setCookPersons(null);
    showAppToast({ type: "success", text: t("cooking.deleted", { name: r.name }) });
  };

  const saveFilter = (f: CookingFilter): boolean => {
    const ok = updateCookingSettings((s) => ({
      ...s,
      filters: s.filters.some((x) => x.id === f.id) ? s.filters.map((x) => (x.id === f.id ? f : x)) : [...s.filters, f],
    }));
    if (!ok) {
      refuseStore();
      return false;
    }
    setFilterEditing(null);
    return true;
  };

  const deleteFilter = (f: CookingFilter) => {
    if (!updateCookingSettings((s) => ({ ...s, filters: s.filters.filter((x) => x.id !== f.id) }))) {
      refuseStore();
      return;
    }
    if (filterId === f.id) setFilterId(null);
    setFilterEditing(null);
  };

  const headerProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp };
  const viewName = (v: CookingView) => t(v === "week" ? "cooking.viewWeek" : v === "stock" ? "cooking.viewStock" : "cooking.viewRecipes");
  const weekLabel = weekOffset === 0
    ? t("cooking.week.thisWeek")
    : weekOffset === 1 ? t("cooking.week.nextWeek") : weekOffset === -1 ? t("cooking.week.lastWeek")
      : t("cooking.week.from", { day: dayLabel(weekDayIsos(addDaysIso(todayIso(), weekOffset * 7))[0], t, false) });

  // Einstellungen › Kochen through the gear (0.1.61): the same page as Menü ›
  // Einstellungen › Kochen; „Zurück" leads back into Kochen.
  if (settingsOpen) return <CookingSettingsTab initialSection={settingsOpen.section} onBack={() => setSettingsOpen(false)} {...headerProps} />;
  if (cooking) return <CookingMode recipe={cooking} persons={cookPersons?.id === cooking.id ? cookPersons.n : undefined} onDone={() => setCookingId(null)} {...headerProps} />;

  const item = (r: Recipe) => {
    // 4873o/aj: another recipe replaces the open one and its form — ask if the form holds unsaved input.
    const open = () => {
      enteredRecipeRef.current = null; // 6050o: opened from the list — back returns to it
      if (editing && editing.recipe?.id !== r.id) replace.guard(["edit"], () => { setEditing(null); setOpenId(r.id); });
      else setOpenId(r.id);
    };
    const props = { recipe: r, settings, t, onOpen: open, onToggleFavorite: () => toggleFavorite(r), current: openId === r.id };
    return settings.view.mode === "list" ? <RecipeRow key={r.id} {...props} /> : <RecipeTile key={r.id} {...props} />;
  };
  const block = (rs: Recipe[], label: string) => (
    <ul aria-label={label} className={settings.view.mode === "list" ? "space-y-2" : "grid grid-cols-2 gap-2"}>
      {rs.map(item)}
    </ul>
  );
  const q = query.trim();

  // 4873o (0.1.120): Kochen on the column frame — level 1 the recipes (or the
  // week), level 2 an opened recipe, level 3 its form („Rezept bearbeiten" —
  // a window that stands as a column when there is room). A new recipe's form
  // follows the list directly.
  const recipeNode = opened ? (
        <CookingRecipePage
          key={opened.id}
          recipe={opened}
          settings={settings}
          // „Zurück" closes this level and its form to the right (0.1.120).
          onBack={() => {
            setOpenId(null); setCookPersons(null); if (editing?.recipe) setEditing(null);
            if (enteredRecipeRef.current === opened.id) { enteredRecipeRef.current = null; onBack(); }
          }}
          onToggleFavorite={() => toggleFavorite(opened)}
          initialPersons={cookPersons?.id === opened.id ? cookPersons.n : undefined}
          onCook={(n) => { setCookPersons({ id: opened.id, n }); setCookingId(opened.id); }}
          onPlan={() => setPlanning(opened)}
          onEdit={() => setEditing({ recipe: opened })}
          onDelete={() => deleteRecipe(opened)}
          {...headerProps}
        />
  ) : null;
  const listNode = (
        <div className="flex flex-col h-full w-full min-h-0 bg-background text-fg font-sans overflow-hidden">
          {/* 4953f: the gear stands in the header (0.1.1 exception 8), no longer in the bar. */}
          <AppHeader title={t("cooking.title")} onBack={onBack} moduleGear={{ module: "cooking", onSettings: () => setSettingsOpen({}) }} {...headerProps} />

          {/* The bar (0.1.106): view switch left; „+ Rezept", search, filter, gear right. */}
          <div className={`${SCREEN_EDGE} pt-1 pb-1 flex items-center gap-1 bg-background`}>
            <AppMenu
              align="start"
              trigger={
                <button
                  type="button"
                  className="shrink-0 inline-flex items-center gap-1 min-h-[44px] focus-visible:outline-none group"
                >
                  <span className="sr-only">{t("cooking.viewSwitch", { view: viewName(view) })}</span>
                  <span aria-hidden="true" className="inline-flex items-center gap-1 min-h-[36px] ps-2.5 pe-2 rounded-lg border border-line-strong bg-surface-2 text-sm font-semibold text-fg whitespace-nowrap group-hover:border-fg-muted group-focus-visible:ring-2 group-focus-visible:ring-accent">
                    {viewName(view)}
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </button>
              }
              actions={(["recipes", "week", "stock"] as CookingView[]).map((v) => ({
                id: v,
                label: viewName(v),
                active: view === v,
                onClick: () => { setView(v); setSearchOpen(false); setQuery(""); },
              }))}
            />
            <span className="flex-1" />
            {view === "recipes" && (
            <>
            <Button variant="soft" size="sm" className="me-1 px-2.5" onClick={() => setAdding(true)}>
              <Plus size={15} aria-hidden="true" />
              {t("cooking.addRecipe")}
            </Button>
            <Button
              variant={searchOpen ? "soft" : "ghost"}
              tone="accent"
              size="icon"
              className="rounded-xl"
              aria-pressed={searchOpen}
              onClick={() => { setSearchOpen((v) => !v); setQuery(""); }}
            >
              <span className="sr-only">{t("cooking.search")}</span>
              <Search size={19} aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="rounded-xl" aria-label={t("cooking.filterTitle")} onClick={() => setFilterSheet(true)}>
              <Filter size={19} aria-hidden="true" />
            </Button>
            </>
            )}
          </div>
          {searchOpen && (
            <div className={`${SCREEN_EDGE} pb-2`}>
              <TextField form="search" ariaLabel={t("cooking.search")} placeholder={t("cooking.searchPlaceholder")} value={query} onChange={setQuery} autoFocus />
            </div>
          )}

          <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-6 ${SCREEN_BODY_TOP}`}>
            <div className="max-w-2xl mx-auto space-y-4">
              <StorageFailureNotice keys={COOKING_STORAGE_KEYS} title={t("cooking.storageFullTitle")} fullBody={t("cooking.storageFullBody")} />
              {view === "week" ? (
                <>
                <div className="flex items-center justify-center">
                <Button variant="ghost" size="icon" aria-label={t("cooking.week.previous")} onClick={() => setWeekOffset((w) => w - 1)}>
                  <ChevronLeft className="rtl-mirror" size={18} aria-hidden="true" />
                </Button>
                <button
                  type="button"
                  onClick={() => setWeekOffset(0)}
                  aria-label={weekOffset === 0 ? t("cooking.week.thisWeek") : t("cooking.week.backToThis")}
                  className={`min-h-[44px] px-1 text-sm font-semibold whitespace-nowrap rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${weekOffset === 0 ? "text-accent" : "text-fg"}`}
                >
                  {weekLabel}
                </button>
                <Button variant="ghost" size="icon" aria-label={t("cooking.week.next")} onClick={() => setWeekOffset((w) => w + 1)}>
                  <ChevronRight className="rtl-mirror" size={18} aria-hidden="true" />
                </Button>
              </div>
                <CookingWeek recipes={recipes} meals={plan} settings={settings} weekOffset={weekOffset} onOpenRecipe={setOpenId} />
                </>
              ) : view === "stock" ? (
                <CookingStock />
              ) : recipes.length === 0 ? (
                <p className="text-sm text-fg-muted">{t("cooking.empty")}</p>
              ) : list.length === 0 ? (
                searchOpen && q ? (
                  <p className="text-sm text-fg-muted">{t("cooking.nothingFound", { query: q })}</p>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm text-fg-muted">{t("cooking.nothingFits", { name: filterName(filter, t) })}</p>
                    <Button variant="ghost" size="sm" className="ps-0" onClick={() => setFilterSheet(true)}>
                      <Filter size={14} aria-hidden="true" />
                      {t("cooking.otherFilter")}
                    </Button>
                  </div>
                )
              ) : settings.view.groupByMeal ? (
                sectionsByMeal(list, settings.meals).map((sec) => {
                  const label = sec.meal ? mealName(sec.meal, t) : t("cooking.noMeal");
                  return (
                    <section key={sec.meal?.id ?? "none"} className="space-y-2">
                      <h2 className="text-xs font-semibold text-fg-muted">
                        {label} <span className="font-medium">· {sec.recipes.length}</span>
                      </h2>
                      {block(sec.recipes, label)}
                    </section>
                  );
                })
              ) : (
                block(list, t("cooking.title"))
              )}
              {view === "recipes" && searchOpen && q.length > 1 && (
                <NetSearchBlock
                  query={q}
                  recipes={recipes}
                  settings={settings}
                  onOpen={setOpenId}
                  onChooseSources={() => setSettingsOpen({ section: "sources" })}
                />
              )}
            </div>
          </div>
        </div>
  );
  const editNode = editing ? (
        <CookingRecipeForm
          key={editing.recipe?.id ?? "new"}
          recipe={editing.recipe}
          prefill={editing.prefill}
          settings={settings}
          onClose={() => setEditing(null)}
          onSave={saveRecipe}
        />
  ) : null;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <ColumnFrame
        module="cooking"
        unsaved={replace.unsaved}
        levels={[
          { id: "list", title: t("cooking.title"), node: listNode },
          ...(opened ? [{ id: "recipe", key: opened.id, title: opened.name, node: recipeNode }] : []),
          ...(editNode ? [{ id: "edit", key: editing?.recipe?.id ?? "new", title: t(editing?.recipe ? "cooking.formEditTitle" : "cooking.formNewTitle"), node: editNode, headerless: true }] : []),
        ]}
      />
      {replace.dialog}

      <CookingFilterSheet
        open={filterSheet}
        recipes={recipes}
        settings={settings}
        activeId={filter?.id ?? null}
        onPick={(id) => { setFilterId(id); setFilterSheet(false); }}
        onEdit={(f) => { setFilterSheet(false); setFilterEditing({ filter: f }); }}
        onClose={() => setFilterSheet(false)}
      />
      {filterEditing && (
        <CookingFilterEditor
          filter={filterEditing.filter}
          recipes={recipes}
          settings={settings}
          onBack={() => { setFilterEditing(null); setFilterSheet(true); }}
          onSave={(f) => {
            const ok = saveFilter(f);
            if (ok) setFilterSheet(true);
            return ok;
          }}
          onDelete={(f) => { deleteFilter(f); setFilterSheet(true); }}
        />
      )}
      {planning && <AddToWeekSheet recipe={planning} settings={settings} onClose={() => setPlanning(null)} />}
      {adding && (
        <AddRecipeSheet
          onClose={() => setAdding(false)}
          onSelf={() => { setAdding(false); setEditing({ recipe: null }); }}
          onLink={isNativeHttpAvailable() ? () => { setAdding(false); setLinkOpen(true); } : undefined}
          onPhoto={() => { setAdding(false); setPhotoOpen(true); }}
        />
      )}
      {photoOpen && (
        <PhotoImportSheet
          onClose={() => setPhotoOpen(false)}
          onTake={(prefill) => { setPhotoOpen(false); setEditing({ recipe: null, prefill }); }}
        />
      )}
      {linkOpen && (
        <LinkImportSheet
          onClose={() => setLinkOpen(false)}
          onTake={(prefill) => { setLinkOpen(false); setEditing({ recipe: null, prefill }); }}
        />
      )}
    </div>
  );
}
