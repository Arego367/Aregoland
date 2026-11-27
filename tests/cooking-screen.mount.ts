/**
 * Test helper for `cooking-screen.spec.ts` (0.1.106). Mounts the REAL Kochen
 * screen with three recipes: Pfannkuchen (Frühstück + Abendessen, favourite),
 * Müsli (Frühstück, Haselnüsse) and Kartoffelsalat (no meal). `details`
 * adds Linsensuppe: an ingredient note and a step with minutes (5283h).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CookingScreen from '@/app/components/CookingScreen';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { addRecipe, initRecipesSync, loadRecipes } from '@/app/lib/recipes';
import { initCookingSettingsSync, loadCookingSettings } from '@/app/lib/cooking-settings';
import { initMealPlanSync, loadMealPlan } from '@/app/lib/meal-plan';
import { initShoppingListSync, loadShoppingItems } from '@/app/lib/shopping-list';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens its screens only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'cooking-host';

export async function mountCooking(opts: { empty?: boolean; details?: boolean } = {}): Promise<void> {
  localStorage.removeItem('aregoland_recipes');
  localStorage.removeItem('aregoland_cooking_settings');
  localStorage.removeItem('aregoland_meal_plan');
  localStorage.removeItem('aregoland_shopping_pantry');
  localStorage.removeItem('aregoland_shopping_items');
  localStorage.removeItem('aregoland_day_layout');
  initRecipesSync();
  initMealPlanSync();
  initShoppingListSync();
  initCookingSettingsSync();
  if (!opts.empty) {
    addRecipe({
      name: 'Pfannkuchen', meals: ['breakfast', 'dinner'], sorts: ['vegetarian', 'sweet'], favorite: true, servings: 2,
      ingredients: [{ id: 'a', name: 'Mehl', store: 'Aldi', amount: '250 g' }, { id: 'b', name: 'Milch', store: 'Aldi', amount: '500 ml' }, { id: 'c', name: 'Eier', amount: '3 Stück' }],
      steps: ['Alles verrühren, 10 Minuten ruhen lassen.', 'Dünn in der Pfanne ausbacken.'],
    });
    addRecipe({ name: 'Müsli', meals: ['breakfast'], sorts: ['vegetarian', 'quick'], servings: 1, ingredients: [{ id: 'd', name: 'Haselnüsse', amount: '20 g' }], steps: [] });
    addRecipe({ name: 'Kartoffelsalat', sorts: ['side'], ingredients: [] });
  }
  if (opts.details) {
    addRecipe({
      name: 'Linsensuppe', servings: 2,
      ingredients: [{ id: 'l1', name: 'Zwiebel', amount: '1 Stück', note: 'fein gehackt' }, { id: 'l2', name: 'Linsen', amount: '200 g' }],
      steps: ['Zwiebel anschwitzen.', 'Linsen dazu und kochen.'],
      stepDetails: [{}, { minutes: 20 }],
    });
  }
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(
    React.createElement(React.Fragment, null,
      React.createElement(CookingScreen, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop }),
      React.createElement(AppToastHost),
    ),
  );
  await new Promise(resolve => setTimeout(resolve, 80));
}

export function recipeNames(): string[] {
  return loadRecipes().map((r) => r.name).sort();
}

export function settingsNow() {
  return loadCookingSettings();
}

export function planNow(): string[] {
  const recipes = loadRecipes();
  return loadMealPlan().map((e) => `${recipes.find((r) => r.id === e.recipeId)?.name ?? e.title}|${e.meal ?? ''}`);
}

export function listNow(): string[] {
  return loadShoppingItems().filter((i) => !i.removed).map((i) => i.key).sort();
}

export function recipeAmounts(name: string): string[] {
  const r = loadRecipes().find((x) => x.name === name);
  return r ? [String(r.servings), ...(r.ingredients ?? []).map((i) => i.amount ?? '')] : [];
}
