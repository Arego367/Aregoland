/**
 * Cooking rules vectors (N2 follow-up 4460h; card 14, 0.1.106): the pure rules
 * behind the recipe list, the recipe page and the saved filters, written by
 * the web app's own `cooking.ts` —
 *
 *   * servings (`servingsOf`), the person's allergens in a recipe
 *     (`myAllergensIn`), a saved filter (`recipeFits`, `countFitting`), the
 *     search (`recipeMatches`), the list as shown (`visibleRecipes`: filter,
 *     search, favourites first, by name in the locale's order), the meal
 *     sections (`sectionsByMeal`);
 *   * amounts: scaled (`scaleAmount`: decimals, fractions, roll-over of ml
 *     and g, count units in German and English with their case), split for
 *     the form and joined again (`splitAmount`, `joinAmount`);
 *   * ingredients by shop (`ingredientsByShop`), kcal per serving
 *     (`kcalPerServing`), a day shifted (`addDaysIso`: month and year ends,
 *     leap years, the clock change, years 0–99), what planning does to the
 *     shopping list (`shoppingEffect`);
 *   * values of the wrong kind where the web threw.
 *
 * Arguments as JSON text (absent = `undefined`; `stocked` is the Set's
 * members; `ranks`, for the list as shown, the names' places in the locale's
 * order as the adapter hands them to the core), the answer as JSON text or
 * the error it threw. Since 4460h
 * `cooking.ts` is an adapter over the core (card 14 part `rules`,
 * `core/tests/vectors_cooking_rules.rs`).
 */
type Step = { op: string; [k: string]: unknown };
const j = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
const val = (t: unknown) => (t === undefined ? undefined : JSON.parse(t as string));

const ing = (name: string, extra: Record<string, unknown> = {}) => ({ id: `i-${name}`, name, ...extra });
const R = {
  pancake: { id: 'r1', name: 'Pfannkuchen', ingredients: [ing('Mehl', { amount: '200 g', kcal: 700 }), ing('Milch', { amount: '300 ml', kcal: 200 }), ing('Eier', { amount: '2', kcal: 150 })], meals: ['breakfast'], sorts: ['sweet'], servings: 2, favorite: true, createdAt: 'x', updatedAt: 'x' },
  salad: { id: 'r2', name: 'Ärmelsalat', ingredients: [ing('Gurke', { store: 'Markt' }), ing('Essig', { store: ' rewe ' }), ing('Öl')], meals: ['lunch', 'dinner'], sorts: ['vegan', 'quick'], source: { kind: 'link', url: 'https://x.example' }, createdAt: 'x', updatedAt: 'x' },
  soup: { id: 'r3', name: 'apfelsuppe', ingredients: [ing('Apfel', { kcal: 0 }), ing('Sahne', { kcal: 300 }), ing('Wasser', { kcal: -5 })], meals: ['gone'], servings: 0, createdAt: 'x', updatedAt: 'x' },
  bread: { id: 'r4', name: 'Zopf', ingredients: [ing('Weizenmehl', { kcal: 2000 }), ing('Butter', { kcal: 700 }), ing('  ')], servings: 30.6, favorite: false, createdAt: 'x', updatedAt: 'x' },
  bare: { id: 'r5', name: 'Wasser', createdAt: 'x', updatedAt: 'x' },
  odd: { id: 'r6', name: 'Éclair', ingredients: [ing('ÉCLAIR-Creme', { kcal: 333 })], servings: '3', meals: ['dinner'], sorts: ['sweet', 'quick'], favorite: 1, createdAt: 'x', updatedAt: 'x' },
};
const ALL = Object.values(R);
const F = (o: Record<string, unknown> = {}) => ({ id: 'f', meals: [], sorts: [], favoritesOnly: false, withoutMyAllergens: false, origin: 'all', ...o });
const FILTERS = [null, F(), F({ favoritesOnly: true }), F({ meals: ['dinner', 'lunch'] }), F({ meals: ['nope'] }), F({ sorts: ['sweet', 'quick'] }), F({ sorts: ['vegan'] }), F({ withoutMyAllergens: true }), F({ origin: 'own' }), F({ origin: 'net' }), F({ origin: 'weird', favoritesOnly: 0 })];
const MINES = [[], ['milk'], ['gluten', 'egg'], ['nuts']];
const MEALS = [{ id: 'breakfast', name: 'Frühstück' }, { id: 'lunch', name: 'Mittag' }, { id: 'dinner', name: 'Abend' }];

