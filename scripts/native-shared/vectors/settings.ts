/**
 * Settings vectors (N2, 3642bg; card 0 0.1.2, 0.1.92, 0.30; card 2 2.4.2, 2.4.4,
 * 2.4.42): the app's appearance and language settings as the web app keeps
 * them, written by the web app's own functions —
 *
 *   * the active look: `aregoland_dark_mode` (light/dark/system, the pre-2762
 *     values) and `aregoland_theme` (everything else) after every `saveTheme`,
 *     and what `loadTheme` reads back from whatever lies there (broken JSON,
 *     JSON that is no object, the old `dark` member, extra members, integer
 *     keys, a value JavaScript's destructuring cannot take);
 *   * the named themes `aregoland_theme_profiles`: the pre-2762 `dark`
 *     migration, broken rows, adding (the id is `crypto.randomUUID()`) and
 *     deleting (an empty list drops the key), with a store that refuses;
 *   * the share code `AT1…` both ways, `themesEqual`, the default look;
 *   * the language list (`languages.ts`).
 *
 * Objects whose member order the app keeps (a config the caller stores again)
 * are recorded as their JSON TEXT — the file sorts object members.
 *
 * Since 3642bg these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_settings.rs`).
 */
import { installEnv } from './env';

const KEYS = ['aregoland_dark_mode', 'aregoland_theme', 'aregoland_theme_profiles'] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const cfg = (over: Record<string, unknown> = {}) => JSON.stringify({
  mode: 'system', accent: 'blue', bgTint: 'neutral', textTint: 'neutral', iconVivid: 'standard',
  fontSize: 'normal', font: 'system', roundness: 'normal', density: 'normal', reduceMotion: false, ...over,
});

