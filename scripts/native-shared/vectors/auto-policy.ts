/**
 * What this device fetches and uploads by itself (4933b;
 * `src/app/lib/auto-fetch-limit.ts`, 870i/1490af, and
 * `src/app/lib/auto-upload-policy.ts`, 939): the size up to which a file
 * comes unasked — the default, the stored text read back (nothing stored, no
 * device, an unreadable store, „never ask", „always ask", whole and odd
 * numbers, texts that are no number), the choice written (never, always,
 * whole, broken and huge numbers, no device) and which size may come unasked
 * against which value (the stored one when none is given); and uploading by
 * itself on mobile data — the switch's stored text read back and written,
 * and when an automatic upload waits (detected mobile data, unknown network,
 * the switch on and off).
 *
 * The functions are cut from the files and run as they are; the device's
 * key, its store, the network reading and the change events stand in with
 * each step's data (`world`), and what they wrote and fired is recorded
 * (`calls`). Numbers come out as `String(n)` (`{"num": …}`), so „never ask"
 * (`Infinity`) survives the JSON. Replayed by the core in
 * `core/tests/vectors_auto_policy.rs`; written from HEAD's web files and
 * through the adapters over the core, the same.
 */
import { cut, drive, ts } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FETCH = 'src/app/lib/auto-fetch-limit.ts';
const UPLOAD = 'src/app/lib/auto-upload-policy.ts';
const MB = 1024 * 1024;

type World = { device?: boolean; raw?: string | null; throws?: boolean; cellular?: unknown };

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(file: string, name: string, scope: Record<string, unknown>): unknown {
  const c = cut(file, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: file }).value : undefined;
}