const AMOUNTS = ['500 g', '1,5 kg', '1/2 TL', ' 3 / 4 l', '2 Prisen', '1 Prise', 'Prise', 'eine Prise', '2 prisen Salz', '700 ml Milch', '600 g', '999 g', '1 Zehe', '3 cloves', '1 Clove', '2 EL', '0,25 l', '1.5 Tassen', '10 Stück', '1 Dose (400 g)', '1 Bund', '100 ML', '2 Handvoll', '3 Äpfel', '1 Messerspitze', '½ TL', '', '7', '7/0 g', '1/3 Tasse', '0 g', '2  Scheiben Brot', '5 g Salz', '1 pinch', '1e3 g', '4 Tüten'];
const FACTORS = [1, 2, 1.5, 0.5, 0.25, 3, 1 / 3, 0, -1, 10];

const LOCAL_DAYS: [string, number][] = [['2026-12-03', 1], ['2026-12-31', 1], ['2026-03-01', -1], ['2024-02-28', 1], ['2023-02-28', 1], ['2026-03-28', 2], ['2026-10-24', 3], ['2026-01-01', -365], ['2026-12-03', 0], ['0050-06-01', 1], ['2026-13-40', 1], ['2026-1-5', 7], ['x', 1], ['2026-12-03', 0.5], ['2026-12-03', -0.5], ['275760-09-13', 1]];

/**
 * Each recipe's place by name in the locale's order (`Intl.Collator`, equal
 * names equal places) — what the adapter hands the core, which has no
 * collation; recorded with the step so the core's replay gets it too.
 */
function ranksOf(recipes: { name: string }[], locale?: string): number[] {
  const collator = new Intl.Collator(locale);
  const sorted = [...new Set(recipes.map((r) => r.name))].sort(collator.compare);
  const rank = new Map<string, number>();
  let place = -1;
  sorted.forEach((n, i) => {
    if (i === 0 || collator.compare(sorted[i - 1], n) !== 0) place++;
    rank.set(n, place);
  });
  return recipes.map((r) => rank.get(r.name) as number);
}

type Op = (a: Record<string, unknown>) => unknown;
export const SCENARIOS: { name: string; steps: Step[] }[] = [
  { name: 'servings', steps: [...ALL, { servings: 2.5 }, { servings: 1.4 }, { servings: 24.5 }, { servings: null }, { servings: -1 }, { servings: 1 }, null].map((r) => ({ op: 'servings', recipe: j(r) })) },
  { name: 'my allergens in a recipe', steps: ALL.flatMap((r) => MINES.map((m) => ({ op: 'mine', recipe: j(r), mine: j(m) }))) },
  { name: 'a saved filter', steps: ALL.flatMap((r) => FILTERS.map((f) => ({ op: 'fits', recipe: j(r), filter: j(f), mine: j(['milk']) }))) },
  { name: 'how many fit', steps: FILTERS.map((f) => ({ op: 'count', recipes: j(ALL), filter: j(f), mine: j(['gluten']) })) },
  { name: 'the search', steps: ALL.flatMap((r) => ['', '  ', 'mehl', 'MEHL', 'salat', 'éclair', 'Ärmel', 'x'].map((q) => ({ op: 'matches', recipe: j(r), query: j(q) }))) },
  {
    name: 'the list as shown',
    steps: [null, F(), F({ meals: ['dinner'] }), F({ withoutMyAllergens: true })].flatMap((f) => [true, false].flatMap((fav) => ['', 'e'].flatMap((q) => [undefined, 'de', 'sv'].map((loc) => ({ op: 'visible', recipes: j(ALL), filter: j(f), settings: j({ allergens: ['milk'], view: { mode: 'tiles', favoritesFirst: fav } }), query: j(q), locale: j(loc), ranks: j(ranksOf(ALL, loc)) }))))),
  },
  { name: 'sections by meal', steps: [{ op: 'sections', list: j(ALL), meals: j(MEALS) }, { op: 'sections', list: j(ALL), meals: j([]) }, { op: 'sections', list: j([]), meals: j(MEALS) }, { op: 'sections', list: j([R.pancake]), meals: j([MEALS[0], MEALS[0]]) }] },
  { name: 'an amount scaled', steps: AMOUNTS.flatMap((a) => FACTORS.map((f) => ({ op: 'scale', amount: j(a), factor: j(f) }))) },
  { name: 'an amount split and joined', steps: [...[...AMOUNTS, '1\n2 g', ' 1 / 2 Dose\nx', undefined, null].map((a) => ({ op: 'split', amount: j(a) })), ...[['500', 'g'], [' 1 ', ' '], ['', ''], ['', 'Prise'], ['2', '']].map(([n, u]) => ({ op: 'join', number: j(n), unit: j(u) }))] },
  {
    name: 'ingredients by shop',
    steps: [
      [R.salad.ingredients, ['REWE', 'Markt']], [R.salad.ingredients, []], [[ing('a', { store: 'Aldi' }), ing('b'), ing('c', { store: 'aldi' }), ing('d', { store: 'Lidl' }), ing('e', { store: '' })], ['Lidl', 'aldi']], [[], ['x']],
    ].map(([i, s]) => ({ op: 'shops', ingredients: j(i), shops: j(s) })),
  },
  { name: 'kcal per serving', steps: [...ALL, { ingredients: [ing('x', { kcal: 15 })], servings: 3 }, { ingredients: [ing('x', { kcal: '500' })] }].map((r) => ({ op: 'kcal', recipe: j(r) })) },
  { name: 'a day shifted', steps: LOCAL_DAYS.map(([iso, d]) => ({ op: 'addDays', iso: j(iso), days: j(d) })) },
  { name: 'what planning does to the list', steps: [[ALL, []], [ALL, ['mehl', 'gurke']], [[R.pancake, R.pancake], ['milch']], [[], []], [[R.bread], ['butter', '']]].map(([r, s]) => ({ op: 'effect', recipes: j(r), stocked: j(s) })) },
];

