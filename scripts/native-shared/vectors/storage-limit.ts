/**
 * How full this device may get and what follows from it (4933h;
 * `src/app/lib/storage-limit.ts`, 851/940/1445r/870r/2941h): the device's
 * own limit read back from its stored text (nothing, `unlimited`, whole and
 * odd numbers, texts that are no number, the old key per profile while the
 * new one is missing, no device, an unreadable store) and written (no limit,
 * whole, broken and huge numbers, a refused write, no window); the pressure
 * against the limit; when a redundant local copy is left out; when the
 * device itself is tight (a full or blocked key store, the quota); whether
 * a file can lie here at all; what the key store is spent on; how often the
 * estimate, the warning and the notice may come; and a size for people.
 *
 * The functions are cut from the file and run as they are; the store, the
 * estimate, the clock, the last times, the toasts and the change event
 * stand in with each step's data (`world`), and what was written, fired and
 * shown is recorded (`calls`), the last times after the step (`state`).
 * Numbers come out as `String(n)` (`{"num": …}`), so `NaN` and `Infinity`
 * survive the JSON. Replayed by the core in
 * `core/tests/vectors_storage_limit.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import ts from 'typescript';
import { cut, drive } from '../kit/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/storage-limit.ts';
const MB = 1024 * 1024;
const GB = 1024 * MB;
const LIMIT_KEY = 'aregoland.storage.limit.v1';

/** Numbers as `{num: String(n)}`, keys sorted, deep. */
const out = (v: unknown): unknown =>
  typeof v === 'number'
    ? { num: String(v) }
    : Array.isArray(v)
      ? v.map(out)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, out((v as Record<string, unknown>)[k])]))
        : v;

type World = {
  device?: boolean;
  stored?: Record<string, string>;
  throws?: boolean;
  writeFails?: boolean;
  noWindow?: boolean;
  failure?: string | null;
  usage?: number | null;
  quota?: number | null;
  entries?: Array<{ key: string; chars: number }>;
  now?: number;
  lastEstimateAt?: number;
  lastWarnAt?: number;
  lastTightNoticeAt?: number;
  tightNoticeCount?: number;
  toastThrows?: boolean;
};

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(name: string, scope: Record<string, unknown>): unknown {
  const c = cut(FILE, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: FILE }).value : undefined;
}

