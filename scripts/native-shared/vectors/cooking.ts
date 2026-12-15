/**
 * Cooking vectors (N2, 3642aa; card 14, card 5 5.61, card 0 0.1.106): the
 * stored records of Kochen and their rules as the web app keeps them, written
 * by the web app's own functions —
 *
 *   * the cookbook `aregoland_recipes` (`recipes.ts`) and the meal plan
 *     `aregoland_meal_plan` (`meal-plan.ts`) after every writer, step by step,
 *     with what the readers give back, the name rules (`findRecipeByName`,
 *     `mealDisplayName`), stored texts JavaScript reads in its own way, records
 *     that make the code throw, and a store that refuses (shelf and nowhere);
 *   * Settings › Kochen `aregoland_cooking_settings` (`cooking-settings.ts`):
 *     the defaults, `normalizeCookingSettings` over many shapes,
 *     `loadCookingSettings` over stored texts, `updateCookingSettings`;
 *   * shared meals, the receiver's side (`meal-suggestions.ts`): the stored
 *     list `aregoland_meal_suggestions` after received and synced suggestions
 *     (author, account, stamps, newer-replaces-older, cap, sort), decisions
 *     with the time blocks a taken one lays (`aregoland_calendar_time_blocks`),
 *     the open cards, `cleanMeals`, `buildMealSuggestion`;
 *   * the meals as time blocks (`cooking-blocks.ts`, `mealBlocksPlan`).
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT — the file sorts
 * object members, the store keeps the writer's order. A member a caller sets
 * to `undefined` is named in `undefFront` / `undefBack` (JSON has no
 * undefined).
 *
 * Since 3642aa these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_cooking.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEYS = [
  'aregoland_recipes',
  'aregoland_meal_plan',
  'aregoland_cooking_settings',
  'aregoland_meal_suggestions',
  'aregoland_calendar_time_blocks',
] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
/** What the platform's `Date.parse` made of every text not in the form `toISOString` writes (4928d: the core asks those). */
const parsed = new Map<string, number | null>();
const ISO_FORM = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
function installClock(): () => void {
  const RealDate = Date;
  const realParse = RealDate.parse.bind(RealDate);
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
    static parse(s: string): number {
      const ms = realParse(s);
      if (!ISO_FORM.test(String(s))) parsed.set(String(s), Number.isFinite(ms) ? ms : null);
      return ms;
    }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const recipe = (name: string, over: Record<string, unknown> = {}) => j({
  name,
  ingredients: [{ id: `i-${name}`, name: 'Spaghetti', amount: '500 g', store: 'Rewe' }],
  meals: ['lunch'],
  ...over,
});

const meals = (...list: [string, string, string][]) => list.map(([name, from, to]) => ({ name, from, to }));
const sugg = (id: string, from: string, sentAt: string, over: Record<string, unknown> = {}) => j({
  id, fromDeviceId: from, fromName: `Name ${from}`, meals: meals(['Frühstück', '07:00', '07:30'], ['Abendessen', '18:30', '19:00']), sentAt, ...over,
});

const LONG = `${'x'.repeat(59)}\u{1F600}`; // the 60th unit is half a surrogate pair

const SCENARIOS: Scenario[] = [
  {
    name: 'recipes-crud',
    steps: [
      { op: 'rLoad' },
      { op: 'rAdd', input: recipe('Spaghetti Bolognese', { servings: 4, favorite: true }) },
      { op: 'rAdd', input: '{"zeta":1,"name":"  Linsen-Dal ","2":"zwei","ingredients":[],"1":true,"steps":["a","b"]}', undefFront: ['id'], undefBack: ['photo'] },
      { op: 'rAdd', input: recipe('Käsespätzle', { source: { name: 'Wikibooks-Kochbuch', url: 'https://de.wikibooks.org/wiki/K', licence: 'CC BY-SA 4.0' } }) },
      { op: 'rGet', at: 1 },
      { op: 'rGet', id: 'nope' },
      { op: 'rUpdate', at: 0, patch: '{"favorite":false,"name":"Spaghetti","neu":[1,2]}' },
      { op: 'rUpdate', at: 1, patch: '{"id":"other","createdAt":"x"}', undefBack: ['zeta', 'steps'] },
      { op: 'rUpdate', id: 'nope', patch: '{"name":"x"}' },
      { op: 'rByName', recipes: 'stored', name: 'spaghetti' },
      { op: 'rByName', recipes: 'stored', name: '  LINSEN-dal  ' },
      { op: 'rByName', recipes: 'stored', name: '   ' },
      { op: 'rByName', recipes: 'stored', name: 'Pizza' },
      { op: 'rByName', recipes: '[{"name":"ΣΟΦΟΣ"},{"name":"İstanbul"},{"name":"Straße"}]', name: 'σοφος' },
      { op: 'rByName', recipes: '[{"name":"ΣΟΦΟΣ"},{"name":"İstanbul"},{"name":"Straße"}]', name: 'i̇stanbul' },
      { op: 'rByName', recipes: '[{"name":"a"},{"name":5},{"name":"b"}]', name: 'a' },
      { op: 'rByName', recipes: '[{"name":"a"},{"name":5},{"name":"b"}]', name: 'b' },
      { op: 'rByName', recipes: '[{"name":"a"},null]', name: 'b' },
      { op: 'rByName', recipes: '[]', name: 5 },
      { op: 'rByName', recipes: '[{"name":"\\u2003Tee\\ufeff"}]', name: 'tee' },
      { op: 'rRemove', at: 2 },
      { op: 'rRemove', id: 'nope' },
      { op: 'rSave', list: '[{"id":"a","name":"A","x":1e21,"y":1.50,"z":-0}]' },
      { op: 'rLoad' },
      { op: 'rRemove', id: 'a' },
      { op: 'rLoad' },
    ],
  },
  {
    name: 'recipes-stored-shapes',
    steps: [
      ...[
        'kaputt', '{}', '"x"', '5', 'null', '[]', '',
        '[1,"s",{"id":"a","name":"A"},[2],true]',
        ' [ {"id" : "b", "name":"\\u00e9\\/", "n": 1.0, "e": 1E2, "id": "b2", "7": 0, "3": 1} ] ',
      ].flatMap((value) => [
        { op: 'raw', key: 'aregoland_recipes', value },
        { op: 'rLoad' },
        { op: 'rGet', id: 'b2' },
      ]),
      { op: 'rAdd', input: recipe('Nach Rohtext') },
      { op: 'rUpdate', id: 'b2', patch: '{"name":"B"}' },
      { op: 'raw', key: 'aregoland_recipes', value: '[{"id":"a"},null,{"id":"c"}]' },
      { op: 'rGet', id: 'a' },
      { op: 'rGet', id: 'c' },
      { op: 'rUpdate', id: 'a', patch: '{}' },
      { op: 'rUpdate', id: 'c', patch: '{}' },
      { op: 'rRemove', id: 'a' },
      { op: 'rAdd', input: recipe('Mit Null davor') },
      { op: 'raw', key: 'aregoland_recipes', value: '["abc",{"id":"s"}]' },
      { op: 'rUpdate', at: 0, patch: '{"name":"aus Text"}' },
      { op: 'rUpdate', id: 's', patch: '"xy"' },
      { op: 'rUpdate', id: 's', patch: '[7,8]' },
      { op: 'rUpdate', id: 's', patch: 'null' },
      { op: 'rLoad' },
    ],
  },
  {
    name: 'recipes-full-store',
    steps: [
      { op: 'rAdd', input: recipe('Vorher') },
      { op: 'full', on: true },
      { op: 'rAdd', input: recipe('Aufs Brett') },
      { op: 'rLoad' },
      { op: 'rUpdate', at: 0, patch: '{"name":"Vorher 2"}' },
      { op: 'rRemove', at: 1 },
      { op: 'rAdd', input: recipe('Zu gross'), photoChars: 600_000 },
      { op: 'rLoad' },
      { op: 'rSave', list: '[]' },
      { op: 'full', on: false },
      { op: 'rLoad' },
      { op: 'rAdd', input: recipe('Wieder Platz') },
    ],
  },
  {
    name: 'meal-plan',
    steps: [
      { op: 'mLoad' },
      { op: 'mAdd', input: '{"date":"2026-10-21","title":"Spaghetti","recipeId":"r1","meal":"lunch"}' },
      { op: 'mAdd', input: '{"title":"Reste","date":"2026-10-22"}', undefBack: ['recipeId', 'timeBlockId'] },
      { op: 'mAdd', input: '{"date":"2026-10-21","title":"Brot","meal":"dinner","x":{"b":1,"a":2}}' },
      { op: 'mDay', day: '2026-10-21' },
      { op: 'mDay', day: '2026-10-23' },
      { op: 'mUpdate', at: 1, patch: '{"title":"Reste vom Vortag","recipeId":"r2"}' },
      { op: 'mUpdate', at: 0, patch: '{}', undefBack: ['meal'] },
      { op: 'mUpdate', id: 'nope', patch: '{"title":"x"}' },
      { op: 'mName', meal: '{"title":"Snap","recipeId":"r1"}', recipes: '[{"id":"r0","name":"Null"},{"id":"r1","name":"Lebend"}]' },
      { op: 'mName', meal: '{"title":"Snap","recipeId":"r9"}', recipes: '[{"id":"r1","name":"Lebend"}]' },
      { op: 'mName', meal: '{"title":"Snap","recipeId":""}', recipes: '[{"name":"leer"}]' },
      { op: 'mName', meal: '{"title":"Snap"}', recipes: '[{"name":"ohne"}]' },
      { op: 'mName', meal: '{"title":7,"recipeId":5}', recipes: '[{"id":"5","name":"Text"},{"id":5,"name":{"a":1}}]' },
      { op: 'mName', meal: '{"title":"Snap","recipeId":"r1"}', recipes: '[null,{"id":"r1","name":"x"}]' },
      { op: 'mName', meal: '{"title":"Snap","recipeId":"r1"}', recipes: '[{"id":"r1","name":"x"},null]' },
      { op: 'mName', meal: 'null', recipes: '[]' },
      { op: 'mRemove', at: 2 },
      { op: 'mRemove', id: 'nope' },
      { op: 'raw', key: 'aregoland_meal_plan', value: '[{"date":"2026-10-21","id":"q"},null]' },
      { op: 'mDay', day: '2026-10-21' },
      { op: 'mRemove', id: 'q' },
      { op: 'raw', key: 'aregoland_meal_plan', value: '{"a":1}' },
      { op: 'mLoad' },
      { op: 'mAdd', input: '{"date":"2026-10-24","title":"Neu"}' },
      { op: 'full', on: true },
      { op: 'mAdd', input: '{"date":"2026-10-25","title":"Brett"}' },
      { op: 'mUpdate', at: 0, patch: '{"title":"Neu 2"}' },
      { op: 'mRemove', at: 0 },
      { op: 'mSave', list: '[{"id":"z"}]' },
      { op: 'full', on: false },
      { op: 'mLoad' },
    ],
  },
  {
    name: 'settings',
    steps: [
      { op: 'sLoad' },
      { op: 'raw', key: 'aregoland_recipes', value: j([
        { id: 'a', name: 'A', ingredients: [{ id: '1', name: 'x', store: ' Rewe ' }, { id: '2', name: 'y', store: 'rewe' }, { id: '3', name: 'z', store: 'Aldi' }] },
        { id: 'b', name: 'B', ingredients: [{ id: '4', name: 'w', store: '' }, { id: '5', name: 'v' }, { id: '6', name: 'u', store: 'ALDI' }, { id: '7', name: 't', store: 'Markt' }] },
        { id: 'c', name: 'C' },
      ]) },
      { op: 'sLoad' },
      ...['kaputt', 'null', '0', '[]', '{}', '""', 'true'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_cooking_settings', value },
        { op: 'sLoad' },
      ]),
      { op: 'sUpdate', patch: '{"kcal":true,"view":{"mode":"list","groupByMeal":false}}' },
      { op: 'sUpdate', patch: j({
        meals: [
          { id: 'breakfast', factory: 'breakfast', from: '06:30', to: '07:00' },
          { id: 'all', name: 'Alle' },
          { id: '', name: 'leer' },
          { id: 'x1', name: '   ' },
          { id: 'x2', factory: 'brunch' },
          { id: 'x3', name: `  ${LONG}  `, from: '7:00', to: '24:00' },
          { id: 'x4', name: 'Zweiter', factory: 'lunch', from: '12:00', to: '12:60' },
          { id: 'breakfast', name: 'Doppelt' },
          { id: 5, name: 'Zahl' },
          null,
          'text',
          { id: 'x5', name: 'Mitternacht', from: '23:59', to: '00:00\n' },
        ],
        sorts: [{ id: 'meat', factory: 'meat' }, { id: 's1', name: 'Scharf' }, { id: 's2' }, { id: 's1', name: 'Doppelt' }],
        allergens: ['milk', 'gluten', 'milk', 'nope', 5, 'egg'],
        shops: ['Rewe', ' rewe ', 'Aldi', '', 7, 'ALDI', 'Straße', 'STRASSE', LONG],
        filters: [
          { id: 'favorites', factory: 'favorites', favoritesOnly: true },
          { id: 'all', name: 'Alle' },
          { id: 'f1', name: 'Schnell', meals: ['lunch', 'lunch', '', 5, 'dinner'], sorts: 'quick', favoritesOnly: 'yes', withoutMyAllergens: true, origin: 'net' },
          { id: 'f2', name: 'Eigen', origin: 'own', meals: [] },
          { id: 'f3', origin: 'web' },
        ],
        mealBlocks: true,
        sources: { wikibooks: false },
      }) },
      { op: 'sUpdate', patch: '{"meals":"none","sorts":{},"shops":null,"filters":5,"view":[1],"sources":{"wikibooks":"no"},"mealBlocks":1}' },
      { op: 'sReplace', value: '{"meals":[],"sorts":[],"filters":[],"shops":[],"view":{"mode":"tiles","groupByMeal":true,"favoritesFirst":false},"extra":1}' },
      { op: 'sReplace', value: 'null' },
      { op: 'sReplace', value: '"text"' },
      { op: 'full', on: true },
      { op: 'sUpdate', patch: '{"kcal":true}' },
      { op: 'sLoad' },
      { op: 'full', on: false },
      { op: 'sLoad' },
      { op: 'sDefault', recipes: '[]' },
      { op: 'sDefault', recipes: '[{"ingredients":[{"store":"B"},{"store":"a"},{"store":"A"}]},{"ingredients":null}]' },
      { op: 'sNormalize', raw: '{"shops":["X"]}', recipes: '[{"ingredients":[{"store":"Y"}]}]' },
      { op: 'sNormalize', raw: '{"meals":[]}', recipes: '[{"ingredients":[{"store":"Y"}]}]' },
      { op: 'sNormalize', recipes: '[{"ingredients":[{"store":"Y"}]}]' },
      { op: 'sNormalize', raw: '[{"meals":[]}]', recipes: '[]' },
    ],
  },
  {
    name: 'suggestions-receive',
    steps: [
      { op: 'identity', deviceId: 'me1', linked: ['me2'] },
      { op: 'gList' },
      { op: 'gReceive', incoming: sugg('m-1', 'karin', iso(T0)), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-1', 'karin', iso(T0)), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-2', 'karin', iso(T0)), sender: 'lena' },
      { op: 'gReceive', incoming: sugg('m-2', 'karin', iso(T0)), sender: '' },
      { op: 'gReceive', incoming: sugg('m-3', 'karin', iso(T0 + 2 * MIN), { fromName: `  ${LONG}x`, extra: 1, decision: 'taken', decidedAt: iso(T0) }), sender: 'karin' },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('m-4', 'karin', iso(T0 + MIN)), sender: 'karin' },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('m-5', 'lena', iso(T0 + 3 * MIN), { fromName: 5 }), sender: 'lena' },
      { op: 'gReceive', incoming: sugg('m-6', 'me2', iso(T0 + 4 * MIN)), sender: 'me1' },
      { op: 'gReceive', incoming: sugg('m-7', 'me1', iso(T0 + 5 * MIN)), sender: 'me1' },
      { op: 'gReceive', incoming: sugg('m-8', 'karin', iso(T0 + 60 * MIN)), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-9', 'karin', 'gestern'), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-10', 'karin', iso(T0 + 6 * MIN), { meals: [{ name: 'Kaputt', from: '12:00', to: '11:00' }] }), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('', 'karin', iso(T0)), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('x'.repeat(129), 'karin', iso(T0)), sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-11', '', iso(T0)), sender: 'karin' },
      { op: 'gReceive', incoming: 'null', sender: 'karin' },
      { op: 'gReceive', incoming: '"m-1"', sender: 'karin' },
      { op: 'gReceive', incoming: sugg('m-12', 'karin', iso(T0 + 7 * MIN), { meals: [{ name: ` ${LONG}`, from: '07:00', to: '08:00' }, ...Array.from({ length: 14 }, (_, i) => ({ name: `M${i}`, from: '09:00', to: '10:00' }))] }), sender: 'karin' },
      { op: 'gOpen' },
      { op: 'gList' },
    ],
  },
  {
    name: 'suggestions-decide-and-sync',
    steps: [
      { op: 'raw', key: 'aregoland_calendar_time_blocks', value: j([
        { id: 'work', name: 'Arbeit', daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '16:00', isInterruptible: false, priority: 0 },
        { id: 'own-breakfast', name: 'Frühstück', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '07:00', endTime: '07:30', isInterruptible: true, priority: 1, blockType: 'meal' },
      ]) },
      { op: 'gReceive', incoming: sugg('d-1', 'karin', iso(T0)), sender: 'karin' },
      { op: 'gDecide', id: 'd-1', decision: 'taken' },
      { op: 'gReceive', incoming: sugg('d-2', 'karin', iso(T0 + 5 * MIN), { meals: meals(['Mittag', '12:00', '12:45']) }), sender: 'karin' },
      { op: 'gDecide', id: 'd-2', decision: 'taken' },
      { op: 'gReceive', incoming: sugg('d-3', 'lena', iso(T0 + 6 * MIN)), sender: 'lena' },
      { op: 'gDecide', id: 'd-3', decision: 'left' },
      { op: 'gDecide', id: 'nope', decision: 'left' },
      // From my own devices through the distributor.
      { op: 'gSynced', incoming: sugg('d-3', 'lena', iso(T0 + 6 * MIN), { decision: 'taken', decidedAt: iso(T0) }) },
      { op: 'gSynced', incoming: sugg('d-3', 'lena', iso(T0 + 6 * MIN), { decision: 'taken', decidedAt: iso(T0 + 20 * MIN) }) },
      { op: 'gSynced', incoming: sugg('d-3', 'lena', iso(T0 + 6 * MIN), { decision: 'maybe', decidedAt: iso(T0 + 30 * MIN) }) },
      { op: 'gSynced', incoming: sugg('d-3', 'lena', iso(T0 + 6 * MIN), { decision: 'left', decidedAt: iso(T0 + 300 * MIN) }) },
      { op: 'gSynced', incoming: sugg('d-4', 'otto', iso(T0 + 7 * MIN), { decision: 'left', decidedAt: iso(T0 + 8 * MIN) }) },
      { op: 'gSynced', incoming: sugg('d-5', 'otto', iso(T0 + 2 * MIN), { decision: 'taken', decidedAt: 'bald' }) },
      { op: 'gSynced', incoming: sugg('d-6', 'otto', iso(T0 + 1 * MIN)) },
      { op: 'gSynced', incoming: sugg('d-7', 'otto', iso(T0 + 9 * MIN)) },
      { op: 'gSynced', incoming: sugg('d-8', 'otto', iso(T0 + 3 * MIN)) },
      { op: 'gOpen' },
      { op: 'gPlan', current: '[{"id":"shared-meal-karin-0","name":"x"},{"id":"a","name":"Frühstück","startTime":"07:00","endTime":"07:30"}]', suggestion: sugg('p', 'karin', iso(T0)) },
      { op: 'gPlan', current: '[]', suggestion: '{"meals":[{"name":1,"from":2}]}' },
      { op: 'gPlan', current: '[{"id":5}]', suggestion: sugg('p', 'karin', iso(T0)) },
      { op: 'gPlan', current: '[null]', suggestion: sugg('p', 'karin', iso(T0)) },
      { op: 'gPlan', current: '[]', suggestion: '{"fromDeviceId":{"a":1},"meals":"x"}' },
      { op: 'gPlan', current: '[]', suggestion: '{"meals":[null]}' },
      { op: 'full', on: true },
      { op: 'gReceive', incoming: sugg('d-9', 'karin', iso(T0 + 10 * MIN)), sender: 'karin' },
      { op: 'gDecide', id: 'd-9', decision: 'left' },
      { op: 'gList' },
      { op: 'full', on: false },
      { op: 'gList' },
      // A stored entry too large for the shelf: the next write lands nowhere.
      { op: 'raw', key: 'aregoland_meal_suggestions', value: '[{"id":"big","fromDeviceId":"otto","sentAt":"2026-10-21T11:00:00.000Z","pad":"@BIG@"}]', big: 600_000 },
      { op: 'full', on: true },
      { op: 'gReceive', incoming: sugg('d-10', 'karin', iso(T0 + 11 * MIN)), sender: 'karin' },
      { op: 'gSynced', incoming: sugg('big', 'otto', iso(T0 - 60 * MIN), { decision: 'left', decidedAt: iso(T0) }) },
      { op: 'gDecide', id: 'big', decision: 'left' },
      { op: 'gList' },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'suggestions-sorting',
    steps: [
      // Many entries with few distinct stamps: the order JavaScript's sort gives
      // with comparators that never answer 0.
      { op: 'raw', key: 'aregoland_meal_suggestions', value: j(Array.from({ length: 80 }, (_, i) => ({
        id: `s-${i}`, fromDeviceId: `p${i % 7}`, meals: meals(['A', '07:00', '08:00']),
        sentAt: iso(T0 - ((i * 37) % 5) * MIN), ...(i % 9 === 0 ? { decision: 'left', decidedAt: iso(T0) } : {}),
      }))) },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('s-new', 'neu', iso(T0 - 2 * MIN)), sender: 'neu' },
      { op: 'gOpen' },
      { op: 'raw', key: 'aregoland_meal_suggestions', value: '[{"id":"a","sentAt":5},{"id":"b"},{"id":"c","sentAt":"2026-10-21T12:00:00.000Z"},{"id":"d","sentAt":null},{"id":"e","sentAt":"10"},{"id":"f","sentAt":[3]},{"id":"g","sentAt":{"x":1}}]' },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('h', 'neu', iso(T0)), sender: 'neu' },
      { op: 'raw', key: 'aregoland_meal_suggestions', value: '[{"id":"a","sentAt":"1"},null]' },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('i', 'neu', iso(T0)), sender: 'neu' },
      { op: 'gReceive', incoming: sugg('a', 'neu', iso(T0)), sender: 'neu' },
      { op: 'gDecide', id: 'a', decision: 'left' },
      { op: 'gDecide', id: 'z', decision: 'left' },
      { op: 'raw', key: 'aregoland_meal_suggestions', value: 'kaputt' },
      { op: 'gOpen' },
      { op: 'gReceive', incoming: sugg('j', 'neu', iso(T0)), sender: 'neu' },
      { op: 'raw', key: 'aregoland_meal_suggestions', value: '["text",{"id":"k","fromDeviceId":"neu","sentAt":"2026-10-21T11:00:00.000Z","meals":[]}]' },
      { op: 'gReceive', incoming: sugg('l', 'neu', iso(T0)), sender: 'neu' },
      { op: 'gDecide', id: 'k', decision: 'taken' },
      { op: 'gList' },
    ],
  },
  {
    name: 'meal-blocks',
    steps: [
      { op: 'raw', key: 'aregoland_calendar_time_blocks', value: j([
        { id: 'work', name: 'Arbeit', daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '16:00', isInterruptible: false, priority: 0 },
        { id: 'cooking-meal-gone', name: 'Weg', daysOfWeek: [0], startTime: '01:00', endTime: '02:00', isInterruptible: true, priority: 1 },
        { id: 'cooking-meal-lunch', name: 'Alt', daysOfWeek: [0], startTime: '11:00', endTime: '11:30', isInterruptible: false, priority: 2, color: 'red' },
      ]) },
      { op: 'bSync', settings: j({ mealBlocks: true, meals: [
        { id: 'breakfast', factory: 'breakfast', from: '07:00', to: '07:30' },
        { id: 'lunch', factory: 'lunch', from: '12:30', to: '13:00' },
        { id: 'late', name: 'Spät', from: '23:00', to: '22:00' },
        { id: 'nofrom', name: 'Ohne', to: '10:00' },
        { id: 'breakfast', name: 'Zweimal', from: '08:00', to: '08:30' },
      ] }) },
      { op: 'bSync', settings: j({ mealBlocks: true, meals: [
        { id: 'breakfast', factory: 'breakfast', from: '07:00', to: '07:30' },
        { id: 'lunch', factory: 'lunch', from: '12:30', to: '13:00' },
        { id: 'breakfast', name: 'Zweimal', from: '08:00', to: '08:30' },
      ] }) },
      { op: 'bSync', settings: j({ mealBlocks: false, meals: [{ id: 'lunch', factory: 'lunch', from: '12:30', to: '13:00' }] }) },
      { op: 'bPlan', current: '[{"id":"cooking-meal-a","name":"x","extra":{"b":1,"a":2}},{"id":"other"}]', settings: j({ mealBlocks: true, meals: [{ id: 'b', name: 'B', from: '10:00', to: '11:00' }, { id: 'a', name: 'A', from: '09:00', to: '09:30' }] }) },
      { op: 'bPlan', current: '[{"id":7}]', settings: j({ mealBlocks: false, meals: [] }) },
      { op: 'bPlan', current: '[]', settings: j({ mealBlocks: 'yes', meals: [{ id: 5, from: '1', to: '2' }] }) },
    ],
  },
];

