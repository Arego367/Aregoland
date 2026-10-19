/**
 * Ways into Kochen from elsewhere (Alltag's Essen card, „Woche planen", the
 * shopping list's Vorräte signpost). One window event the app shell answers by
 * opening the tile — the callers need not know how screens are switched.
 */

export const OPEN_COOKING_EVENT = "aregoland-open-cooking";

export type CookingView = "recipes" | "week" | "stock";

export interface OpenCookingDetail {
  view?: CookingView;
  /** Open this recipe's page right away. */
  recipeId?: string;
}

export function openCooking(detail: OpenCookingDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenCookingDetail>(OPEN_COOKING_EVENT, { detail }));
}

/** Kochen › Teilen › „In einer Gruppe anbieten": Kreis opens the group with the offer sheet on this recipe (0.1.107). */
export const OPEN_FOOD_OFFER_EVENT = "aregoland-open-food-offer";

export interface OpenFoodOfferDetail {
  groupId: string;
  recipeId: string;
}

export function openFoodOfferInGroup(detail: OpenFoodOfferDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenFoodOfferDetail>(OPEN_FOOD_OFFER_EVENT, { detail }));
}
