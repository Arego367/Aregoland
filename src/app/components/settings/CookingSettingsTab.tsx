import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Check, ChevronRight, Eye, Globe, Flame, GripVertical, Lock, Pencil, Plus, ShieldAlert, Signpost, Store, Tags, Trash2, Users, Utensils } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import ChoicePills from "../ChoicePills";
import MultiSelect from "../MultiSelect";
import TextField from "../TextField";
import Button from "../Button";
import InlineError from "../InlineError";
import { SortableList, moveItem, useSortableItem } from "../ui/DragDrop";
import { ALLERGEN_KEYS, type AllergenKey } from "@/app/lib/allergens";
import {
  COOKING_SETTINGS_EVENT,
  loadCookingSettings,
  newCookingId,
  updateCookingSettings,
  type CookingMeal,
  type CookingSettings,
  type CookingSort,
} from "@/app/lib/cooking-settings";
import { allergenName, mealName, sortName } from "@/app/lib/cooking-labels";
import { syncMealTimeBlocks } from "@/app/lib/cooking-blocks";
import { WIKIBOOKS_LICENCE, WIKIBOOKS_SOURCE } from "@/app/lib/recipe-import";
import { DAY_LAYOUT_EVENT, loadDayLayout } from "@/app/lib/day-layout";
import CalendarSettingsTab from "./CalendarSettingsTab";
import { MealShareSheet } from "../CookingMealShare";

// Structure A (0.1.5, 0.1.61): one section open at a time, each with its summary.
export type CookingSettingsSection = "meals" | "sorts" | "allergens" | "view" | "sources" | "shops" | "kcal";

interface CookingSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  initialSection?: CookingSettingsSection | null;
}

interface EditableRow {
  id: string;
  label: string;
  /** Meals only: „07:00–07:30". */
  times?: { from?: string; to?: string };
}

