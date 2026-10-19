/**
 * Ways into Kochen from elsewhere (Alltag's Essen card, „Woche planen", the
 * shopping list's Vorräte signpost). One window event the app shell answers by
 * opening the tile — the callers need not know how screens are switched.
 */

import type { Recipe } from "@/app/types";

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

/**
 * Kochen › Teilen › „Zeigen, was ich koche" (`show`, a moment), „Rezept
 * schicken" (`send`, into the area „Essen") and „Zum Essen einladen"
 * (`invite`, a group appointment, on wish with „Wer bringt was"). Kreis
 * carries them out — it knows the group's members and their devices.
 */
export const SHARE_RECIPE_EVENT = "aregoland-share-recipe";

export interface ShareRecipeDetail {
  groupId: string;
  recipeId: string;
  action: "show" | "send" | "invite";
  /** `invite` only: the day (`YYYY-MM-DD`), the time (`HH:MM`) and whether a „Wer bringt was" list comes along. */
  invite?: { date: string; time: string; bring: boolean };
}

export function shareRecipeInGroup(detail: ShareRecipeDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ShareRecipeDetail>(SHARE_RECIPE_EVENT, { detail }));
}

/** What „Zum Essen einladen" puts into the group appointment form, and the list it brings once saved. */
export interface CircleEventPreset {
  title: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  startTime: string;
  /** „Wer bringt was" from the ingredients — created in the group only when the appointment is saved. */
  bring?: { title: string; items: string[] };
}

/** The ingredients as „Wer bringt was" items: „Hackfleisch (500 g)". */
export function bringItemsOf(recipe: Pick<Recipe, "ingredients">): string[] {
  return (recipe.ingredients ?? [])
    .map((i) => {
      const name = i.name.trim();
      const amount = i.amount?.trim();
      return name && amount ? `${name} (${amount})` : name;
    })
    .filter(Boolean);
}
