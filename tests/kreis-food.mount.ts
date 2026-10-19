/**
 * Test helper for `kreis-food.spec.ts` (0.1.107): the REAL area „Essen" of a
 * group window — section, offer sheet, recipe sheet — over the real store.
 */
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GroupFoodSection, FoodOfferSheet } from '@/app/components/KreisFoodSection';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { addRecipe, initRecipesSync, loadRecipes } from '@/app/lib/recipes';
import { FOOD_EVENT, createFoodOffer, initFoodOfferSync, loadFoodOffers, type FoodOffer } from '@/app/lib/food-offers';

export const HOST_ID = 'food-host';
const G = 'g-food';
const ME = { myDeviceId: 'me-device', myName: 'Aras' as never };

function Harness() {
  const [offers, setOffers] = useState<FoodOffer[]>(() => loadFoodOffers(G));
  const [sheet, setSheet] = useState<{ offer?: FoodOffer } | null>(null);
  useEffect(() => {
    const reload = () => setOffers(loadFoodOffers(G));
    window.addEventListener(FOOD_EVENT, reload);
    return () => window.removeEventListener(FOOD_EVENT, reload);
  }, []);
  return React.createElement(React.Fragment, null,
    React.createElement(GroupFoodSection, {
      offers, me: ME, canAdd: true, groupName: 'Familie',
      onCreate: () => setSheet({}), onEdit: (offer: FoodOffer) => setSheet({ offer }),
      onAnnounce: () => {}, onHide: () => {},
    }),
    sheet && React.createElement(FoodOfferSheet, { groupId: G, offer: sheet.offer, me: ME, memberDeviceIds: [], onClose: () => setSheet(null) }),
  );
}

export async function mountFood(): Promise<void> {
  for (const k of ['aregoland_recipes', 'aregoland_food_offers']) localStorage.removeItem(k);
  initRecipesSync();
  initFoodOfferSync();
  addRecipe({ name: 'Pfannkuchen', ingredients: [{ id: 'i1', name: 'Mehl', amount: '250 g' }], steps: ['Verrühren.'], servings: 2, meals: [], sorts: [] });
  // An offer by Karin with a recipe, cook still open.
  const karin = createFoodOffer(G, { title: 'Kartoffelsalat', recipe: { ingredients: [{ name: 'Kartoffeln', amount: '1 kg' }], steps: ['Kochen.', 'Mischen.'] }, iCook: false }, { deviceId: 'karin-device', name: 'Karin' as never });
  void karin;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(React.Fragment, null, React.createElement(Harness), React.createElement(AppToastHost)));
  await new Promise((r) => setTimeout(r, 80));
}

export function offersNow() {
  return loadFoodOffers(G).map((o) => ({ title: o.title, cook: o.cookDeviceId ?? '', eaters: o.eaters.filter((e) => e.on).map((e) => e.deviceId), recipe: !!o.recipe }));
}
export function recipeNames() { return loadRecipes().map((r) => r.name).sort(); }