/** One row of an editable list: grip, name (and times), pen, bin — or the inline editor. */
function ListRow({
  row, editing, withTimes, onEdit, onSave, onDelete,
}: {
  row: EditableRow;
  editing: boolean;
  withTimes: boolean;
  /** Missing = the row cannot be renamed (a shop: recipes name it by its words). */
  onEdit?: () => void;
  onSave: (name: string, from?: string, to?: string) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition } = useSortableItem(row.id);
  const [name, setName] = useState(row.label);
  const [from, setFrom] = useState(row.times?.from ?? "");
  const [to, setTo] = useState(row.times?.to ?? "");
  useEffect(() => {
    if (!editing) return;
    setName(row.label);
    setFrom(row.times?.from ?? "");
    setTo(row.times?.to ?? "");
  }, [editing, row.label, row.times?.from, row.times?.to]);
  return (
    <li ref={setNodeRef} style={{ transform, transition }} className="flex items-center gap-1 rounded-xl border border-line bg-surface-2 pe-1">
      <button
        type="button"
        {...handleProps}
        aria-label={t("dragSort.handle", { name: row.label })}
        className="text-fg-muted cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[36px] flex items-center justify-center"
      >
        <GripVertical size={16} aria-hidden="true" />
      </button>
      {editing ? (
        <>
          <span className="flex-1 min-w-0 py-1.5 space-y-1.5">
            <TextField size="sm" ariaLabel={t("cooking.formName")} value={name} onChange={setName} autoFocus />
            {withTimes && (
              <span className="grid grid-cols-2 gap-1.5">
                <TextField form="time" size="sm" label={t("cooking.settings.from")} value={from} onChange={setFrom} />
                <TextField form="time" size="sm" label={t("cooking.settings.to")} value={to} onChange={setTo} />
              </span>
            )}
          </span>
          <Button variant="ghost" size="icon" aria-label={t("cooking.settings.takeOver")} disabled={!name.trim()} onClick={() => onSave(name, from || undefined, to || undefined)}>
            <Check size={16} aria-hidden="true" />
          </Button>
        </>
      ) : (
        <>
          <span className="flex-1 min-w-0 py-2">
            <span className="block text-sm font-medium text-fg truncate">{row.label}</span>
            {withTimes && row.times?.from && row.times?.to && (
              <span className="block text-xs text-fg-muted">{row.times.from}–{row.times.to}</span>
            )}
          </span>
          {onEdit && (
            <Button variant="ghost" size="icon" aria-label={t("cooking.settings.renameAria", { name: row.label })} onClick={onEdit}>
              <Pencil size={15} aria-hidden="true" />
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={t("cooking.settings.removeAria", { name: row.label })} onClick={onDelete}>
            <Trash2 size={15} aria-hidden="true" />
          </Button>
        </>
      )}
    </li>
  );
}

/** Add line under a list: field and „+". */
function AddLine({ placeholder, label, onAdd }: { placeholder: string; label: string; onAdd: (name: string) => boolean }) {
  const [value, setValue] = useState("");
  const add = () => {
    if (value.trim() && onAdd(value.trim())) setValue("");
  };
  return (
    <div className="flex items-center gap-1.5">
      <TextField className="flex-1" size="sm" ariaLabel={label} value={value} onChange={setValue} placeholder={placeholder} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
      <Button variant="secondary" size="icon" aria-label={label} disabled={!value.trim()} onClick={add}>
        <Plus size={18} aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * Einstellungen › Kochen (0.1.106): Mahlzeiten, Sorten, Allergien, So siehst du
 * Rezepte, Meine Läden, Kalorien. Every change goes through
 * `updateCookingSettings` and travels to the person's other devices.
 */
export default function CookingSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: CookingSettingsTabProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<CookingSettingsSection | null>(initialSection ?? "meals");
  const [settings, setSettings] = useState<CookingSettings>(() => loadCookingSettings());
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const reload = () => setSettings(loadCookingSettings());
    window.addEventListener(COOKING_SETTINGS_EVENT, reload);
    return () => window.removeEventListener(COOKING_SETTINGS_EVENT, reload);
  }, []);
  const toggle = (key: CookingSettingsSection) => {
    setOpen((cur) => (cur === key ? null : key));
    setEditing(null);
  };
  const [alltagOpen, setAlltagOpen] = useState(false);
  const [sharingMeals, setSharingMeals] = useState(false);
  const [cookingInAlltag, setCookingInAlltag] = useState(() => loadDayLayout().cooking.use);
  useEffect(() => {
    const reload = () => setCookingInAlltag(loadDayLayout().cooking.use);
    window.addEventListener(DAY_LAYOUT_EVENT, reload);
    return () => window.removeEventListener(DAY_LAYOUT_EVENT, reload);
  }, []);
  const change = (fn: (s: CookingSettings) => CookingSettings): boolean => {
    const ok = updateCookingSettings(fn);
    const now = loadCookingSettings();
    setSettings(now);
    setError(ok ? null : t("cooking.notSaved"));
    // „Als Zeitblöcke in Alltag": the blocks follow every change of the meals.
    if (ok) syncMealTimeBlocks(now, (m) => mealName(m, t));
    return ok;
  };

  // The signpost (0.1.62): Einstellungen › Alltag with its section „Kochen" open.
  if (alltagOpen) {
    return (
      <CalendarSettingsTab
        initialSection="cooking"
        onBack={() => setAlltagOpen(false)}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
    );
  }

  const mealRows: EditableRow[] = settings.meals.map((m) => ({ id: m.id, label: mealName(m, t), times: { from: m.from, to: m.to } }));
  const sortRows: EditableRow[] = settings.sorts.map((s) => ({ id: s.id, label: sortName(s, t) }));
  const renamed = <T extends { name?: string; factory?: string }>(item: T, label: string, factoryLabel: string | null): T => {
    const next = { ...item };
    // Unchanged factory names keep following the app's language.
    if (factoryLabel !== null && label === factoryLabel) delete next.name;
    else next.name = label;
    return next;
  };

  const lockRow = (
    <li className="flex items-center gap-1 rounded-xl border border-line bg-surface-2 pe-3">
      <span className="min-h-[44px] min-w-[36px] flex items-center justify-center text-fg-muted opacity-50" aria-hidden="true">
        <Lock size={14} />
      </span>
      <span className="flex-1 py-2 text-sm font-medium text-fg">{t("cooking.settings.mealAll")}</span>
      <span className="text-xs text-fg-muted">{t("cooking.staysAlways")}</span>
    </li>
  );

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("dashboard.cooking")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          <InlineError>{error}</InlineError>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.mealsTitle")}
            subtitle={t("cooking.settings.mealsSummary", { count: settings.meals.length })}
            leading={<SectionTile icon={Utensils} tone="amber" />}
            isOpen={open === "meals"}
            onToggle={() => toggle("meals")}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("cooking.settings.mealsHint")}</p>
              <SortableList items={settings.meals.map((m) => m.id)} onReorder={(a, b) => change((s) => ({ ...s, meals: moveItem(s.meals, a, b) }))}>
                <ul className="space-y-1.5">
                  {lockRow}
                  {settings.meals.map((m: CookingMeal, i) => (
                    <ListRow
                      key={m.id}
                      row={mealRows[i]}
                      withTimes
                      editing={editing === m.id}
                      onEdit={() => setEditing(m.id)}
                      onSave={(name, from, to) => {
                        const ok = change((s) => ({
                          ...s,
                          meals: s.meals.map((x) => (x.id === m.id
                            ? { ...renamed(x, name.trim(), x.factory ? t(`cooking.meal.${x.factory}`) : null), from, to }
                            : x)),
                        }));
                        if (ok) setEditing(null);
                      }}
                      onDelete={() => change((s) => ({ ...s, meals: s.meals.filter((x) => x.id !== m.id) }))}
                    />
                  ))}
                </ul>
              </SortableList>
              <AddLine
                label={t("cooking.settings.mealAdd")}
                placeholder={t("cooking.settings.mealAddPlaceholder")}
                onAdd={(name) => change((s) => ({ ...s, meals: [...s.meals, { id: newCookingId(), name }] }))}
              />
              <SettingRow
                title={t("cooking.settings.mealBlocks")}
                hint={t("cooking.settings.mealBlocksHint")}
                checked={settings.mealBlocks}
                onChange={(mealBlocks) => change((s) => ({ ...s, mealBlocks }))}
              />
              <Button variant="secondary" block onClick={() => setSharingMeals(true)}>
                <Users size={15} aria-hidden="true" />
                {t("cooking.mealShare.open")}
              </Button>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.sortsTitle")}
            subtitle={t("cooking.settings.sortsSummary", { count: settings.sorts.length })}
            leading={<SectionTile icon={Tags} tone="amber" />}
            isOpen={open === "sorts"}
            onToggle={() => toggle("sorts")}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("cooking.settings.sortsHint")}</p>
              <SortableList items={settings.sorts.map((s) => s.id)} onReorder={(a, b) => change((s) => ({ ...s, sorts: moveItem(s.sorts, a, b) }))}>
                <ul className="space-y-1.5">
                  {settings.sorts.map((so: CookingSort, i) => (
                    <ListRow
                      key={so.id}
                      row={sortRows[i]}
                      withTimes={false}
                      editing={editing === so.id}
                      onEdit={() => setEditing(so.id)}
                      onSave={(name) => {
                        const ok = change((s) => ({
                          ...s,
                          sorts: s.sorts.map((x) => (x.id === so.id ? renamed(x, name.trim(), x.factory ? t(`cooking.sort.${x.factory}`) : null) : x)),
                        }));
                        if (ok) setEditing(null);
                      }}
                      onDelete={() => change((s) => ({ ...s, sorts: s.sorts.filter((x) => x.id !== so.id) }))}
                    />
                  ))}
                </ul>
              </SortableList>
              <AddLine
                label={t("cooking.settings.sortAdd")}
                placeholder={t("cooking.settings.sortAddPlaceholder")}
                onAdd={(name) => change((s) => ({ ...s, sorts: [...s.sorts, { id: newCookingId(), name }] }))}
              />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.allergensTitle")}
            subtitle={settings.allergens.length ? settings.allergens.map((a) => allergenName(a, t)).join(", ") : t("cooking.settings.allergensNone")}
            leading={<SectionTile icon={ShieldAlert} tone="amber" />}
            isOpen={open === "allergens"}
            onToggle={() => toggle("allergens")}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("cooking.settings.allergensHint")}</p>
              <MultiSelect<AllergenKey>
                ariaLabel={t("cooking.settings.allergensTitle")}
                form="list"
                options={ALLERGEN_KEYS.map((a) => ({ value: a, label: allergenName(a, t) }))}
                value={settings.allergens}
                onChange={(allergens) => change((s) => ({ ...s, allergens }))}
              />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.viewTitle")}
            subtitle={`${settings.view.mode === "tiles" ? t("cooking.settings.viewTiles") : t("cooking.settings.viewList")}${settings.view.groupByMeal ? ` · ${t("cooking.settings.viewByMealShort")}` : ""}`}
            leading={<SectionTile icon={Eye} tone="amber" />}
            isOpen={open === "view"}
            onToggle={() => toggle("view")}
          >
            <div className="p-3 space-y-3">
              <ChoicePills<"tiles" | "list">
                ariaLabel={t("cooking.settings.viewMode")}
                value={settings.view.mode}
                onChange={(mode) => change((s) => ({ ...s, view: { ...s.view, mode } }))}
                options={[
                  { value: "tiles", label: t("cooking.settings.viewTiles") },
                  { value: "list", label: t("cooking.settings.viewList") },
                ]}
              />
              <SettingRow
                title={t("cooking.settings.viewByMeal")}
                hint={t("cooking.settings.viewByMealHint")}
                checked={settings.view.groupByMeal}
                onChange={(groupByMeal) => change((s) => ({ ...s, view: { ...s.view, groupByMeal } }))}
              />
              <SettingRow
                title={t("cooking.settings.viewFavoritesFirst")}
                checked={settings.view.favoritesFirst}
                onChange={(favoritesFirst) => change((s) => ({ ...s, view: { ...s.view, favoritesFirst } }))}
              />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.sourcesTitle")}
            subtitle={settings.sources.wikibooks ? t("cooking.settings.sourcesOne") : t("cooking.settings.sourcesNone")}
            leading={<SectionTile icon={Globe} tone="amber" />}
            isOpen={open === "sources"}
            onToggle={() => toggle("sources")}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("cooking.settings.sourcesHint")}</p>
              <SettingRow
                title={WIKIBOOKS_SOURCE}
                hint={t("cooking.settings.sourceLicence", { licence: WIKIBOOKS_LICENCE })}
                checked={settings.sources.wikibooks}
                onChange={(wikibooks) => change((s) => ({ ...s, sources: { ...s.sources, wikibooks } }))}
              />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.shopsTitle")}
            subtitle={t("cooking.settings.shopsSummary", { count: settings.shops.length })}
            leading={<SectionTile icon={Store} tone="amber" />}
            isOpen={open === "shops"}
            onToggle={() => toggle("shops")}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted">{t("cooking.settings.shopsHint")}</p>
              {settings.shops.length > 0 && (
                <SortableList items={settings.shops} onReorder={(a, b) => change((s) => ({ ...s, shops: moveItem(s.shops, a, b) }))}>
                  <ul className="space-y-1.5">
                    {settings.shops.map((shop) => (
                      <ListRow
                        key={shop}
                        row={{ id: shop, label: shop }}
                        withTimes={false}
                        editing={false}
                        onSave={() => {}}
                        onDelete={() => change((s) => ({ ...s, shops: s.shops.filter((x) => x !== shop) }))}
                      />
                    ))}
                  </ul>
                </SortableList>
              )}
              <AddLine
                label={t("cooking.settings.shopAdd")}
                placeholder={t("cooking.shopNewPlaceholder")}
                onAdd={(name) => {
                  if (settings.shops.some((s) => s.toLocaleLowerCase() === name.toLocaleLowerCase())) return true;
                  return change((s) => ({ ...s, shops: [...s.shops, name] }));
                }}
              />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("cooking.settings.kcalTitle")}
            subtitle={settings.kcal ? t("cooking.settings.on") : t("cooking.settings.off")}
            leading={<SectionTile icon={Flame} tone="amber" />}
            isOpen={open === "kcal"}
            onToggle={() => toggle("kcal")}
          >
            <div className="p-3">
              <SettingRow
                title={t("cooking.settings.kcalCount")}
                hint={t("cooking.settings.kcalHint")}
                checked={settings.kcal}
                onChange={(kcal) => change((s) => ({ ...s, kcal }))}
              />
            </div>
          </CollapsibleSection>

          <p className="text-xs font-semibold text-fg-muted pt-2">{t("cooking.settings.elsewhere")}</p>
          <button
            type="button"
            onClick={() => setAlltagOpen(true)}
            className="w-full flex items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2.5 min-h-[56px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Signpost size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="block text-sm text-fg">{t("cooking.settings.inAlltag")}</span>
              <span className="block text-xs text-fg-muted">
                {t("cooking.settings.inAlltagWhere", { state: cookingInAlltag ? t("cooking.settings.on") : t("cooking.settings.off") })}
              </span>
            </span>
            <ChevronRight className="rtl-mirror text-fg-muted" size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {sharingMeals && <MealShareSheet meals={settings.meals} onClose={() => setSharingMeals(false)} />}
    </div>
  );
}
