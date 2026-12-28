import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { addRecipe, findRecipeByName, loadRecipes, removeRecipe } from '@/app/lib/recipes';
import { addMeal, getMealsForDay, mealDisplayName, removeMeal, updateMeal } from '@/app/lib/meal-plan';
import { todayIso } from '@/app/lib/shopping-list';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 4979f (card 5 5.61): Alltag's „Essen" card as this device keeps its meals.
 * `free` — a meal without a recipe lies on its day only and shows its own
 * name; `link` — a typed recipe name finds the recipe (case and spaces
 * aside), the meal shows the recipe's name and keeps its own as soon as the
 * recipe is gone; `slot` — a meal slot (time block) is kept on the meal;
 * `words` — the card's bin asks with the week plan's words (4979d), the old
 * own texts are gone; `delete` — a removed meal leaves its day. What it writes
 * is gone at the end (meals and recipe travel to the own devices, their
 * deletes follow, as in connection.cooking).
 */
export default scenarioOf({
  id: 'calendar.meals',
  texts: {
    title: 'Alltag: Essen-Karte',
    steps: {
      free: 'Essen ohne Rezept steht nur an seinem Tag, mit seinem Namen',
      link: 'Getippter Rezeptname verknüpft, ohne Rezept bleibt der eigene Name',
      slot: 'Der Essens-Platz bleibt am Essen',
      words: 'Löschen fragt mit den Worten des Wochenplans',
      delete: 'Ein entferntes Essen ist an seinem Tag weg',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const today = todayIso();
    const next = new Date(`${today}T12:00:00`);
    next.setDate(next.getDate() + 1);
    const tomorrow = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    const made: string[] = [];
    let recipeId = '';
    try {
      await ctx.step('free', async () => {
        const title = `Testlauf frei ${nonce}`;
        const meal = addMeal({ date: today, title });
        if (!meal) throw storeNotSaved('das Essen', 'aregoland_meal_plan');
        made.push(meal.id);
        const mine = getMealsForDay(today).find((m) => m.id === meal.id);
        if (!mine) throw new Error(`the meal is not on ${today}`);
        if (getMealsForDay(tomorrow).some((m) => m.id === meal.id)) throw new Error(`the meal also stands on ${tomorrow}`);
        const shown = mealDisplayName(mine, loadRecipes());
        if (shown !== title) throw new Error(`a meal without recipe shows ${JSON.stringify(shown)}`);
      });
      await ctx.step('link', async () => {
        const name = `Testlauf Rezept ${nonce}`;
        const recipe = addRecipe({ name, ingredients: [] });
        if (!recipe) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = recipe.id;
        const found = findRecipeByName(loadRecipes(), `  ${name.toLowerCase()} `);
        if (found?.id !== recipeId) throw new Error(`the typed name found ${found ? JSON.stringify(found.name) : 'nothing'}`);
        const meal = addMeal({ date: today, title: 'alter Name', recipeId: found.id });
        if (!meal) throw storeNotSaved('das Essen', 'aregoland_meal_plan');
        made.push(meal.id);
        const shown = mealDisplayName(meal, loadRecipes());
        if (shown !== name) throw new Error(`a linked meal shows ${JSON.stringify(shown)}, not the recipe's name`);
        if (!removeRecipe(recipeId)) throw new Error('the recipe delete lies nowhere');
        recipeId = '';
        const kept = getMealsForDay(today).find((m) => m.id === meal.id);
        if (!kept) throw new Error('the meal went with its recipe');
        const after = mealDisplayName(kept, loadRecipes());
        if (after !== 'alter Name') throw new Error(`after the recipe is gone the meal shows ${JSON.stringify(after)}`);
      });
      await ctx.step('slot', async () => {
        const slot = `testlauf-block-${nonce}`;
        const changed = updateMeal(made[0], { timeBlockId: slot });
        if (!changed) throw storeNotSaved('der Essens-Platz', 'aregoland_meal_plan');
        const back = getMealsForDay(today).find((m) => m.id === made[0]);
        if (back?.timeBlockId !== slot) throw new Error(`the meal keeps the slot ${JSON.stringify(back?.timeBlockId)}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['cooking.week.removeConfirm', 'cooking.week.remove', 'cooking.week.removeFinal', 'cooking.week.removeYes']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
        for (const gone of ['day.mealDeleteTitle', 'day.mealDeleteFinal']) {
          if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} is still there`);
        }
      });
      await ctx.step('delete', async () => {
        for (const id of [...made]) {
          if (!removeMeal(id)) throw new Error('the meal delete lies nowhere');
          made.splice(made.indexOf(id), 1);
          if (getMealsForDay(today).some((m) => m.id === id)) throw new Error('a removed meal still stands on its day');
        }
      });
    } finally {
      for (const id of made) removeMeal(id);
      if (recipeId) removeRecipe(recipeId);
    }
  },
});
