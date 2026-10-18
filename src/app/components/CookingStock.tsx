import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, ConfirmDialog, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import ChoicePills from "./ChoicePills";
import AddEntryButton from "./AddEntryButton";
import { showAppToast } from "@/app/lib/app-toast";
import { cookingShopsIngredients } from "@/app/lib/day-layout";
import {
  SHOPPING_CHANGED_EVENT,
  addManualItem,
  isBought,
  loadPantry,
  loadShoppingItems,
  normalizeName,
  pantryStateOf,
  reconcileFromMealPlan,
  removeFromPantry,
  setPantryState,
  type PantryEntry,
  type PantryState,
} from "@/app/lib/shopping-list";

/**
 * The view „Vorräte" (0.1.106): what the person has at home, each „da",
 * „knapp" or „leer". „da" never goes onto the shopping list; switching to
 * „leer" puts it there (with the Alltag option). It is the shopping list's
 * former „Immer im Vorrat" — the same store, now with a state.
 */
export function CookingStock() {
  const { t, i18n } = useTranslation();
  const [stock, setStock] = useState<PantryEntry[]>(() => loadPantry());
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<PantryEntry | null>(null);
  useEffect(() => {
    const reload = () => setStock(loadPantry());
    window.addEventListener(SHOPPING_CHANGED_EVENT, reload);
    return () => window.removeEventListener(SHOPPING_CHANGED_EVENT, reload);
  }, []);
  const refuse = () => showAppToast({ type: "danger", text: t("cooking.notSaved") });
  const sorted = [...stock].sort((a, b) => a.name.localeCompare(b.name, i18n.language));

  const change = (entry: PantryEntry, state: PantryState) => {
    if (!setPantryState(entry.name, state)) { refuse(); return; }
    // „da" takes a projected ingredient off the list again, „leer" lets it back.
    reconcileFromMealPlan();
    if (state !== "empty") return;
    if (!cookingShopsIngredients()) {
      showAppToast({ type: "info", text: t("cooking.stock.wouldList", { name: entry.name }) });
      return;
    }
    const open = loadShoppingItems().some((it) => it.key === normalizeName(entry.name) && !it.removed && !isBought(it));
    if (!open && !addManualItem({ name: entry.name })) { refuse(); return; }
    showAppToast({ type: "success", text: t("cooking.stock.listed", { name: entry.name }) });
  };

  const add = () => {
    const n = name.trim();
    if (!n) return;
    if (!setPantryState(n, "full")) { refuse(); return; }
    reconcileFromMealPlan();
    setName("");
    setAdding(false);
  };

  const states: { value: PantryState; label: string }[] = [
    { value: "full", label: t("cooking.stock.full") },
    { value: "low", label: t("cooking.stock.low") },
    { value: "empty", label: t("cooking.stock.empty") },
  ];

  return (
    <div className="space-y-3">
      <p className="text-xs text-fg-muted">{t("cooking.stock.hint")}</p>
      {sorted.length === 0 ? (
        <p className="text-sm text-fg-muted">{t("cooking.stock.none")}</p>
      ) : (
        <ul className="rounded-2xl border border-line bg-surface px-3 divide-y divide-line" aria-label={t("cooking.viewStock")}>
          {sorted.map((p) => (
            <li key={p.id} className="flex items-center gap-2 py-2">
              <span className="flex-1 min-w-0 text-sm text-fg truncate">{p.name}</span>
              <ChoicePills<PantryState>
                className="shrink-0 w-[180px]"
                ariaLabel={t("cooking.stock.stateAria", { name: p.name })}
                value={pantryStateOf(p)}
                onChange={(s) => change(p, s)}
                options={states}
              />
              <Button variant="ghost" size="icon" aria-label={t("cooking.stock.removeAria", { name: p.name })} onClick={() => setRemoving(p)}>
                <Trash2 size={15} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <AddEntryButton label={t("cooking.stock.add")} onClick={() => { setName(""); setAdding(true); }} />

      <CenteredDialog open={adding} onClose={() => setAdding(false)} size="sm">
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold">{t("cooking.stock.newTitle")}</DialogTitle>
          <TextField
            label={t("cooking.formName")}
            value={name}
            onChange={setName}
            placeholder={t("cooking.stock.newPlaceholder")}
            autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          />
          <Button block onClick={add} disabled={!name.trim()}>{t("cooking.stock.newCreate")}</Button>
        </div>
      </CenteredDialog>
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => { if (!o) setRemoving(null); }}
          title={t("cooking.stock.removeConfirm", { name: removing.name })}
          confirmLabel={t("cooking.stock.remove")}
          variant="delete"
          finalDescription={t("cooking.stock.removeFinal")}
          onConfirm={() => {
            removeFromPantry(removing.id);
            reconcileFromMealPlan();
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}
