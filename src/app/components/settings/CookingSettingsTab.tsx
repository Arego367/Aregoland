import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Check, ChevronRight, GripVertical, Lock, Pencil, Signpost, Trash2, Users } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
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
import { WIKIBOOKS_SOURCE } from "@/app/lib/recipe-import";
import { DAY_LAYOUT_EVENT, loadDayLayout } from "@/app/lib/day-layout";
import CalendarSettingsTab from "./CalendarSettingsTab";
import { MealShareSheet } from "../CookingMealShare";
import { Group, SwitchRow } from "./SettingsGroup";

// Structure A (0.1.5, 0.1.61; Fassung 2, 4948f): seven groups, each a head and one
// card; a gear or filter opens the page scrolled to its group (`initialSection`).
export type CookingSettingsSection = "meals" | "sorts" | "allergens" | "view" | "sources" | "shops" | "units" | "kcal";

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
    <li ref={setNodeRef} style={{ transform, transition }} className="flex items-center gap-1 px-1">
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

/** Add line under a list: field and tick (4936). */
function AddLine({ placeholder, label, onAdd }: { placeholder: string; label: string; onAdd: (name: string) => boolean }) {
  const [value, setValue] = useState("");
  const add = () => {
    if (value.trim() && onAdd(value.trim())) setValue("");
  };
  return (
    <div className="flex items-center gap-1.5 p-3">
      <TextField className="flex-1" size="sm" ariaLabel={label} value={value} onChange={setValue} placeholder={placeholder} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
      <Button size="icon" aria-label={label} disabled={!value.trim()} onClick={add}>
        <Check size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * Einstellungen › Kochen (0.1.106, 14.2): Mahlzeiten, Sorten, Allergien, So
 * siehst du Rezepte, Rezeptquellen im Netz, Meine Läden, Kalorien. Every
 * change goes through `updateCookingSettings` and travels to the person's
 * other devices.
 */
export default function CookingSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: CookingSettingsTabProps) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<CookingSettings>(() => loadCookingSettings());
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const reload = () => setSettings(loadCookingSettings());
    window.addEventListener(COOKING_SETTINGS_EVENT, reload);
    return () => window.removeEventListener(COOKING_SETTINGS_EVENT, reload);
  }, []);
  const [alltagOpen, setAlltagOpen] = useState(false);
  // The search („Rezeptquellen wählen") names a group: the page opens scrolled to it (4948f).
  useEffect(() => {
    if (!initialSection || alltagOpen) return;
    document.getElementById(`cooking-settings-${initialSection}`)?.scrollIntoView({ block: "start" });
  }, [initialSection, alltagOpen]);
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

  // The signpost (0.1.62): Alltag's day settings page (5812) scrolled to its group „Kochen".
  if (alltagOpen) {
    return (
      <CalendarSettingsTab
        page="day"
        scrollTo="cooking"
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
  const groupId = (key: CookingSettingsSection) => `cooking-settings-${key}`;
  // Units are plain words: the row id carries a prefix so it never meets a meal's or sort's id while editing.
  const unitRowId = (unit: string) => `unit:${unit}`;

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
        <div className="max-w-lg mx-auto space-y-6">
          <InlineError>{error}</InlineError>

          <Group id={groupId("meals")} title={t("cooking.settings.mealsTitle")}>
            <SortableList items={settings.meals.map((m) => m.id)} onReorder={(a, b) => change((s) => ({ ...s, meals: moveItem(s.meals, a, b) }))}>
              <ul className="divide-y divide-line">
                <li className="flex items-center gap-1 px-1 pe-3">
                  <span className="min-h-[44px] min-w-[36px] flex items-center justify-center text-fg-muted opacity-50" aria-hidden="true">
                    <Lock size={14} />
                  </span>
                  <span className="flex-1 py-2 text-sm font-medium text-fg">{t("cooking.settings.mealAll")}</span>
                  <span className="text-xs text-fg-muted">{t("cooking.staysAlways")}</span>
                </li>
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
            <SwitchRow
              label={t("cooking.settings.mealBlocks")}
              checked={settings.mealBlocks}
              onChange={(mealBlocks) => change((s) => ({ ...s, mealBlocks }))}
            />
            <div className="p-3">
              <Button variant="secondary" block onClick={() => setSharingMeals(true)}>
                <Users size={15} aria-hidden="true" />
                {t("cooking.mealShare.open")}
              </Button>
            </div>
          </Group>

          <Group id={groupId("sorts")} title={t("cooking.settings.sortsTitle")}>
            {settings.sorts.length > 0 && (
              <SortableList items={settings.sorts.map((s) => s.id)} onReorder={(a, b) => change((s) => ({ ...s, sorts: moveItem(s.sorts, a, b) }))}>
                <ul className="divide-y divide-line">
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
            )}
            <AddLine
              label={t("cooking.settings.sortAdd")}
              placeholder={t("cooking.settings.sortAddPlaceholder")}
              onAdd={(name) => change((s) => ({ ...s, sorts: [...s.sorts, { id: newCookingId(), name }] }))}
            />
          </Group>

          <Group id={groupId("allergens")} title={t("cooking.settings.allergensTitle")}>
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
          </Group>

          <Group id={groupId("view")} title={t("cooking.settings.viewTitle")}>
            <div className="p-3">
              <ChoicePills<"tiles" | "list">
                ariaLabel={t("cooking.settings.viewMode")}
                value={settings.view.mode}
                onChange={(mode) => change((s) => ({ ...s, view: { ...s.view, mode } }))}
                options={[
                  { value: "tiles", label: t("cooking.settings.viewTiles") },
                  { value: "list", label: t("cooking.settings.viewList") },
                ]}
              />
            </div>
            <SwitchRow
              label={t("cooking.settings.viewByMeal")}
              checked={settings.view.groupByMeal}
              onChange={(groupByMeal) => change((s) => ({ ...s, view: { ...s.view, groupByMeal } }))}
            />
            <SwitchRow
              label={t("cooking.settings.viewFavoritesFirst")}
              checked={settings.view.favoritesFirst}
              onChange={(favoritesFirst) => change((s) => ({ ...s, view: { ...s.view, favoritesFirst } }))}
            />
          </Group>

          <Group id={groupId("sources")} title={t("cooking.settings.sourcesTitle")}>
            <SwitchRow
              label={WIKIBOOKS_SOURCE}
              checked={settings.sources.wikibooks}
              onChange={(wikibooks) => change((s) => ({ ...s, sources: { ...s.sources, wikibooks } }))}
            />
          </Group>

          <Group id={groupId("shops")} title={t("cooking.settings.shopsTitle")}>
            {settings.shops.length > 0 && (
              <SortableList items={settings.shops} onReorder={(a, b) => change((s) => ({ ...s, shops: moveItem(s.shops, a, b) }))}>
                <ul className="divide-y divide-line">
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
          </Group>

          <Group id={groupId("units")} title={t("cooking.settings.unitsTitle")} hint={t("cooking.settings.unitsHint")}>
            {settings.units.length > 0 && (
              <SortableList items={settings.units.map(unitRowId)} onReorder={(a, b) => change((s) => ({ ...s, units: moveItem(s.units, a, b) }))}>
                <ul className="divide-y divide-line">
                  {settings.units.map((unit) => (
                    <ListRow
                      key={unit}
                      row={{ id: unitRowId(unit), label: unit }}
                      withTimes={false}
                      editing={editing === unitRowId(unit)}
                      onEdit={() => setEditing(unitRowId(unit))}
                      onSave={(name) => {
                        const next = name.trim();
                        // A rename onto another own unit would make two of one: the store keeps them unique anyway.
                        const ok = change((s) => ({ ...s, units: s.units.map((x) => (x === unit ? next : x)) }));
                        if (ok) setEditing(null);
                      }}
                      onDelete={() => change((s) => ({ ...s, units: s.units.filter((x) => x !== unit) }))}
                    />
                  ))}
                </ul>
              </SortableList>
            )}
            <AddLine
              label={t("cooking.settings.unitAdd")}
              placeholder={t("cooking.unitNewPlaceholder")}
              onAdd={(name) => {
                if (settings.units.some((s) => s.toLocaleLowerCase() === name.toLocaleLowerCase())) return true;
                return change((s) => ({ ...s, units: [...s.units, name] }));
              }}
            />
          </Group>

          <Group id={groupId("kcal")} title={t("cooking.settings.kcalTitle")}>
            <SwitchRow
              label={t("cooking.settings.kcalCount")}
              checked={settings.kcal}
              onChange={(kcal) => change((s) => ({ ...s, kcal }))}
            />
          </Group>

          <Group title={t("cooking.settings.elsewhere")}>
            <button
              type="button"
              onClick={() => setAlltagOpen(true)}
              className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 min-h-[56px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
          </Group>
        </div>
      </div>
      {sharingMeals && <MealShareSheet meals={settings.meals} onClose={() => setSharingMeals(false)} />}
    </div>
  );
}
