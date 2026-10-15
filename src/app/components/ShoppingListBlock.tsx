/**
 * The shopping list as a list under „Listen" (5.62, 3240u, 3300b) — it is a
 * kind of list now, no longer an entry in the profile menu. Same picture as a
 * list there: head with name, count and pen; below the entries, grouped by
 * store, each with its „gekauft" tick. The pen opens the shopping list's own
 * sheet (share with the household, pantry, tidy up, take it out of „Listen").
 */

import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, ShoppingCart, Store } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import ShoppingListManager, { AddItemForm, ShoppingRow } from "./ShoppingListManager";
import {
  groupByStore,
  isBought,
  loadShoppingItems,
  reconcileFromMealPlan,
  SHOPPING_CHANGED_EVENT,
} from "@/app/lib/shopping-list";
import { MEAL_PLAN_CHANGED_EVENT } from "@/app/lib/meal-plan";
import { RECIPES_CHANGED_EVENT } from "@/app/lib/recipes";
import { ownShareableName } from "@/app/lib/app-helpers";
import type { ShoppingItem } from "@/app/types";

export default function ShoppingListBlock({ myDeviceId }: { myDeviceId: string }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ShoppingItem[]>(() => loadShoppingItems().filter((i) => !i.removed));
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const myName = useMemo(() => ownShareableName(), []);

  useEffect(() => {
    const refresh = () => setItems(loadShoppingItems().filter((i) => !i.removed));
    const reconcileAndRefresh = () => {
      reconcileFromMealPlan();
      refresh();
    };
    reconcileAndRefresh();
    window.addEventListener(SHOPPING_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener(MEAL_PLAN_CHANGED_EVENT, reconcileAndRefresh);
    window.addEventListener(RECIPES_CHANGED_EVENT, reconcileAndRefresh);
    return () => {
      window.removeEventListener(SHOPPING_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener(MEAL_PLAN_CHANGED_EVENT, reconcileAndRefresh);
      window.removeEventListener(RECIPES_CHANGED_EVENT, reconcileAndRefresh);
    };
  }, []);

  const groups = useMemo(() => groupByStore(items), [items]);
  const open = items.filter((i) => !isBought(i)).length;

  return (
    <div>
      <div className="flex items-stretch">
        <div className="flex-1 min-w-0 flex items-center gap-2 px-4 py-2.5">
          <ShoppingCart size={18} className="shrink-0 text-warning" aria-hidden="true" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-fg truncate">{t("shopping.title")}</span>
            <span className="block text-xs text-fg-muted">{t("day.bubbleCount", { open, total: items.length })}</span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => setManaging(true)}
          aria-label={t("day.shoppingEdit")}
          className="px-3 min-w-[44px] text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="px-2 pb-2 space-y-2">
        {items.length === 0 && (
          <p className="text-sm text-fg-muted italic px-2">{t("shopping.empty")}</p>
        )}
        {groups.map((g) => (
          <div key={g.store || "__any__"} className="space-y-1.5">
            <div className="flex items-center gap-1.5 px-2">
              <Store size={12} className="text-fg-muted shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-wider text-fg-muted truncate">
                {g.store || t("shopping.storeAny")}
              </span>
            </div>
            {g.items.map((it) => (
              <ShoppingRow key={it.id} item={it} myDeviceId={myDeviceId} myName={myName} />
            ))}
          </div>
        ))}
        {adding ? (
          <AddItemForm onDone={() => setAdding(false)} />
        ) : (
          <Button variant="ghost" size="sm" block onClick={() => setAdding(true)} className="justify-start">
            <Plus size={14} aria-hidden="true" /> {t("day.addItem")}
          </Button>
        )}
        <p className="text-xs text-fg-muted px-2">{t("day.shoppingFromMeals")}</p>
      </div>
      {managing && <ShoppingListManager onClose={() => setManaging(false)} />}
    </div>
  );
}
