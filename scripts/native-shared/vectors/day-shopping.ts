/**
 * Day shopping-list vectors (N2, card 5 part 3 „shopping list", 3897c; card 5
 * 5.61, 5.62, 794, 807, 1409e, 2945 step-f #4, 3300b, 3301 H5c, 0.1.106): the
 * list's own store, written by the web app's own functions
 * (`shopping-list.ts`) —
 *
 *   * the items and the pantry per scope (the page's list and a profile's,
 *     `aregoland_shopping_items(_id_<identity>)`, `…_pantry…`), read over
 *     every stored shape, the scopes that have a list;
 *   * the merges: „bought" marks per person (two independent ticks both stay),
 *     an item (scalar fields last-write-wins, ticks always united, a manual
 *     item stays deleted, `clearedAt` only forward), the latest change of an
 *     item over every anchor;
 *   * the writers: a manual item, editing, deleting as a tombstone (at most 300
 *     tombstones kept), a person's tick (its own anchor strictly after the last
 *     one, never lifting `updatedAt`), clearing the bought ones, the pantry
 *     (state, add, remove, „hab ich immer da");
 *   * the meal plan's projection: the needed ingredients (one row per name,
 *     the count per recipe, the pantry skipped, an unclear amount dropped) and
 *     the reconcile (my own rows only, a cleared row back only for a meal
 *     planned after it, an empty plan never clears, a re-adopted row's ticks
 *     taken back).
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `tasks`, act or question `k`, name `q`, the argument
 * text `a` (`day-core.ts` marks; `me` = my device id in that list, a new id,
 * the meal plan, the recipes and today handed in) — with the web answer
 * (`ret`), the events, the hand-overs to the own devices in order (`sync`),
 * the announcements to the household (`send`) and the stored texts after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_shopping.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_shopping_items', 'aregoland_shopping_pantry', 'aregoland_shopping_items_id_p1', 'aregoland_shopping_pantry_id_p1'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; ev: string[]; sync: string[]; send: string[]; after: { store: Record<string, string | null> } }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OTHER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const FUTURE = '2026-10-21T12:00:00.000Z';
const AFTER = '2026-10-21T12:30:00.000Z';

const I = (id: string, over: Record<string, unknown> = {}) => ({ id, key: id.replace(/^[mr]:/, ''), name: id.replace(/^[mr]:/, ''), origin: id.startsWith('r:') ? 'recipe' : 'manual', boughtBy: [], updatedAt: T0, ...over });
const B = (deviceId: string, at: string, bought = true) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, at, bought });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-shopping-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  const send: string[] = [];
  const sync: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => {
      if (e.type === 'aregoland-send-shopping-list') {
        const d = (e as CustomEvent).detail as { recipientDeviceIds: string[]; silent?: boolean; fromDeviceId: string };
        send.push(`to ${d.recipientDeviceIds.join(',')}${d.silent ? ' silent' : ''} from ${d.fromDeviceId}`);
      } else if (e.type === 'aregoland-shopping-changed') events.push(e.type);
      return true;
    },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const hadCrypto = Object.getOwnPropertyDescriptor(g, 'crypto');
  let nextUuid = 'uuid-0';
  Object.defineProperty(g, 'crypto', { value: { ...(globalThis.crypto ?? {}), randomUUID: () => nextUuid, getRandomValues: globalThis.crypto?.getRandomValues?.bind(globalThis.crypto), subtle: globalThis.crypto?.subtle }, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const S = await import('../../../src/app/lib/shopping-list');
    const { loadMealPlan } = await import('../../../src/app/lib/meal-plan');
    const { loadRecipes } = await import('../../../src/app/lib/recipes');
    const { cookingShopsIngredients } = await import('../../../src/app/lib/day-layout');
    S.initShoppingListSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(`${e.op} ${e.pot} ${e.id}`); };

    const keys = () => [...KEYS];
    const after = () => ({ store: Object.fromEntries(keys().map((k) => [k, localStorage.getItem(k)])) });

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    let n = 0;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {
        // Another household member, so every announcement goes out.
        aregoland_shopping_members: j([{ deviceId: PEER, name: 'P', updatedAt: T0 }]),
      };
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown) => {
      events.length = 0;
      sync.length = 0;
      send.length = 0;
      let ret: string;
      try {
        ret = dayText({ v: call() });
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        ret = j({ throws: 'TypeError' });
      }
      cur.steps.push({ k, q, a: dayText(args), ret, ev: [...events], sync: [...sync], send: [...send], after: after() });
    };
    const me = (scope?: string) => S.shoppingSelfId(scope);
    /** A writer that draws a new id: the id it will draw is handed in. */
    const withId = (q: string, args: Record<string, unknown>, call: () => unknown) => {
      n += 1;
      nextUuid = `uuid-${n}`;
      step('a', q, { ...args, newId: nextUuid }, call);
    };

    // ── reading, scopes ─────────────────────────────────────────────────────
    for (const [name, text] of [['nothing', undefined], ['empty', ''], ['broken', '{'], ['no list', '{"a":1}'], ['a list', j([I('m:1'), I('r:salz')])]] as Array<[string, string | undefined]>) {
      scenario(`read ${name}`, text === undefined ? {} : { aregoland_shopping_items: text, aregoland_shopping_pantry_id_p1: text });
      step('q', 'shopItems', { scope: null }, () => S.loadShoppingItems());
      step('q', 'shopPantry', { scope: 'p1' }, () => S.loadPantry('p1'));
    }
    scenario('scopes', { aregoland_shopping_items_id_p2: [], aregoland_shopping_members_id_p1: [], aregoland_shopping_items_id_: [], aregoland_shopping_items_id_a0: [] });
    step('q', 'shopScopes', {}, () => S.listShoppingScopes());

    // ── merges ──────────────────────────────────────────────────────────────
    scenario('merges');
    for (const [a, b] of [
      [[B(PEER, T0)], [B(OTHER, LATER)]], [[B(PEER, LATER)], [B(PEER, T0, false)]], [[B(PEER, T0)], [B(PEER, LATER, false)]],
      [[null, { deviceId: '' }, B(PEER, T0)], [{ name: 'x' }, B(PEER, T0, false)]], [undefined, [B(PEER, T0)]], [[B(PEER, T0)], undefined],
      [[{ deviceId: PEER }], [{ deviceId: PEER, at: T0 }]],
    ] as Array<[unknown, unknown]>) {
      step('q', 'shopMergeBought', { a, b }, () => S.mergeBought(a as never, b as never));
    }
    for (const [l, i] of [
      [I('m:1', { name: 'alt' }), I('m:1', { name: 'neu', updatedAt: LATER, boughtBy: [B(PEER, T0)] })],
      [I('m:1', { updatedAt: LATER, boughtBy: [B(OTHER, T0)] }), I('m:1', { name: 'neu', updatedAt: T0 })],
      [I('m:1', { removed: true }), I('m:1', { updatedAt: LATER })],
      [I('r:salz', { removed: true }), I('r:salz', { updatedAt: LATER })],
      [I('r:salz', { clearedAt: LATER }), I('r:salz', { clearedAt: T0, updatedAt: LATER })],
      [I('r:salz', { clearedAt: '' }), I('r:salz', { clearedAt: T0 })],
      [I('m:1', { updatedAt: undefined }), I('m:1', { updatedAt: undefined, name: 'b' })],
    ] as Array<[unknown, unknown]>) {
      step('q', 'shopMergeItem', { local: l, incoming: i }, () => S.mergeShoppingItem(l as never, i as never));
    }
    for (const it of [I('m:1'), I('m:1', { boughtBy: [B(PEER, LATER), B(OTHER, FUTURE), null, { at: 5 }] }), I('m:1', { updatedAt: undefined })]) {
      step('q', 'shopChangedAt', { item: it }, () => S.shoppingItemChangedAt(it as never));
    }

    // ── the writers ─────────────────────────────────────────────────────────
    const items = () => [I('m:milch', { store: 'Rewe' }), I('m:brot', { boughtBy: [B(PEER, LATER)] }), I('r:salz', { origin: 'recipe' }), I('m:alt', { removed: true })];
    for (const scope of [null, 'p1']) {
      const sk = scope ? { aregoland_shopping_items_id_p1: items() } : { aregoland_shopping_items: items() };
      scenario(`writers ${scope ?? 'page'}`, sk);
      for (const input of [{ name: '  Klopapier  ', store: ' dm ', amount: '' }, { name: '   ' }, { name: 'Eier', store: '', amount: ' 10 ' }]) {
        withId('shopAdd', { input, scope, me: me(scope ?? undefined) }, () => S.addManualItem(input, scope));
      }
      for (const [id, patch] of [['m:milch', { name: ' Hafermilch ', store: '' }], ['m:milch', { name: '  ' }], ['m:milch', { amount: '2 l' }], ['nope', { name: 'x' }]] as Array<[string, Record<string, string>]>) {
        step('a', 'shopUpdate', { id, patch, scope, me: me(scope ?? undefined) }, () => S.updateItem(id, patch, scope));
      }
      for (const [id, who, bought] of [['m:brot', { deviceId: OTHER, name: 'O' }, true], ['m:brot', { deviceId: PEER, name: 'P' }, false], ['m:milch', { deviceId: OTHER, name: 'O' }, true], ['m:milch', { deviceId: OTHER, name: 'O' }, false], ['nope', { deviceId: OTHER, name: 'O' }, true]] as Array<[string, { deviceId: string; name: string }, boolean]>) {
        step('a', 'shopSetBought', { id, who, bought, scope, me: me(scope ?? undefined) }, () => S.setBought(id, who as never, bought, scope));
      }
      for (const id of ['m:alt', 'nope', 'r:salz']) step('a', 'shopRemove', { id, scope, me: me(scope ?? undefined) }, () => S.removeItem(id, scope));
      step('a', 'shopClearBought', { scope, me: me(scope ?? undefined) }, () => S.clearBoughtItems(scope));
      step('a', 'shopClearBought', { scope, me: me(scope ?? undefined) }, () => S.clearBoughtItems(scope));
    }
    scenario('a tick in the same millisecond', { aregoland_shopping_items: [I('m:1', { boughtBy: [B(OTHER, FUTURE)] }), I('m:2', { boughtBy: [B(OTHER, AFTER)] })] });
    for (const id of ['m:1', 'm:2']) step('a', 'shopSetBought', { id, who: { deviceId: OTHER, name: 'O' }, bought: false, scope: null, me: me() }, () => S.setBought(id, { deviceId: OTHER, name: 'O' } as never, false));
    const many = Array.from({ length: 302 }, (_, i) => I(`m:t${i}`, { removed: true, updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z` }));
    scenario('tombstones capped', { aregoland_shopping_items: [...many, I('m:live')] });
    step('a', 'shopRemove', { id: 'm:live', scope: null, me: me() }, () => S.removeItem('m:live'));

    // ── the pantry ──────────────────────────────────────────────────────────
    const pantry = () => [{ id: 'salz', name: 'Salz', updatedAt: T0 }, { id: 'öl', name: 'Öl', state: 'low', updatedAt: T0 }, { id: 'mehl', name: 'Mehl', state: 'empty' }];
    scenario('pantry', { aregoland_shopping_pantry: pantry(), aregoland_shopping_items: items() });
    for (const key of ['salz', 'öl', 'mehl', 'zucker']) {
      step('q', 'shopInPantry', { key, scope: null }, () => S.isInPantry(key));
      step('q', 'shopStocked', { key, scope: null }, () => S.isStocked(key));
    }
    for (const [name, state] of [[' Öl ', 'full'], ['Zucker', 'empty'], ['   ', 'low'], ['SALZ', 'low']] as Array<[string, string]>) {
      step('a', 'shopPantryState', { name, state, scope: null }, () => S.setPantryState(name, state as never));
    }
    for (const name of ['Pfeffer ', 'salz', '']) step('a', 'shopPantryAdd', { name, scope: null }, () => S.addToPantry(name));
    for (const key of ['mehl', 'nope']) step('a', 'shopPantryRemove', { key, scope: null }, () => S.removeFromPantry(key));
    step('a', 'shopAlwaysStocked', { item: items()[0], scope: null, me: me() }, () => S.markAlwaysStocked(items()[0] as never));
    for (const e of pantry()) step('q', 'shopPantryStateOf', { entry: e }, () => S.pantryStateOf(e as never));
    for (const it of [I('m:1'), I('m:1', { boughtBy: [B(PEER, T0), B(PEER, LATER, false)] }), I('m:1', { boughtBy: [B(PEER, T0), B(OTHER, T0)] }), I('m:1', { boughtBy: undefined })]) {
      step('q', 'shopBuyers', { item: it }, () => S.buyers(it as never));
      step('q', 'shopDoubleBuy', { item: it }, () => S.isDoubleBuy(it as never));
    }
    for (const name of ['  Äpfel ', 'İstanbul', 'ΣΟΦΟΣ', '﻿x ']) step('q', 'shopNormalize', { name }, () => S.normalizeName(name));

    // ── the meal plan's projection ──────────────────────────────────────────
    const recipes = [
      { id: 'sp', name: 'Spaghetti', ingredients: [{ id: '1', name: 'Nudeln', store: 'Rewe', amount: '500 g' }, { id: '2', name: 'Salz' }, { id: '3', name: ' Tomaten ', amount: '4' }, { id: '4', name: '  ' }] },
      { id: 'pz', name: 'Pizza', ingredients: [{ id: '1', name: 'tomaten', store: 'Aldi', amount: '6' }, { id: '2', name: 'Mehl', store: ' ' }] },
      { id: 'ka', name: 'Kartoffeln', ingredients: [{ id: '1', name: 'Kartoffeln' }] },
    ];
    const meals = [
      { id: 'a', date: '2026-10-21', title: 'S', recipeId: 'sp', createdAt: T0 },
      { id: 'b', date: '2026-10-22', title: 'S', recipeId: 'sp', createdAt: LATER },
      { id: 'c', date: '2026-10-23', title: 'P', recipeId: 'pz', updatedAt: T0 },
      { id: 'd', date: '2026-10-19', title: 'K', recipeId: 'ka', createdAt: T0 },
      { id: 'e', date: '2026-10-24', title: 'frei' },
      { id: 'f', date: '2026-10-24', title: 'weg', recipeId: 'gone' },
    ];
    scenario('needed');
    for (const [ms, ps] of [[meals, []], [meals, ['salz', 'mehl']], [[], []]] as Array<[unknown[], string[]]>) {
      step('q', 'shopNeeded', { meals: ms, recipes, pantry: ps, today: '2026-10-21' }, () => S.computeNeededIngredients(ms as never, recipes as never, new Set(ps), '2026-10-21'));
    }
    const reconcile = (label: string) => {
      const args = { meals: loadMealPlan(), recipes: loadRecipes(), shops: cookingShopsIngredients(), today: S.todayIso(), me: me() };
      step('a', 'shopReconcile', args, () => S.reconcileFromMealPlan());
      void label;
    };
    const seedPlan = (extra: Record<string, unknown> = {}) => ({ aregoland_recipes: recipes, aregoland_meal_plan: meals, ...extra });
    scenario('reconcile fresh', seedPlan());
    reconcile('first'); reconcile('again');
    scenario('reconcile with rows', seedPlan({
      aregoland_shopping_pantry: [{ id: 'salz', name: 'Salz' }, { id: 'mehl', name: 'Mehl', state: 'low' }],
      aregoland_shopping_items: [
        I('r:nudeln', { origin: 'recipe', store: 'Edeka', recipeRefs: [{ recipeName: 'Spaghetti', count: 1 }] }),
        I('r:kartoffeln', { origin: 'recipe' }),
        I('r:gurke', { origin: 'recipe', boughtBy: [B(PEER, T0)] }),
        I('r:paprika', { origin: 'recipe', projectedBy: PEER }),
        I('r:tomaten', { origin: 'recipe', projectedBy: PEER, removed: true, clearedAt: '2026-10-15T00:00:00.000Z', boughtBy: [B(PEER, '2026-10-14T00:00:00.000Z'), B(OTHER, '2026-10-30T00:00:00.000Z')] }),
        I('r:salz', { origin: 'recipe', removed: true, clearedAt: FUTURE }),
        I('m:milch'),
      ],
    }));
    reconcile('rows');
    scenario('reconcile with an empty plan', { aregoland_recipes: recipes, aregoland_shopping_items: [I('r:nudeln', { origin: 'recipe' })] });
    reconcile('empty plan');
    scenario('reconcile with cooking off', seedPlan({ aregoland_day_layout: { cooking: { use: true, suggest: true, shop: false } }, aregoland_shopping_items: [I('r:nudeln', { origin: 'recipe' })] }));
    reconcile('cooking off');

    return {
      note: 'Card 5 shopping list (3897c): each scenario starts on an empty store with seed; each step is the adapter call (part tasks, k, q, argument text a with day-core.ts marks; me = my device id in that list), the web answer ret, the change events, hand-overs to the own devices in order (sync), announcements to the household (send) and the stored texts after.',
      sources: ['src/app/lib/shopping-list.ts', 'src/app/lib/day-core.ts'],
      keys: keys(),
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    if (hadCrypto) Object.defineProperty(g, 'crypto', hadCrypto);
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 90) problems.push('day-shopping: fewer steps than written');
  if (!steps.some((s) => s.q === 'shopMergeItem' && s.ret.includes('"removed":true') && s.a.includes('m:1'))) problems.push('day-shopping: a deleted manual item no longer stays deleted');
  return problems;
}
