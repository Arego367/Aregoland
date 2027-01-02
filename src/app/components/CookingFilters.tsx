import { useState } from "react";
import { saveStopped } from "./refusal-in-view";
import { Check, Lock, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, ConfirmDialog, DialogTitle, FullScreenDialog } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import MultiSelect from "./MultiSelect";
import SettingRow from "./SettingRow";
import ChoicePills from "./ChoicePills";
import NoticeBox from "./NoticeBox";
import AddEntryButton from "./AddEntryButton";
import { countFitting } from "@/app/lib/cooking";
import { emptyFilter, newCookingId, type CookingFilter, type CookingOrigin, type CookingSettings } from "@/app/lib/cooking-settings";
import type { Recipe } from "@/app/types";
import { allergenName, filterName, filterSummary, mealName, sortName } from "@/app/lib/cooking-labels";

interface FilterSheetProps {
  open: boolean;
  recipes: Recipe[];
  settings: CookingSettings;
  /** `null` = „Alle Rezepte". */
  activeId: string | null;
  onPick: (id: string | null) => void;
  onEdit: (filter: CookingFilter | null) => void;
  onClose: () => void;
}

/**
 * The filter window (0.1.106): the saved filters, one radio row each — name,
 * plain summary, how many recipes fit. A tap applies it and closes the sheet.
 * „Alle Rezepte" always stays; every other filter has its pen.
 */