const CLEAN_INPUTS: string[] = [
  'null', '"x"', '{}', '[]',
  j(meals(['Frühstück', '07:00', '07:30'])),
  '[null,5,"x",[1],{"name":"A","from":"07:00","to":"07:00"},{"name":"B","from":"7:00","to":"08:00"},{"name":"C","from":"07:00","to":"08:00","extra":1},{"name":" ","from":"07:00","to":"08:00"},{"name":5,"from":"07:00","to":"08:00"},{"name":"D","from":"23:00","to":"23:59"},{"name":"E","from":"08:00","to":"07:59"}]',
  j(Array.from({ length: 15 }, (_, i) => ({ name: `${LONG}${i}`, from: '10:00', to: '11:00' }))),
  '[{"name":"\\u2028Zeile\\u00a0","from":"10:00","to":"10:01"}]',
];

const BUILD_INPUTS: [string, string][] = [
  [j(meals(['Frühstück', '07:00', '07:30'], ['Abend', '18:00', '19:00'])), '{"deviceId":"me1","name":"Ich"}'],
  ['[{"name":"Snack"}]', '{"deviceId":"me1","name":"Ich"}'],
  [j(meals(['Mittag', '12:00', '13:00'])), '{"name":5}'],
  [j(meals(['Mittag', '12:00', '13:00'])), '{}'],
];