export async function build() {
  const env = installEnv('storage-limit-4933h');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = {};
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // The storage and transfer rest the adapters ask (5988e); HEAD's file reads none of it.
      ...(await import('../../../src/app/lib/storage-transfer-rules')),
      Number, String, Math, JSON, Error, Map, Object, Array,
      LIMIT_KEY,
      loadIdentity: () => (world.device === false ? null : { deviceId: 'dev1' }),
      legacyLimitKeyOf: (id: string) => `aregoland.storage.limit.v1.${id}`,
      readLocal: (key: string) => {
        if (world.throws) throw new Error('store unreadable');
        return world.stored?.[key] ?? null;
      },
      writeLocal: (key: string, value: unknown) => { calls.push(['write', key, value]); return !world.writeFails; },
      window: {
        dispatchEvent: (e: { type: string }) => {
          if (world.noWindow) throw new Error('no window');
          calls.push(['event', e.type]);
          return true;
        },
      },
      CustomEvent: class { type: string; constructor(t: string) { this.type = t; } },
      Event: class { type: string; constructor(t: string) { this.type = t; } },
      localWriteFailure: () => world.failure ?? null,
      measureLocalStore: () => {
        const entries = world.entries ?? [];
        return { chars: entries.reduce((n, e) => n + e.chars, 0), entries };
      },
      getStoragePersistState: () => ({ usageBytes: world.usage ?? null, quotaBytes: world.quota ?? null }),
      refreshStorageEstimate: () => { calls.push(['refresh']); return Promise.resolve(); },
      Date: { now: () => world.now ?? 0 },
      showAppToast: (t: { type: string; text: string; durationMs: number; onClick: () => void }) => {
        if (world.toastThrows) throw new Error('toast not ready');
        calls.push(['toast', t.type, t.text, t.durationMs]);
        t.onClick();
      },
      i18n: { t: (k: string) => `t:${k}` },
      lastEstimateAt: 0, lastWarnAt: 0, lastTightNoticeAt: 0, tightNoticeCount: 0,
    };
    // HEAD's constants (perhaps gone in the adapter).
    for (const name of [
      'KEY_PREFIX', 'UNLIMITED', 'STORAGE_LIMIT_CHANGED_EVENT', 'STORAGE_NEAR_RATIO', 'DEVICE_QUOTA_NEAR_RATIO',
      'LARGE_MEDIA_BYTES', 'STORAGE_USAGE_GROUPS', 'STORAGE_USAGE_OTHER_LABEL', 'ESTIMATE_THROTTLE_MS',
      'WARN_COOLDOWN_MS', 'MAX_TIGHT_NOTICES_PER_SESSION',
    ]) {
      const v = constant(name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`storage-limit vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's helpers, or the adapter's.
    for (const name of ['ask', 'num', 'legacyLimitKey', 'isKeyStoreFull']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const load = fn('loadStorageLimit');
    scope.loadStorageLimit = load;
    const save = fn('saveStorageLimit');
    const pressureFrom = fn('pressureFrom');
    scope.pressureFrom = pressureFrom;
    const skipFor = fn('shouldSkipCopyFor');
    scope.shouldSkipCopyFor = skipFor;
    const tight = fn('isDeviceStorageTight');
    const measure = fn('measureKeyStore');
    const compute = fn('computeStoragePressure');
    const fit = fn('storageFitBlocker');
    const refresh = fn('maybeRefreshStorageEstimate');
    scope.maybeRefreshStorageEstimate = refresh;
    const skipRedundant = fn('shouldSkipRedundantLocalCopy');
    const warn = fn('warnStorageLimitReached');
    const notice = fn('noticeCleanupNotAllowed');
    const format = fn('formatBytes');

    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, f: string, w: World, args: unknown[], run: () => unknown) => {
      world = w;
      calls = [];
      scope.lastEstimateAt = w.lastEstimateAt ?? 0;
      scope.lastWarnAt = w.lastWarnAt ?? 0;
      scope.lastTightNoticeAt = w.lastTightNoticeAt ?? 0;
      scope.tightNoticeCount = w.tightNoticeCount ?? 0;
      let ret: string | null;
      try {
        const r = run();
        ret = J(r === undefined ? null : out(r));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      const state = { lastEstimateAt: scope.lastEstimateAt, lastWarnAt: scope.lastWarnAt, lastTightNoticeAt: scope.lastTightNoticeAt, tightNoticeCount: scope.tightNoticeCount };
      steps.push({ name, fn: f, world: J(out(w)), args: J(out(args)), ret, calls: J(calls), state: J(out(state)) });
    };

    // ── the limit read back ─────────────────────────────────────────────
    const raws: Array<string | null> = [
      null, 'unlimited', 'Unlimited', ' unlimited', 'unlimited ', 'UNLIMITED', '0', '-0', '-3', '1', '1.5', '0.5', '0.25',
      '2147483648', '2147483648.7', ' 42 ', '\t7\n', '0x10', '0X1f', '0o17', '0b101', '0b2', '1e3', '1E-3', '1e400', '-1e400',
      'Infinity', '+Infinity', '-Infinity', 'NaN', '', '   ', 'abc', '12abc', 'null', 'none', '__proto__', '9007199254740993',
      '1e21', '123456789012345678901234567890', '.5', '5.', '+7', '1_000', '١٢',
    ];
    for (const raw of raws) {
      const stored = raw === null ? {} : { [LIMIT_KEY]: raw };
      add(`load: ${J(raw)}`, 'load', { stored }, [], () => load());
    }
    const legacy = `${LIMIT_KEY}.dev1`;
    const legacies: Array<[string, Record<string, string>]> = [
      ['only the old key', { [legacy]: String(4 * GB) }],
      ['the old key unlimited', { [legacy]: 'unlimited' }],
      ['the old key broken', { [legacy]: 'junk' }],
      ['both keys', { [LIMIT_KEY]: String(5 * GB), [legacy]: String(4 * GB) }],
      ['the new key unlimited over the old', { [LIMIT_KEY]: 'unlimited', [legacy]: String(4 * GB) }],
      ['the new key broken over the old', { [LIMIT_KEY]: '-1', [legacy]: String(4 * GB) }],
      ['the new key empty over the old', { [LIMIT_KEY]: '', [legacy]: String(4 * GB) }],
      ['another profile\'s old key', { [`${LIMIT_KEY}.dev2`]: String(4 * GB) }],
    ];
    for (const [what, stored] of legacies) {
      add(`load: ${what}`, 'load', { stored }, [], () => load());
      add(`load: ${what}, no device`, 'load', { stored, device: false }, [], () => load());
    }
    add('load: the store throws', 'load', { throws: true, stored: { [LIMIT_KEY]: '42' } }, [], () => load());

    // ── the limit written ───────────────────────────────────────────────
    const limits: Array<number | null> = [
      null, 0, -0, -1, -0.5, 0.5, 1, 1.9, 42, 2 * GB, 2 * GB + 0.7, NaN, Infinity, -Infinity, 1e21, 1e300, 5e-7, 2 ** 53 + 2,
      Number.MAX_VALUE, 123456.999,
    ];
    for (const limit of limits) add(`save: ${String(limit)}`, 'save', {}, [limit], () => save(limit));
    add('save: the write refused', 'save', { writeFails: true }, [2 * GB], () => save(2 * GB));
    add('save: no limit, the write refused', 'save', { writeFails: true }, [null], () => save(null));
    add('save: no window', 'save', { noWindow: true }, [2 * GB], () => save(2 * GB));
    add('save: no window, the write refused', 'save', { noWindow: true, writeFails: true }, [7], () => save(7));

    // ── the pressure ────────────────────────────────────────────────────
    const usages: Array<number | null> = [null, 0, -5, 500, 899.99, 900, 950, 999, 1000, 1001, 5000, NaN, Infinity];
    const against: Array<number | null> = [null, 0, -0, -1, 0.5, 1000, NaN, Infinity];
    for (const usage of usages) for (const limit of against) {
      add(`pressure: ${String(usage)} of ${String(limit)}`, 'pressure', {}, [usage, limit, null], () => pressureFrom(usage, limit, null));
    }
    for (const quota of [8 * GB, 0, NaN]) {
      add(`pressure: with quota ${String(quota)}`, 'pressure', {}, [950, 1000, quota], () => pressureFrom(950, 1000, quota));
      add(`pressure: no limit, quota ${String(quota)}`, 'pressure', {}, [950, null, quota], () => pressureFrom(950, null, quota));
    }
    add('pressure: 1/3', 'pressure', {}, [1, 3, null], () => pressureFrom(1, 3, null));
    add('pressure: 0.1 + 0.2 of 0.3', 'pressure', {}, [0.1 + 0.2, 0.3, null], () => pressureFrom(0.1 + 0.2, 0.3, null));

    // ── not copying twice ───────────────────────────────────────────────
    const incomings = [0, -1, MB - 1, MB, MB + 1, 10 * MB, 200 * MB, NaN, Infinity];
    const used: Array<number | null> = [null, 0, 100 * MB, 1700 * MB, 1742 * MB, 1843.2 * MB, 1900 * MB, 3 * GB, NaN];
    const limitsFor: Array<number | null> = [null, 0, -1, 2 * GB, NaN, Infinity];
    for (const incoming of incomings) for (const usage of used) for (const limit of limitsFor) {
      add(`skip: ${String(incoming)} at ${String(usage)} under ${String(limit)}`, 'skipCopy', {}, [incoming, usage, limit], () => skipFor(incoming, usage, limit));
    }

    // ── the device itself tight ─────────────────────────────────────────
    for (const failure of [null, 'full', 'blocked', 'other']) {
      for (const usage of [null, 0, 8.9 * GB, 9 * GB, 10 * GB, 11 * GB, NaN]) {
        for (const quota of [null, 0, -1, 10 * GB, NaN, Infinity]) {
          add(`tight: ${String(usage)} of ${String(quota)}, store ${J(failure)}`, 'tight', { failure }, [usage, quota], () => tight(usage, quota));
        }
      }
    }

    // ── what the key store is spent on ──────────────────────────────────
    const stores: Array<[string, Array<{ key: string; chars: number }>]> = [
      ['empty', []],
      ['one moment', [{ key: 'aregoland_moments_v1', chars: 500 }]],
      ['space chat before chat', [{ key: 'aregoland_space_chat_x', chars: 10 }, { key: 'aregoland_chat_y', chars: 20 }]],
      ['unknown keys', [{ key: 'foo', chars: 3 }, { key: 'aregoland_unknown', chars: 4 }, { key: '', chars: 0 }]],
      ['equal sums keep first-met order', [
        { key: 'aregoland_diary_1', chars: 50 }, { key: 'aregoland_calendar_1', chars: 50 }, { key: 'zzz', chars: 50 },
        { key: 'aregoland_theme', chars: 50 }, { key: 'aregoland_weather', chars: 50 },
      ]],
      ['every group', [
        'aregoland_moments', 'aregoland_chat', 'aregoland_space_chat', 'aregoland_diary', 'aregoland_passwords',
        'aregoland_vault_cards', 'aregoland_vault_filter', 'aregoland_vault_passkeys', 'aregoland_calendar',
        'aregoland_contacts', 'aregoland_weather', 'aregoland_air_cache_x', 'aregoland_marine_cache_x',
        'aregoland_climate_cache_x', 'aregoland_pinboard', 'aregoland_poll', 'aregoland_shopping', 'aregoland_budget',
        'aregoland_group_x', 'aregoland_attachment_x', 'aregoland_pending_guardian_deliveries', 'aregoland_child',
        'aregoland_audit_x', 'aregoland_theme', 'aregoland_background', 'aregoland_vault', 'aregoland_air_cache',
        'aregoland_group', 'Aregoland_chat', ' aregoland_chat',
      ].map((key, i) => ({ key, chars: (i * 37) % 11 + i })) ],
      ['sums', [
        { key: 'aregoland_chat_a', chars: 1 }, { key: 'aregoland_moments', chars: 2 }, { key: 'aregoland_chat_b', chars: 3 },
        { key: 'aregoland_child_x', chars: 7 }, { key: 'aregoland_audit_y', chars: 1 }, { key: 'x', chars: 100 },
      ]],
      ['zeros', [{ key: 'aregoland_poll', chars: 0 }, { key: 'x', chars: 0 }]],
    ];
    for (const [what, entries] of stores) {
      for (const failure of [null, 'full']) {
        add(`measure: ${what}, store ${J(failure)}`, 'measure', { entries, failure }, [], () => measure());
      }
    }

    // ── the pressure now ────────────────────────────────────────────────
    for (const stored of [{}, { [LIMIT_KEY]: String(2 * GB) }, { [LIMIT_KEY]: 'unlimited' }]) {
      for (const usage of [null, GB, 1.9 * GB, 2 * GB]) {
        add(`compute: ${String(usage)} under ${J(stored)}`, 'compute', { stored, usage, quota: 8 * GB }, [], () => compute());
      }
    }

    // ── can a file lie here at all ──────────────────────────────────────
    const sizes = [0, -1, NaN, Infinity, -Infinity, 1, GB, 2 * GB, 2 * GB + 1, 9 * GB, 11 * GB];
    for (const stored of [{}, { [LIMIT_KEY]: String(2 * GB) }, { [LIMIT_KEY]: 'unlimited' }]) {
      for (const quota of [null, 0, 10 * GB, NaN]) {
        for (const size of sizes) {
          add(`fit: ${String(size)} under ${J(stored)}, quota ${String(quota)}`, 'fit', { stored, quota }, [size], () => fit(size));
        }
      }
    }

    // ── how often ───────────────────────────────────────────────────────
    const T = 1_800_000_000_000;
    const times: Array<[number, number]> = [
      [0, 0], [19_999, 0], [20_000, 0], [20_001, 0], [5, 10], [T, 0], [T, T - 19_999], [T, T - 20_000], [T, T],
      [T, T - 599_999], [T, T - 600_000], [T, T + 1], [599_999, 0], [600_000, 0],
    ];
    for (const [now, last] of times) {
      add(`refresh: at ${now}, last ${last}`, 'refresh', { now, lastEstimateAt: last }, [], () => refresh());
      add(`warn: at ${now}, last ${last}`, 'warn', { now, lastWarnAt: last }, [], () => warn());
      for (const count of [0, 1, 2, 3, 4]) {
        add(`notice: at ${now}, last ${last}, ${count} shown`, 'notice', { now, lastTightNoticeAt: last, tightNoticeCount: count }, [], () => notice());
      }
    }
    add('warn: the toast not ready', 'warn', { now: T, toastThrows: true }, [], () => warn());
    for (const opts of [{ cloudOff: true }, { cloudOff: false }, {}]) {
      add(`notice: ${J(opts)}`, 'notice', { now: T }, [opts], () => notice(opts));
    }
    add('notice: the toast not ready', 'notice', { now: T, toastThrows: true }, [], () => notice());
    for (const [now, last] of [[T, 0], [T, T - 1]] as const) {
      for (const stored of [{}, { [LIMIT_KEY]: String(2 * GB) }]) {
        for (const usage of [null, GB, 1.9 * GB]) {
          for (const incoming of [MB - 1, 200 * MB]) {
            add(`skip now: ${incoming} at ${String(usage)} under ${J(stored)}, last ${last}`, 'skipNow',
              { now, lastEstimateAt: last, stored, usage }, [incoming], () => skipRedundant(incoming));
          }
        }
      }
    }

    // ── a size for people ───────────────────────────────────────────────
    const bytes = [
      0, -0, -5, NaN, Infinity, -Infinity, 0.4, 0.5, 0.49999999999999994, 1, 99.5, 512, 1023, 1023.5, 1024, 1025, 1536,
      1075, 1076, 102_400, 102_399, 102_348, 1_048_575, 1_048_576, 1_572_864, 1.05 * MB, 1.25 * MB, 1.35 * MB, 99.95 * MB,
      99.94 * MB, 100 * MB, 512 * MB, GB, 1.5 * GB, 1023.96 * GB, 1024 * GB, 1.5 * 1024 * GB, 2 ** 53, 1e21, 1e300,
      Number.MAX_VALUE, 5e-324,
    ];
    for (const b of bytes) add(`format: ${String(b)}`, 'format', {}, [b], () => format(b));

    return { description: 'How full this device may get and what follows from it (4933h, card 0 0.134.8): storage-limit.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`storage-limit: no step where ${what}`); };
  any('a stored limit read back', steps.some((s) => s.fn === 'load' && s.ret !== 'null'));
  any('a copy was left out', steps.some((s) => s.fn === 'skipCopy' && s.ret === 'true'));
  any('the device was tight', steps.some((s) => s.fn === 'tight' && s.ret === 'true'));
  any('a file could never lie here', steps.some((s) => s.fn === 'fit' && s.ret !== 'null'));
  any('a notice came', steps.some((s) => s.fn === 'notice' && s.calls.includes('toast')));
  if (steps.length < 900) problems.push(`storage-limit: only ${steps.length} steps`);
  return problems;
}