export function CookingFilterSheet({ open, recipes, settings, activeId, onPick, onEdit, onClose }: FilterSheetProps) {
  const { t } = useTranslation();
  const rows: (CookingFilter | null)[] = [null, ...settings.filters];
  return (
    <BottomSheet open={open} onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">{t("cooking.filterTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("cooking.filterHint")}</p>
        <div role="radiogroup" aria-label={t("cooking.filterTitle")} className="space-y-1.5">
          {rows.map((f) => {
            const id = f?.id ?? null;
            const on = activeId === id;
            const n = countFitting(recipes, f, settings.allergens);
            const label = filterName(f, t);
            return (
              <div key={id ?? "all"} className={`flex flex-wrap items-center gap-1 rounded-xl border ${on ? "border-accent bg-accent-soft" : "border-line bg-surface-2"}`}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onPick(id)}
                  className="flex-1 min-w-[min(100%-48px,17ch)] flex items-center gap-3 px-3 py-2.5 min-h-[56px] text-start rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className={`w-5 h-5 shrink-0 rounded-full border flex items-center justify-center ${on ? "bg-accent border-accent text-accent-fg" : "border-line-strong"}`} aria-hidden="true">
                    {on && <Check size={12} />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-fg">{label}</span>
                    <span className="block text-xs text-fg-muted">
                      {filterSummary(f, settings, t)} · {t("cooking.recipeCount", { count: n })}
                    </span>
                  </span>
                </button>
                {f ? (
                  <Button variant="ghost" size="icon" aria-label={t("cooking.filterEditAria", { name: label })} onClick={() => onEdit(f)}>
                    <Pencil size={15} aria-hidden="true" />
                  </Button>
                ) : (
                  <span className="ms-auto inline-flex items-center gap-1 px-3 pb-1 text-xs text-fg-muted">
                    <Lock size={12} aria-hidden="true" />
                    {t("cooking.staysAlways")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <AddEntryButton label={t("cooking.filterNew")} onClick={() => onEdit(null)} />
      </div>
    </BottomSheet>
  );
}

interface FilterEditorProps {
  /** `null` = a new filter. */
  filter: CookingFilter | null;
  recipes: Recipe[];
  settings: CookingSettings;
  onBack: () => void;
  /** `false` = the store refused it; the editor stays open. */
  onSave: (filter: CookingFilter) => boolean;
  onDelete: (filter: CookingFilter) => void;
}

/** The full-height filter editor (0.1.106) with its running count. */
export function CookingFilterEditor({ filter, recipes, settings, onBack, onSave, onDelete }: FilterEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<CookingFilter>(() => filter ? { ...filter } : emptyFilter(newCookingId()));
  const [name, setName] = useState(() => (filter ? filterName(filter, t) : ""));
  const [nameError, setNameError] = useState<string | undefined>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const n = countFitting(recipes, draft, settings.allergens);

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t("cooking.filterNameMissing"));
      saveStopped();
      return;
    }
    // A factory filter keeps reading in the app's language until it is really renamed.
    const factoryName = draft.factory ? t(`cooking.filterFactory.${draft.factory}`) : null;
    const next: CookingFilter = { ...draft };
    if (factoryName === trimmed) delete next.name;
    else next.name = trimmed;
    onSave(next);
  };

  return (
    <FullScreenDialog open onClose={onBack} title={filter ? t("cooking.filterEditTitle") : t("cooking.filterNewTitle")}>
      <div className="space-y-5 pb-4">
        <TextField
          label={t("cooking.formName")}
          value={name}
          onChange={(v) => {
            setName(v);
            if (nameError && v.trim()) setNameError(undefined);
          }}
          placeholder={t("cooking.filterNamePlaceholder")}
          error={nameError}
          required
        />
        {settings.meals.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-fg">{t("cooking.filterMeals")}</p>
            <p className="text-xs text-fg-muted">{t("cooking.filterMealsHint")}</p>
            <MultiSelect
              form="list"
              ariaLabel={t("cooking.filterMeals")}
              options={settings.meals.map((m) => ({ value: m.id, label: mealName(m, t) }))}
              value={draft.meals}
              onChange={(meals) => setDraft((d) => ({ ...d, meals }))}
            />
          </div>
        )}
        {settings.sorts.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-fg">{t("cooking.filterSorts")}</p>
            <p className="text-xs text-fg-muted">{t("cooking.filterSortsHint")}</p>
            <MultiSelect
              form="list"
              ariaLabel={t("cooking.filterSorts")}
              options={settings.sorts.map((s) => ({ value: s.id, label: sortName(s, t) }))}
              value={draft.sorts}
              onChange={(sorts) => setDraft((d) => ({ ...d, sorts }))}
            />
          </div>
        )}
        <SettingRow
          title={t("cooking.filterFavorites")}
          hint={t("cooking.filterFavoritesHint")}
          checked={draft.favoritesOnly}
          onChange={(favoritesOnly) => setDraft((d) => ({ ...d, favoritesOnly }))}
        />
        <SettingRow
          title={t("cooking.filterNoAllergens")}
          hint={settings.allergens.length
            ? t("cooking.filterNoAllergensHint", { list: settings.allergens.map((a) => allergenName(a, t)).join(", ") })
            : t("cooking.filterNoAllergensNone")}
          checked={draft.withoutMyAllergens}
          onChange={(withoutMyAllergens) => setDraft((d) => ({ ...d, withoutMyAllergens }))}
        />
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg">{t("cooking.filterOrigin")}</p>
          <ChoicePills<CookingOrigin>
            ariaLabel={t("cooking.filterOrigin")}
            value={draft.origin}
            onChange={(origin) => setDraft((d) => ({ ...d, origin }))}
            options={[
              { value: "any", label: t("cooking.filterOriginAny") },
              { value: "own", label: t("cooking.filterOriginOwn") },
              { value: "net", label: t("cooking.filterOriginNet") },
            ]}
          />
        </div>
        <NoticeBox tone="info">
          <strong>{t("cooking.filterFits", { count: n })}</strong> · {filterSummary(draft, settings, t)}
        </NoticeBox>
        {filter && (
          <Button variant="soft" tone="danger" block onClick={() => setConfirmDelete(true)}>
            <Trash2 size={15} aria-hidden="true" />
            {t("cooking.filterDelete")}
          </Button>
        )}
        <div className="button-row gap-3 pt-2">
          <Button variant="secondary" onClick={onBack}>{t("common.back")}</Button>
          <Button className="flex-1" onClick={save}>{t("cooking.filterSave")}</Button>
        </div>
      </div>
      {filter && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={t("cooking.filterDeleteConfirm", { name: filterName(filter, t) })}
          description={t("cooking.filterDeleteBody")}
          confirmLabel={t("cooking.delete")}
          variant="delete"
          onConfirm={() => onDelete(filter)}
        />
      )}
    </FullScreenDialog>
  );
}