const SCENARIOS: Scenario[] = [
  {
    name: 'save-and-load',
    steps: [
      { op: 'load' },
      { op: 'save', config: cfg({ fontSize: 'large' }) },
      { op: 'save', config: cfg({ mode: 'dark', accent: 'pink', bgTint: 'warm', textTint: 'violet', iconVivid: 'soft', font: 'dyslexic', roundness: 'round', density: 'airy', reduceMotion: true }) },
      { op: 'save', config: cfg({ mode: 'light' }) },
      // A caller-built config in its own member order, with extra members.
      { op: 'save', config: '{"accent":"teal","mode":"dark","zeta":1,"2":"zwei","alpha":{"b":1,"a":[1.5,"x",null]},"1":true}' },
      // Values that are not strings.
      { op: 'save', config: '{"mode":12,"accent":"cyan"}' },
      { op: 'save', config: '{"mode":null}' },
      { op: 'save', config: '{"mode":["dark","x"],"font":"serif"}' },
      { op: 'save', config: '{"mode":{"a":1}}' },
      { op: 'save', config: '{"accent":"amber"}' },
      { op: 'save', config: '{"mode":true,"reduceMotion":1e21,"n":0.000001,"m":1e-7,"big":12345678901234567890}' },
    ],
  },
  {
    name: 'stored-mode-values',
    steps: [
      ...[null, 'light', 'false', 'dark', 'true', 'system', 'Unsinn', '', 'DARK', ' dark'].map((v) => ({ op: 'raw', key: 'aregoland_dark_mode', value: v })),
    ],
  },
  {
    name: 'stored-theme-records',
    steps: [
      ...[
        null, '{}', '{"accent":"green","dark":true,"mode":"dark","fontSize":"large"}', '{"iconVivid":"vivid"}',
        '{"iconVivid":"soft","extra":1,"2":"x","1":"y"}', 'kaputt', '5', '"ab"', '"a😀"', '[1,{"z":1,"a":2}]', 'true', '[]',
        '{"accent":null}', '{"reduceMotion":"yes","font":12.50}', '{"nested":{"b":1,"a":2}}', '{"a":1,"b":2,"a":3}',
        '{"__proto__":{"x":1},"accent":"indigo"}', '{"mode":"light","dark":false,"density":"compact"}',
        '{ "accent" : "violet" , "list" : [ 1 , 2 ] }', '{"s":"\\u2028\\u0007\\"\\\\/é\\ud83d\\ude00"}', '{"4294967295":1,"4294967294":2,"01":3}',
      ].map((v) => ({ op: 'raw', key: 'aregoland_theme', value: v })),
      // JSON null: `const { … } = null` throws — loadTheme throws.
      { op: 'raw', key: 'aregoland_theme', value: 'null' },
      { op: 'raw', key: 'aregoland_theme', value: null },
    ],
  },
  {
    name: 'named-themes',
    steps: [
      { op: 'profiles' },
      { op: 'add', name: 'Abend', config: cfg({ mode: 'dark', accent: 'violet' }) },
      { op: 'add', name: 'Tag', config: '{"mode":"light","accent":"amber","iconVivid":"vivid","7":"x"}' },
      { op: 'add', name: '', config: '{}' },
      { op: 'delete', id: 'gibt-es-nicht' },
      { op: 'deleteAt', index: 1 },
      { op: 'deleteAt', index: 0 },
      { op: 'deleteAt', index: 0 },
      { op: 'profiles' },
    ],
  },
  {
    name: 'stored-theme-lists',
    steps: [
      ...[
        '[]', 'kaputt', '{}', 'null', '"x"',
        JSON.stringify([
          null, 1, 'str', [], { id: 'x' }, { id: 7, name: 'N' }, { id: 'y', name: 3 },
          { id: 'a', name: 'A', config: { dark: true } },
          { id: 'b', name: 'B', config: { dark: false, accent: 'pink' } },
          { id: 'c', name: 'C', config: { mode: 'light', dark: true } },
          { id: 'd', name: 'D', config: { mode: 'weird', dark: 'yes' } },
          { id: 'e', name: 'E', config: [1, 2] },
          { id: 'f', name: 'F', config: 'str' },
          { id: 'g', name: 'G' },
          { id: 'h', name: 'H', config: { iconVivid: 'vivid', x: { b: 1, a: 0 }, 3: 'drei' }, extra: 1 },
          { id: 'i', name: 'I', config: null },
          { name: 'J', id: 'j', config: { mode: 'dark', dark: false, reduceMotion: true } },
        ]),
        '[{"id":"k","name":"K","id":"k2","config":{"accent":"cyan","accent":"teal"}}]',
      ].map((v) => ({ op: 'raw', key: 'aregoland_theme_profiles', value: v })),
      // An add on top of a list with broken rows keeps only the good rows.
      { op: 'add', name: 'Neu', config: cfg({ accent: 'green' }) },
      { op: 'delete', id: 'k2' },
    ],
  },
  {
    name: 'store-refuses',
    steps: [
      { op: 'save', config: cfg({ accent: 'teal' }) },
      { op: 'add', name: 'Eins', config: cfg() },
      { op: 'add', name: 'Zwei', config: cfg({ mode: 'dark' }) },
      { op: 'full', on: true },
      { op: 'save', config: cfg({ accent: 'pink', mode: 'light' }) },
      { op: 'add', name: 'Drei', config: cfg() },
      { op: 'deleteAt', index: 0 },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_theme_profiles', value: JSON.stringify([{ id: 'nur', name: 'Nur', config: { accent: 'cyan' } }]) },
      { op: 'full', on: true },
      // Deleting the last one drops the key — that makes room, so it goes.
      { op: 'deleteAt', index: 0 },
      { op: 'profiles' },
      { op: 'full', on: false },
      { op: 'save', config: cfg({ accent: 'pink', mode: 'light' }) },
    ],
  },
];

const MODE_INPUTS: (string | null)[] = [null, 'light', 'false', 'dark', 'true', 'system', 'Unsinn', '', 'Light', 'dark '];
const ICON_INPUTS: unknown[] = ['soft', 'standard', 'vivid', null, 1, 'SOFT', true, { x: 1 }, ['soft'], ''];

const SHARE_INPUTS = [
  'AT11052030110', 'xxAT10000000000yy', 'AT1999999999', 'AT19999999999', 'at11052030110', 'AT1123', 'AT1AT10123456789',
  'https://app.aregoland.eu/?theme=AT12000000001', '', 'AT1٠١٢٣٤٥٦٧٨٩', 'AT18999999999', 'AT10123456789012', 'AT1 1052030110',
  'AT102345678912345', 'AT12201234561',
];