export async function build() {
  const env = installEnv('cooking-vectors-3642aa');
  // Card 14 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  // The ids drawn in a step (`crypto.randomUUID()`), so a replay can hand the same ones in.
  const realUUID = crypto.randomUUID;
  const drawn: string[] = [];
  Object.defineProperty(crypto, 'randomUUID', {
    value: () => { const u = realUUID.call(crypto); drawn.push(u); return u; }, configurable: true, writable: true,
  });
  try {
    const recipes = await import('../../../src/app/lib/recipes');
    const plan = await import('../../../src/app/lib/meal-plan');
    const settings = await import('../../../src/app/lib/cooking-settings');
    const sugg = await import('../../../src/app/lib/meal-suggestions');
    const blocks = await import('../../../src/app/lib/cooking-blocks');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    // What the app reads — a refused write lies on the shelf. Only where it differs.
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const withUndef = (step: Step, base: unknown): Record<string, unknown> => {
      if (!step.undefFront && !step.undefBack) return base as Record<string, unknown>;
      const front = Object.fromEntries(((step.undefFront as string[] | undefined) ?? []).map((k) => [k, undefined]));
      const out: Record<string, unknown> = { ...front, ...(base as object) };
      for (const k of (step.undefBack as string[] | undefined) ?? []) out[k] = undefined;
      return out;
    };
    const pickId = (step: Step, list: { id?: unknown }[]) => (step.at !== undefined ? list[step.at as number]?.id : step.id) as string;
    const nameOf = (m: { id: unknown; name?: string; factory?: string }) => m.name ?? `factory:${m.factory}`;

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        drawn.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            // ── recipes ──
            case 'rLoad': ret = recipes.loadRecipes(); break;
            case 'rSave': ret = recipes.saveRecipes(JSON.parse(step.list as string)); break;
            case 'rGet': ret = recipes.getRecipe(pickId(step, recipes.loadRecipes())); break;
            case 'rByName': {
              const list = step.recipes === 'stored' ? recipes.loadRecipes() : JSON.parse(step.recipes as string);
              const hit = recipes.findRecipeByName(list, step.name as string);
              ret = hit === undefined ? undefined : { index: list.indexOf(hit) };
              break;
            }
            case 'rAdd': {
              const input = withUndef(step, JSON.parse(step.input as string));
              if (step.photoChars) input.photo = 'x'.repeat(step.photoChars as number);
              ret = recipes.addRecipe(input as never);
              break;
            }
            case 'rUpdate': ret = recipes.updateRecipe(pickId(step, recipes.loadRecipes()), withUndef(step, JSON.parse(step.patch as string)) as never); break;
            case 'rRemove': ret = recipes.removeRecipe(pickId(step, recipes.loadRecipes())); break;
            // ── meal plan ──
            case 'mLoad': ret = plan.loadMealPlan(); break;
            case 'mSave': ret = plan.saveMealPlan(JSON.parse(step.list as string)); break;
            case 'mDay': ret = plan.getMealsForDay(step.day as string); break;
            case 'mName': ret = plan.mealDisplayName(JSON.parse(step.meal as string), JSON.parse(step.recipes as string)); break;
            case 'mAdd': ret = plan.addMeal(withUndef(step, JSON.parse(step.input as string)) as never); break;
            case 'mUpdate': ret = plan.updateMeal(pickId(step, plan.loadMealPlan()), withUndef(step, JSON.parse(step.patch as string)) as never); break;
            case 'mRemove': ret = plan.removeMeal(pickId(step, plan.loadMealPlan())); break;
            // ── settings ──
            case 'sLoad': ret = settings.loadCookingSettings(); break;
            case 'sUpdate': ret = settings.updateCookingSettings((s) => ({ ...s, ...JSON.parse(step.patch as string) })); break;
            case 'sReplace': ret = settings.updateCookingSettings(() => JSON.parse(step.value as string)); break;
            case 'sDefault': ret = settings.defaultCookingSettings(JSON.parse(step.recipes as string)); break;
            case 'sNormalize':
              ret = settings.normalizeCookingSettings(step.raw === undefined ? undefined : JSON.parse(step.raw as string), JSON.parse(step.recipes as string));
              break;
            // ── shared meals ──
            case 'gList': ret = store.readLocalList('aregoland_meal_suggestions'); break;
            case 'gOpen': ret = sugg.openMealSuggestions(); break;
            case 'gReceive': {
              ret = sugg.applyReceivedMealSuggestion(JSON.parse(step.incoming as string), step.sender as string);
              break;
            }
            case 'gSynced': ret = sugg.applySyncedMealSuggestion(JSON.parse(step.incoming as string)); break;
            case 'gDecide': ret = sugg.decideMealSuggestion(step.id as string, step.decision as 'taken' | 'left'); break;
            case 'gPlan': ret = sugg.suggestionBlocksPlan(JSON.parse(step.current as string), JSON.parse(step.suggestion as string)); break;
            // ── meal blocks ──
            case 'bPlan': ret = blocks.mealBlocksPlan(JSON.parse(step.current as string), JSON.parse(step.settings as string), nameOf as never); break;
            case 'bSync': ret = blocks.syncMealTimeBlocks(JSON.parse(step.settings as string), nameOf as never); break;
            default: throw new Error(`cooking vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('cooking vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        out.push({ ...step, now: clock, ret, events: [...events], ids: [...drawn], after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    // 6426: meals as time blocks hand their reminders to the reminder line
    // without waiting (`time-blocks-store.ts`); since 6427 that line runs each
    // plan after the one before, so they ended after this writer and fired
    // their signal inside the next writer's step (dashboard's prune). The
    // writer leaves only when no more signal comes for 20 turns of the loop.
    for (let quiet = 0, turns = 0; quiet < 20 && turns < 2000; turns++) {
      const seen = events.length;
      await new Promise<void>((r) => setTimeout(r, 0));
      quiet = events.length === seen ? quiet + 1 : 0;
    }
    setFull(false);
    localStorage.clear();

    clock = T0;
    return {
      about: 'Kochen: recipes, meal plan, Settings › Kochen, shared meals (receiver), meals as time blocks (3642aa)',
      scenarios,
      dateParse: Object.fromEntries([...parsed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      clean: CLEAN_INPUTS.map((input) => ({ input, meals: text(sugg.cleanMeals(JSON.parse(input))) })),
      build: BUILD_INPUTS.map(([mealsIn, me]) => {
        let made: unknown;
        try { made = text(sugg.buildMealSuggestion(JSON.parse(mealsIn), JSON.parse(me))); } catch (e) { made = { throws: (e as Error).name }; }
        return { meals: mealsIn, me, made };
      }),
      defaults: text(settings.defaultCookingSettings()),
    };
  } finally {
    Object.defineProperty(crypto, 'randomUUID', { value: realUUID, configurable: true, writable: true });
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cooking: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('cooking: no step makes the code throw');
  if (!steps.some((s) => s.op === 'rAdd' && s.ret === null)) problems.push('cooking: the refusing store never refused an add');
  return problems;
}
