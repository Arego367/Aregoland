/**
 * Where the shopping list stands (3300b): under „Listen", as a kind of list.
 * There is one shopping list per person (shared with the household from the
 * list itself); it stands there once it was created under „Neue Liste" →
 * „Einkaufsliste", or — for whoever used it before — as soon as it carries
 * something or is shared. „Aus Listen nehmen" in its sheet hides it again;
 * what is on it stays. Taking someone's shared list in („Annehmen") puts it
 * back (4477aau) — else the person sees nothing of what they just accepted.
 */

import { loadDayLayout, updateDayLayout } from "@/app/lib/day-layout";
import { loadShoppingItems, activeMembers } from "@/app/lib/shopping-list";

export function isShoppingListShown(): boolean {
  const chosen = loadDayLayout().shoppingList;
  if (typeof chosen === "boolean") return chosen;
  return loadShoppingItems().some((i) => !i.removed) || activeMembers().length > 0;
}

export function setShoppingListShown(shown: boolean): void {
  updateDayLayout((l) => ({ ...l, shoppingList: shown }));
}

/**
 * Someone's list was accepted by a tap (4477aau): a list hidden before stands
 * under „Listen" again. Only the tap does this — a later change by the
 * household leaves a hidden list hidden.
 */
export function showAcceptedShoppingList(): void {
  if (loadDayLayout().shoppingList === false) setShoppingListShown(true);
}