export async function build() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const C = await import('../../../src/app/lib/cooking');
  const v = (a: Step, k: string) => val(a[k]) as never;
  const ops: Record<string, Op> = {
    servings: (a) => C.servingsOf(v(a as Step, 'recipe')),
    mine: (a) => C.myAllergensIn(v(a as Step, 'recipe'), v(a as Step, 'mine')),
    fits: (a) => C.recipeFits(v(a as Step, 'recipe'), v(a as Step, 'filter'), v(a as Step, 'mine')),
    count: (a) => C.countFitting(v(a as Step, 'recipes'), v(a as Step, 'filter'), v(a as Step, 'mine')),
    matches: (a) => C.recipeMatches(v(a as Step, 'recipe'), v(a as Step, 'query')),
    visible: (a) => C.visibleRecipes(v(a as Step, 'recipes'), v(a as Step, 'filter'), v(a as Step, 'settings'), v(a as Step, 'query'), v(a as Step, 'locale')),
    sections: (a) => C.sectionsByMeal(v(a as Step, 'list'), v(a as Step, 'meals')),
    scale: (a) => C.scaleAmount(v(a as Step, 'amount'), v(a as Step, 'factor')),
    split: (a) => C.splitAmount(v(a as Step, 'amount')),
    join: (a) => C.joinAmount(v(a as Step, 'number'), v(a as Step, 'unit')),
    shops: (a) => C.ingredientsByShop(v(a as Step, 'ingredients'), v(a as Step, 'shops')),
    kcal: (a) => C.kcalPerServing(v(a as Step, 'recipe')),
    addDays: (a) => C.addDaysIso(v(a as Step, 'iso'), v(a as Step, 'days')),
    effect: (a) => C.shoppingEffect(v(a as Step, 'recipes'), new Set(val((a as Step).stocked) as string[])),
  };
  const scenarios = SCENARIOS.map((sc) => ({
    name: sc.name,
    steps: sc.steps.map((st) => {
      let ret: unknown;
      try {
        ret = JSON.stringify(ops[st.op](st));
      } catch (e) {
        ret = { throws: (e as Error).name };
      }
      return { ...st, ret };
    }),
  }));
  return {
    note: 'Card 14 cooking rules (4460h): every step is one function of cooking.ts with its arguments as JSON text (absent = undefined; stocked = the members of the Set) and its answer ret as JSON text, or the error it threw. Written in the time zone Europe/Berlin.',
    sources: ['src/app/lib/cooking.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const all = doc.scenarios.flatMap((s) => s.steps as { op: string; ret: unknown }[]);
  const out: string[] = [];
  const need = (what: string, f: (s: { op: string; ret: unknown }) => boolean) => { if (!all.some(f)) out.push(`cooking-rules: ${what}`); };
  need('no amount rolled over', (s) => s.op === 'scale' && s.ret === '"1,05 l Milch"');
  need('no count unit followed its number', (s) => s.op === 'scale' && s.ret === '"2 Prisen"');
  need('no recipe was filtered out', (s) => s.op === 'fits' && s.ret === 'false');
  need('nothing threw', (s) => typeof s.ret === 'object' && s.ret !== null);
  return out;
}
