import { test, expect } from '@playwright/test';

/**
 * 3731d: the test-device scenario `connection.cooking` (card 14) runs green in
 * a real page — a recipe written and found by name, a meal planned on it that
 * follows a rename, the calorie switch over and back, the shared meals' rules —
 * and the cookbook, the plan and Settings › Kochen are the same after it.
 */
test('cooking: green on the app, and Kochen comes back as it was', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const state = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const r = await import('/src/app/lib/recipes.ts');
    const m = await import('/src/app/lib/meal-plan.ts');
    const s = await import('/src/app/lib/cooking-settings.ts');
    return { recipes: r.loadRecipes().map((x) => x.id), plan: m.loadMealPlan().map((x) => x.id), settings: s.loadCookingSettings() };
  });
  const before = await state();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.cooking');
    if (!s) return 'missing';
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await state()).toEqual(before);
});

/** 5262: the scenario `connection.cooking-form` runs green and leaves no recipe behind. */
test('cooking-form: green on the app, no recipe left', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const ids = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    return (await import('/src/app/lib/recipes.ts')).loadRecipes().map((x) => x.id);
  });
  const before = await ids();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.cooking-form');
    if (!s) return 'missing';
    let at = '';
    try {
      await s.run({ role: 'test', signal: new AbortController().signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await ids()).toEqual(before);
});
