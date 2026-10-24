/**
 * Discover vectors (N2, 3642u; card 8 sections 8.8/8.11, card 0.134): the
 * category choice of this device as the web app keeps it, written by the web
 * app's own functions (`src/app/lib/discover-categories.ts`) —
 *
 *   * the cleaning of a stored list (`parseDiscoverCategoryPrefs`) over a table
 *     of texts: unknown and repeated ids, appended categories, JavaScript's
 *     reading of `visible`, broken JSON, duplicate members, a lone surrogate;
 *   * „is this the default?" (`isDefaultDiscoverCategoryPrefs`) over a table,
 *     with JavaScript's truthiness and the TypeError on a `null` entry;
 *   * the stored key `aregoland.discover.categories.v1.<deviceId>` after every
 *     save and reset, with and without an identity, on two devices, with a
 *     store that refuses writes (the refused value waits on the shelf `load`
 *     reads), with the event each step fired and what `load` gives after it;
 *   * the screen's gate (`DiscoverScreen`): below `tile:discover` nothing,
 *     else the visible categories in order — the gate's answer is card 0's.
 *
 * Since 3642u these functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_discover.rs`).
 */
import { installEnv } from './env';

const DEV_A = 'dev-A-3642u';
const DEV_B = 'dev-B-3642u';
const KEYS = [`aregoland.discover.categories.v1.${DEV_A}`, `aregoland.discover.categories.v1.${DEV_B}`] as const;
const identity = (deviceId: string) => JSON.stringify({ deviceId, displayName: 'Vektor', createdAt: '2026-10-21T12:00:00.000Z' });

type Op = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Op[] }

const ORDER = '[{"id":"dating","visible":true},{"id":"friends","visible":true},{"id":"travel","visible":true},{"id":"events","visible":true},{"id":"networking","visible":true},{"id":"politik","visible":true}]';