const ENCODE_INPUTS: string[] = [
  cfg(),
  cfg({ mode: 'light', accent: 'pink', bgTint: 'warm', textTint: 'blue', iconVivid: 'soft', fontSize: 'xlarge', font: 'legible', roundness: 'square', density: 'compact', reduceMotion: true }),
  cfg({ mode: 'dark', accent: 'rot', iconVivid: 'vivid', reduceMotion: 'yes' }),
  cfg({ reduceMotion: 0, font: null }),
  '{}',
  '{"mode":"system","reduceMotion":[],"accent":["pink"]}',
];

const EQUAL_INPUTS: [string, string][] = [
  [cfg(), cfg()],
  [cfg(), cfg({ accent: 'pink' })],
  [cfg(), cfg({ reduceMotion: true })],
  [cfg({ extra: 1 }), cfg({ extra: 2 })],
  ['{}', '{}'],
  ['{"mode":null}', '{}'],
  ['{"density":1}', '{"density":1.0}'],
  [cfg({ mode: 'dark' }), cfg({ mode: 'light' })],
  ['{"accent":{"a":1}}', '{"accent":{"a":1}}'],
];

const LANGUAGE_NAMES = ['de', 'en', 'ar', 'no', 'nb', 'xx', '', 'constructor', 'DE', 'uk'];

export async function build() {
  const env = installEnv('settings-vectors-3642bg');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const theme = await import('../../../src/app/lib/theme');
    const languages = await import('../../../src/app/lib/languages');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const loaded = () => {
      try { return JSON.stringify(theme.loadTheme()); } catch (e) { return { throws: (e as Error).name }; }
    };
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      for (const step of sc.steps) {
        events.length = 0;
        let ret: unknown;
        switch (step.op) {
          case 'load': ret = loaded(); break;
          // A config without a usable `mode` (null, missing) throws in the store
          // door (`localStoreCost` reads `value.length`) before anything is written.
          case 'save':
            try { ret = theme.saveTheme(JSON.parse(step.config as string)); } catch (e) { ret = { throws: (e as Error).name }; }
            break;
          case 'profiles': ret = JSON.stringify(theme.loadThemeProfiles()); break;
          case 'add': {
            const r = theme.addThemeProfile(step.name as string, JSON.parse(step.config as string));
            ret = { list: JSON.stringify(r.list), stored: r.stored, id: r.list[r.list.length - 1].id };
            break;
          }
          case 'delete': {
            const r = theme.deleteThemeProfile(step.id as string);
            ret = { list: JSON.stringify(r.list), stored: r.stored };
            break;
          }
          case 'deleteAt': {
            const id = theme.loadThemeProfiles()[step.index as number].id;
            const r = theme.deleteThemeProfile(id);
            ret = { list: JSON.stringify(r.list), stored: r.stored, id };
            break;
          }
          case 'full': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`settings vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret: ret === undefined ? null : ret,
          events: [...events],
          after: { store: stored(), theme: loaded(), profiles: JSON.stringify(theme.loadThemeProfiles()) },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();

    return {
      about: 'the appearance settings (active look, named themes, share code) and the language list (3642bg)',
      defaultTheme: JSON.stringify(theme.DEFAULT_THEME),
      sharePrefix: theme.THEME_SHARE_PREFIX,
      modes: MODE_INPUTS.map((raw) => ({ raw, mode: theme.readThemeMode(raw) })),
      icons: ICON_INPUTS.map((raw) => ({ raw, icon: theme.readIconVivid(raw) })),
      scenarios,
      encode: ENCODE_INPUTS.map((config) => ({ config, code: theme.encodeThemeShare(JSON.parse(config)) })),
      decode: SHARE_INPUTS.map((input) => {
        const d = theme.decodeThemeShare(input);
        return { input, config: d === null ? null : JSON.stringify(d) };
      }),
      equal: EQUAL_INPUTS.map(([a, b]) => ({ a, b, equal: theme.themesEqual(JSON.parse(a), JSON.parse(b)) })),
      languages: JSON.stringify(languages.LANGUAGES),
      languageCodes: [...languages.LANGUAGE_CODES],
      languageNames: LANGUAGE_NAMES.map((code) => ({ code, name: languages.languageName(code) })),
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('settings: a scenario is missing');
  const refused = doc.scenarios.find((s) => s.name === 'store-refuses');
  if (!refused?.steps.some((s) => s.ret === false)) problems.push('settings: the refusing store never refused a save');
  if (doc.decode.every((d) => d.config === null)) problems.push('settings: no share code was read');
  return problems;
}