export async function build() {
  const env = installEnv('auto-policy-4933b');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = {};
    const read = () => {
      if (world.throws) throw new Error('store unreadable');
      return world.raw ?? null;
    };
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error,
      limitKey: () => (world.device === false ? null : 'aregoland.autofetch.limit.v1.dev1'),
      readLocal: (key: string) => { calls.push(['read', key]); return read(); },
      writeLocal: (key: string, value: unknown) => { calls.push(['write', key, value]); return true; },
      localStorage: { getItem: (key: string) => read() === null ? null : (void key, read()) },
      isOnCellular: () => world.cellular,
      window: { dispatchEvent: (e: { type: string }) => { calls.push(['event', e.type]); return true; } },
      CustomEvent: class { type: string; constructor(t: string) { this.type = t; } },
      Event: class { type: string; constructor(t: string) { this.type = t; } },
      AUTO_FETCH_LIMIT_CHANGED_EVENT: 'aregoland-auto-fetch-limit-changed',
      STORAGE_KEY: 'aregoland_auto_upload_cellular',
      CHANGED_EVENT: 'aregoland-auto-upload-cellular-changed',
    };
    // HEAD's constants (gone in the adapters) and the adapters' helpers.
    for (const name of ['NEVER_ASK', 'ALWAYS_ASK', 'AUTO_FETCH_DEFAULT_BYTES', 'AUTO_FETCH_UNLIMITED', 'AUTO_FETCH_NONE']) {
      const v = constant(FETCH, name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (file: string, name: string, need = true) => {
      const c = cut(file, name);
      if (!c.node) {
        if (need) throw new Error(`auto-policy vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: file }).value as (...a: unknown[]) => unknown;
    };
    for (const [file, name] of [[FETCH, 'ask'], [UPLOAD, 'uploadAsk'], [FETCH, 'autoFetchDefaultBytes']] as const) {
      const f = fn(file, name, false);
      if (f) scope[name] = f;
    }
    const load = fn(FETCH, 'loadAutoFetchLimit');
    scope.loadAutoFetchLimit = load;
    const save = fn(FETCH, 'saveAutoFetchLimit');
    const may = fn(FETCH, 'mayAutoFetch');
    const allowed = fn(UPLOAD, 'isCellularAutoUploadAllowed');
    scope.isCellularAutoUploadAllowed = allowed;
    const setAllowed = fn(UPLOAD, 'setCellularAutoUploadAllowed');
    const defer = fn(UPLOAD, 'shouldDeferAutoUpload');

    const out = (v: unknown) => (typeof v === 'number' ? { num: String(v) } : v);
    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, f: string, w: World, args: unknown[], run: () => unknown) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        ret = J(out(run()));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: f, world: J(w), args: J(args.map(out)), ret, calls: J(calls) });
    };

    // ── the default ───────────────────────────────────────────────────────
    add('the default', 'defaultBytes', {}, [], () =>
      scope.autoFetchDefaultBytes ? (scope.autoFetchDefaultBytes as () => number)() : scope.AUTO_FETCH_DEFAULT_BYTES);

    // ── the stored text read back ─────────────────────────────────────────
    const raws: Array<string | null> = [
      null, 'unlimited', 'none', 'Unlimited', 'NONE', ' unlimited', 'unlimited ', '0', '-0', '-5', '-Infinity', '1', '42',
      '1048576', '20971520', '209715200', '1.5', '0.25', ' 42 ', '\t7\n', '0x10', '0X1f', '0o17', '0b101', '0b2', '1e3',
      '1E-3', '1e400', '-1e400', 'Infinity', '+Infinity', 'NaN', '', '   ', 'abc', '12abc', '__proto__', 'constructor',
      'true', 'null', '9007199254740993', '1e21', '123456789012345678901234567890', '.5', '5.', '+7', '1_000', '١٢',
    ];
    for (const raw of raws) add(`load: ${J(raw)}`, 'load', { raw }, [], () => load());
    add('load: no device', 'load', { device: false, raw: '42' }, [], () => load());
    add('load: no device, nothing stored', 'load', { device: false }, [], () => load());
    add('load: the store throws', 'load', { throws: true, raw: '42' }, [], () => load());

    // ── the choice written ────────────────────────────────────────────────
    const limits: number[] = [Infinity, -Infinity, 0, -0, -1, -0.5, 0.5, 1, 1.9, 42, 20 * MB, 200 * MB, 200 * MB + 0.75, NaN, 1e21, 1e300, 5e-7, 2 ** 53 + 2, Number.MAX_VALUE];
    for (const limit of limits) add(`save: ${String(limit)}`, 'save', {}, [limit], () => save(limit));
    add('save: no device', 'save', { device: false }, [42], () => save(42));
    add('save: no device, never', 'save', { device: false }, [Infinity], () => save(Infinity));

    // ── which size may come unasked ───────────────────────────────────────
    const sizes: number[] = [0, -1, 1, 20 * MB - 1, 20 * MB, 20 * MB + 1, 200 * MB, 200 * MB + 1, 500 * MB, 1e12, Infinity, NaN, 0.5];
    const against: number[] = [Infinity, 0, -0, -1, 0.5, 1, 20 * MB, 200 * MB, NaN, -Infinity];
    for (const size of sizes) for (const limit of against) add(`may: ${String(size)} under ${String(limit)}`, 'may', {}, [size, limit], () => may(size, limit));
    for (const raw of [null, 'unlimited', 'none', '20971520', 'junk']) {
      for (const size of [1, 20 * MB, 200 * MB, 300 * MB]) add(`may: ${String(size)} under the stored ${J(raw)}`, 'mayStored', { raw }, [size], () => may(size));
    }
    add('may: under the stored value, no device', 'mayStored', { device: false, raw: '1' }, [300 * MB], () => may(300 * MB));

    // ── uploading by itself on mobile data ────────────────────────────────
    const switches: Array<string | null> = [null, 'true', 'false', 'TRUE', 'True', ' true', 'true ', '1', '', 'yes', 'null'];
    for (const raw of switches) add(`upload allowed: ${J(raw)}`, 'uploadAllowed', { raw }, [], () => allowed());
    add('upload allowed: the store throws', 'uploadAllowed', { throws: true, raw: 'true' }, [], () => allowed());
    for (const a of [true, false]) add(`upload switch: ${a}`, 'uploadRaw', {}, [a], () => setAllowed(a));
    for (const cellular of [true, false]) {
      for (const raw of [null, 'true', 'false', 'yes']) add(`defer: cellular ${J(cellular)}, switch ${J(raw)}`, 'defer', { cellular, raw }, [], () => defer());
    }
    add('defer: cellular, the store throws', 'defer', { cellular: true, throws: true, raw: 'true' }, [], () => defer());
    return { description: 'What this device fetches and uploads by itself (4933b, card 0 0.134.8): auto-fetch-limit.ts and auto-upload-policy.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`auto-policy: no step where ${what}`); };
  any('a stored text read back as never ask', steps.some((s) => s.fn === 'load' && s.ret === JSON.stringify({ num: 'Infinity' })));
  any('a size came unasked', steps.some((s) => s.fn === 'may' && s.ret === 'true'));
  any('a size had to ask', steps.some((s) => s.fn === 'may' && s.ret === 'false'));
  any('an automatic upload waited', steps.some((s) => s.fn === 'defer' && s.ret === 'true'));
  if (steps.length < 200) problems.push(`auto-policy: only ${steps.length} steps`);
  return problems;
}