const SCENARIOS: Scenario[] = [
  {
    name: 'no-identity-writes-nothing',
    steps: [
      { op: 'load' },
      // The record as text: the file sorts object members, the store keeps the writer's order.
      { op: 'save', prefs: '[{"id":"politik","visible":false}]' },
      { op: 'reset' },
      { op: 'identity', value: '{"displayName":"ohne Gerät"}' },
      { op: 'save', prefs: '[{"id":"politik","visible":false}]' },
      { op: 'identity', value: 'null' },
      { op: 'save', prefs: '[{"id":"politik","visible":false}]' },
    ],
  },
  {
    name: 'save-load-reset',
    steps: [
      { op: 'identity', value: identity(DEV_A) },
      { op: 'load' },
      { op: 'save', prefs: '[{"id":"politik","visible":true},{"id":"dating","visible":false},{"id":"friends","visible":true},{"id":"travel","visible":true},{"id":"events","visible":false},{"id":"networking","visible":true}]' },
      { op: 'load' },
      { op: 'save', prefs: ORDER },
      { op: 'reset' },
      { op: 'reset' },
      { op: 'save', prefs: '[]' },
      { op: 'save', prefs: '[{"id":"dating","visible":false},{"id":"friends","visible":false},{"id":"travel","visible":false},{"id":"events","visible":false},{"id":"networking","visible":false},{"id":"politik","visible":false}]' },
    ],
  },
  {
    name: 'save-takes-what-it-is-given',
    steps: [
      { op: 'identity', value: identity(DEV_A) },
      // Members beyond id/visible drop out; the order is always id, visible.
      { op: 'save', prefs: '[{"visible":false,"id":"travel","extra":1},{"id":"dating"},{"visible":true}]' },
      // Unknown ids and odd values are stored as given; reading cleans them.
      { op: 'save', prefs: '[{"id":"nope","visible":"ja"},{"id":"travel","visible":0},{"id":"travel","visible":false},{"id":12,"visible":null},5,"x",[1],{}]' },
      { op: 'save', prefs: '[{"id":"events","visible":1.5e300},{"id":"friends","visible":-0},{"id":"politik","visible":{"a":[1,"b"]}}]' },
      // Half a surrogate pair in a value (a cut string): JSON.stringify writes it escaped.
      { op: 'save', prefs: '[{"id":"\\ud800","visible":false},{"id":"Grüße 😀","visible":true}]' },
      // A null entry: destructuring throws, nothing is written.
      { op: 'save', prefs: '[{"id":"dating","visible":false},null]' },
    ],
  },
  {
    name: 'two-devices',
    steps: [
      { op: 'identity', value: identity(DEV_A) },
      { op: 'save', prefs: '[{"id":"networking","visible":false}]' },
      { op: 'identity', value: identity(DEV_B) },
      { op: 'load' },
      { op: 'save', prefs: '[{"id":"politik","visible":true}]' },
      { op: 'identity', value: identity(DEV_A) },
      { op: 'load' },
      { op: 'reset' },
      { op: 'identity', value: identity(DEV_B) },
      { op: 'load' },
    ],
  },
  {
    name: 'stored-text-read-as-javascript-does',
    steps: [
      { op: 'identity', value: identity(DEV_A) },
      { op: 'raw', key: KEYS[0], value: '{' },
      { op: 'raw', key: KEYS[0], value: '' },
      { op: 'raw', key: KEYS[0], value: '{"id":"dating"}' },
      { op: 'raw', key: KEYS[0], value: '[{"id":"travel","visible":false,"visible":true},{"id":"dating","id":"politik","visible":false}]' },
      { op: 'raw', key: KEYS[0], value: '[{"id":"\\ud83d","visible":false},{"id":"events","visible":false,"x":"\\udc00"}]' },
      { op: 'raw', key: KEYS[0], value: '[null,false,0,"dating",["dating"],{"id":"constructor"},{"id":"toString"},{"id":"__proto__"},{"id":"friends","visible":null}]' },
      { op: 'raw', key: KEYS[0], value: '  [ {"id" : "politik" , "visible" : false } ]  ' },
      { op: 'raw', key: KEYS[0], value: '[{"id":"politik","visible":false}] x' },
      { op: 'raw', key: KEYS[0], value: null },
    ],
  },
  {
    name: 'store-refuses',
    steps: [
      { op: 'identity', value: identity(DEV_A) },
      { op: 'save', prefs: '[{"id":"politik","visible":true},{"id":"dating","visible":false}]' },
      { op: 'full', on: true },
      // Refused: the shelf holds it, `load` reads it there, the store keeps the old.
      { op: 'save', prefs: '[{"id":"travel","visible":false}]' },
      { op: 'load' },
      { op: 'reset' },
      { op: 'save', prefs: '[{"id":"events","visible":false}]' },
      { op: 'full', on: false },
      { op: 'load' },
      { op: 'save', prefs: '[{"id":"events","visible":false}]' },
    ],
  },
];

/** Stored texts the cleaning reads (`parseDiscoverCategoryPrefs`). */
const PARSE_INPUTS: (string | null)[] = [
  null, '', '{', 'null', '0', '"x"', '{"id":"dating"}', '[]', '[[]]', ORDER,
  '[{"id":"politik","visible":true},{"id":"dating","visible":false},{"id":"nope","visible":true},{"id":"dating","visible":true},{"id":"travel","visible":true},{"id":"events","visible":false},{"id":"networking","visible":true}]',
  '[{"id":"friends","visible":0},{"id":"travel","visible":""},{"id":"events","visible":"false"},{"id":"dating"},{"id":"politik","visible":null}]',
  '[{"id":"travel","visible":false,"visible":true}]',
  '[{"id":"\\ud800"},{"id":"networking","visible":false,"note":"\\udfff"}]',
  '[{"ID":"dating","visible":false},{"id":" dating","visible":false},{"id":"Dating","visible":false}]',
  'true', '[1,2,3]', ' [] ', '[]]',
];

