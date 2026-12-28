import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { addRecipe, findRecipeByName, loadRecipes, removeRecipe, updateRecipe } from '@/app/lib/recipes';
import { addMeal, getMealsForDay, mealDisplayName, removeMeal } from '@/app/lib/meal-plan';
import { loadCookingSettings, normalizeCookingSettings, updateCookingSettings } from '@/app/lib/cooking-settings';
import { cleanMeals, suggestionBlocksPlan, type MealSuggestion } from '@/app/lib/meal-suggestions';
import { todayIso } from '@/app/lib/shopping-list';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 3731d (card 14): Kochen as this device's core keeps it (cards module,
 * 0.134.5). A recipe is written and found again by its name, typed loosely; a
 * meal planned on it today shows the recipe's live name after a rename; the
 * calorie switch of Settings › Kochen goes over and comes back as it was; the
 * shared meals' rules keep only meals with a time and lay one daily block
 * „Essen" each. The recipe and the meal it writes are gone at the end; between
 * own devices they travel and their deletes follow, as any recipe's do.
 */
export default scenarioOf({
  id: 'connection.cooking',
  texts: {
    title: 'Kochen: Rezept, Wochenplan, Einstellungen',
    steps: {
      recipe: 'Rezept anlegen und am Namen finden',
      plan: 'Rezept für heute in den Plan legen',
      rename: 'Plan zeigt den neuen Rezept-Namen',
      settings: 'Kalorien-Schalter umlegen und zurück',
      share: 'Geteilte Mahlzeiten werden Zeitblöcke',
      delete: 'Essen und Rezept löschen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const name = `Testlauf ${nonce}`;
    let recipeId = '';
    let mealId = '';
    try {
      await ctx.step('recipe', async () => {
        const recipe = addRecipe({ name, ingredients: [], servings: 2 });
        if (!recipe) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = recipe.id;
        if (!loadRecipes().some((r) => r.id === recipeId)) throw new Error('the recipe does not read back');
        const found = findRecipeByName(loadRecipes(), `  ${name.toUpperCase()}  `);
        if (found?.id !== recipeId) throw new Error(`the name match found ${found ? JSON.stringify(found.name) : 'nothing'}`);
      });
      const today = todayIso();
      await ctx.step('plan', async () => {
        const meal = addMeal({ date: today, title: name, recipeId });
        if (!meal) throw new Error('the meal lies nowhere');
        mealId = meal.id;
        if (!getMealsForDay(today).some((m) => m.id === mealId)) throw new Error(`the meal is not on ${today}`);
      });
      await ctx.step('rename', async () => {
        const renamed = `${name} neu`;
        if (!updateRecipe(recipeId, { name: renamed })) throw new Error('the rename lies nowhere');
        const meal = getMealsForDay(today).find((m) => m.id === mealId);
        if (!meal) throw new Error('the meal went with the rename');
        const shown = mealDisplayName(meal, loadRecipes());
        if (shown !== renamed) throw new Error(`the plan shows ${JSON.stringify(shown)}, not the recipe's new name`);
      });
      await ctx.step('settings', async () => {
        const before = loadCookingSettings().kcal;
        try {
          if (!updateCookingSettings((s) => ({ ...s, kcal: !before }))) throw new Error('the switch lies nowhere');
          if (loadCookingSettings().kcal === before) throw new Error('the calorie switch did not change');
        } finally {
          if (loadCookingSettings().kcal !== before) updateCookingSettings((s) => ({ ...s, kcal: before }));
        }
        if (loadCookingSettings().kcal !== before) throw new Error('the calorie switch did not come back as it was');
        const made = normalizeCookingSettings({ kcal: true, stranger: 1 });
        if ('stranger' in made || made.kcal !== true || !Array.isArray(made.meals)) throw new Error(`a stored value is not made whole: ${JSON.stringify(Object.keys(made))}`);
      });
      await ctx.step('share', async () => {
        const meals = cleanMeals([{ name: 'Mittagessen', from: '12:00', to: '13:00' }, { name: 'Ohne Zeit' }, { from: '18:00', to: '19:00' }]);
        if (JSON.stringify(meals) !== '[{"name":"Mittagessen","from":"12:00","to":"13:00"}]') throw new Error(`the shared meals are ${JSON.stringify(meals)}`);
        const suggestion: MealSuggestion = { id: `s-${nonce}`, fromDeviceId: `d-${nonce}`, meals, sentAt: new Date().toISOString() };
        const blocks = suggestionBlocksPlan([], suggestion);
        if (blocks.length !== 1) throw new Error(`${blocks.length} blocks, not one`);
        const b = blocks[0];
        if (b.blockType !== 'meal' || b.startTime !== '12:00' || b.endTime !== '13:00' || b.daysOfWeek?.length !== 7) throw new Error(`the block is ${JSON.stringify(b)}`);
        if (suggestionBlocksPlan(blocks, suggestion).length !== 1) throw new Error('the same suggestion lays its blocks twice');
      });
      await ctx.step('delete', async () => {
        if (!removeMeal(mealId)) throw new Error('the meal delete lies nowhere');
        mealId = '';
        if (!removeRecipe(recipeId)) throw new Error('the recipe delete lies nowhere');
        if (loadRecipes().some((r) => r.id === recipeId)) throw new Error('the recipe is still there');
        recipeId = '';
      });
    } finally {
      if (mealId) removeMeal(mealId);
      if (recipeId) removeRecipe(recipeId);
    }
  },
});