/** Lists `isDefaultDiscoverCategoryPrefs` judges (as JSON text). */
const DEFAULT_INPUTS: string[] = [
  ORDER,
  '[]',
  '[{"id":"dating","visible":true}]',
  ORDER.replace('"politik","visible":true', '"politik","visible":false'),
  ORDER.replace('"dating","visible":true},{"id":"friends"', '"friends","visible":true},{"id":"dating"'),
  ORDER.replace(/"visible":true/g, '"visible":1'),
  ORDER.replace(/"visible":true/g, '"visible":"no"'),
  ORDER.replace('"visible":true', '"visible":0'),
  ORDER.replace(/"visible":true/g, '"visible":{}'),
  '[{"id":"dating","visible":true},null,{},{},{},{}]',
  '[{"id":"dating","visible":false},null,{},{},{},{}]',
  '[null,{},{},{},{},{}]',
  '[1,2,3,4,5,6]',
  ORDER.replace('[', '[{"id":"dating","visible":true},'),
];

export async function build() {
  const env = installEnv('discover-vectors-3642u');
  // 3642by: card 8 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const discover = await import('../../../src/app/lib/discover-categories');
    const identityMod = await import('../../../src/app/auth/identity');
    const catalog = await import('../../../src/app/lib/fsk-catalog');
    const fsk = await import('../../../src/app/auth/fsk');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const thrown = (f: () => unknown) => {
      try { return f(); } catch (e) { return { throws: (e as Error).name }; }
    };
    // What the adapter hands the core as the device (card 2's identity).
    const deviceId = () => identityMod.loadIdentity()?.deviceId ?? null;
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      for (const step of sc.steps) {
        events.length = 0;
        let ret: unknown;
        switch (step.op) {
          case 'load': ret = discover.loadDiscoverCategoryPrefs(); break;
          case 'save': ret = thrown(() => discover.saveDiscoverCategoryPrefs(JSON.parse(step.prefs as string)) ?? null); break;
          case 'reset': ret = discover.resetDiscoverCategoryPrefs() ?? null; break;
          case 'identity':
            if (step.value === null) localStorage.removeItem('aregoland_identity');
            else localStorage.setItem('aregoland_identity', step.value as string);
            ret = null;
            break;
          case 'full': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`discover vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret,
          events: [...events],
          after: { deviceId: deviceId(), store: stored(), load: discover.loadDiscoverCategoryPrefs() },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();

    // The screen (DiscoverScreen): card 0's gate, then the visible rows in order.
    const SHOWN_PREFS = [ORDER, PARSE_INPUTS[10] as string, PARSE_INPUTS[11] as string, '[{"id":"dating","visible":false}]'];
    const screen = [];
    for (const level of [0, 6, 12, 16, 18]) {
      localStorage.clear();
      fsk.saveFsk({ level: level as 0, verified: level > 0, verifiedAt: null, method: level > 0 ? 'self' : null });
      const blocked = catalog.isScreenFskBlocked('discover');
      screen.push({
        level,
        screenBlocked: blocked,
        shown: SHOWN_PREFS.map((raw) => {
          const prefs = discover.parseDiscoverCategoryPrefs(raw);
          return { raw, shown: blocked ? null : prefs.filter((p) => p.visible) };
        }),
      });
    }
    localStorage.clear();

    return {
      about: 'the Discover categories: the default order, the cleaning of a stored list, the stored choice per device after every save and reset, the default test and the screen gate (3642u)',
      defaultOrder: [...discover.DISCOVER_CATEGORY_DEFAULT_ORDER],
      prefix: discover.DISCOVER_CATEGORIES_PREFIX,
      event: discover.DISCOVER_CATEGORIES_EVENT,
      parse: PARSE_INPUTS.map((raw) => ({ raw, prefs: discover.parseDiscoverCategoryPrefs(raw) })),
      isDefault: DEFAULT_INPUTS.map((prefs) => ({ prefs, ret: thrown(() => discover.isDefaultDiscoverCategoryPrefs(JSON.parse(prefs))) })),
      scenarios,
      screen,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('discover: a scenario is missing');
  const refused = doc.scenarios.find((s) => s.name === 'store-refuses');
  const shelved = refused?.steps.find((s) => s.op === 'load' && s.after.store[KEYS[0]] !== JSON.stringify(s.ret));
  if (!shelved) problems.push('discover: the refusing store never left a value on the shelf');
  if (!doc.screen.some((s) => s.screenBlocked) || !doc.screen.some((s) => !s.screenBlocked)) problems.push('discover: the screen gate never changes over the levels');
  return problems;
}
