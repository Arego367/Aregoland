/**
 * What the shared transfer gate decides (4933g; `src/app/lib/transfer-gate.ts`,
 * 894): a kind's class from the stored overrides (broken text, lists, plain
 * values, unknown kinds and classes, doubled keys) and its default, all kinds
 * at once, the stored text after choosing a class (back to the default, none
 * left, order kept), the speed cap read from its stored text (decimals,
 * exponents, hex, blanks, text, zero and below, past the number range) and
 * the text written when one is set — and the gate itself under a fake clock:
 * classes stepping back while a more important one has something to do,
 * waking when the last transfer of a rank is done, naps of at most 250 ms,
 * going anyway after 10 seconds, the class booked once on entry, finished
 * passes, piece sizes below zero, the cap handed to the buckets.
 *
 * The functions are cut from the file and run as they are; local storage,
 * the settings event, the token buckets, the clock and sleep stand in with
 * each step's data (`world`), and what was done to them is recorded
 * (`calls`). Replayed by the core in `core/tests/vectors_transfer_gate.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same. The waiting itself, the buckets and the storage stay on the web.
 */
import ts from 'typescript';
import { cut, drive, settle } from '../kit/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
/** Keys sorted, deep — a record's own key order is no part of the answer. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const FILE = 'src/app/lib/transfer-gate.ts';
const KINDS = ['menschen', 'community', 'kreis', 'cloud', 'sicherung', 'nest'];
const DEFAULTS: Record<string, string> = { menschen: 'sofort', community: 'sofort', kreis: 'normal', cloud: 'hintergrund', sicherung: 'hintergrund', nest: 'hintergrund' };

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(name: string, scope: Record<string, unknown>): unknown {
  const c = cut(FILE, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: FILE }).value : undefined;
}

/** One gate scenario: what happens, in order. */
type Op =
  | ['enter', string, string, 'send' | 'receive']
  | ['bytes', string, number]
  | ['done', string]
  | ['advance', number]
  | ['count']
  | ['refresh']
  | ['choose', string, string]
  | ['rate', number | null];

export async function build() {
  const env = installEnv('transfer-gate-4933g');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: Record<string, any> = {};

    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // The storage and transfer rest the adapters ask (5988e); HEAD's file reads none of it.
      ...(await import('../../../src/app/lib/storage-transfer-rules')),
      Number, String, Math, JSON, Object, Array, Promise, Error,
      PRIORITY_KEY: 'prio', RATE_KEY: 'rate',
      readLocal: (k: string) => { calls.push(['read', k]); return world.stored?.[k] ?? null; },
      writeLocal: (k: string, v: string) => { calls.push(['write', k, v]); },
      dropLocal: (k: string) => { calls.push(['drop', k]); },
      appGate: () => ({ refreshSettings: () => { calls.push(['refresh']); } }),
      window: { dispatchEvent: (e: { type: string }) => { calls.push(['event', e.type]); return true; } },
      Event: class { constructor(readonly type: string) {} },
    };
    for (const name of ['TRANSFER_KINDS', 'TRANSFER_PRIORITIES', 'RANK', 'DEFAULT_PRIORITY', 'STARVATION_MS', 'TRANSFER_SETTINGS_EVENT']) {
      const v = constant(name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`transfer-gate vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's helpers, or the adapter's (each perhaps gone on the other side).
    for (const name of ['ask', 'isKind', 'isPriority', 'readOverrides', 'announceSettingsChange']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const getPriority = fn('getTransferPriority');
    const getPriorities = fn('getTransferPriorities');
    const setPriority = fn('setTransferPriority');
    const getRate = fn('getTransferRateLimit');
    const setRate = fn('setTransferRateLimit');
    const createGate = fn('createTransferGate');

    const steps: Array<Record<string, unknown>> = [];
    const run = async (name: string, f: string, args: unknown[], w: Record<string, any>, call: () => unknown) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        const r = await call();
        ret = J(r === undefined ? null : sorted(r));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: f, args: J(args), world: J(w), ret, calls: J(calls) });
    };

    // ── the classes ──
    const raws: Array<string | null> = [
      null, '', '{}', 'not json', '[]', '["sofort"]', '"sofort"', 'null', '0', 'true',
      '{"menschen":"hintergrund"}',
      '{"cloud":"sofort","kreis":"hintergrund"}',
      '{"kreis":"hintergrund","cloud":"sofort"}',
      '{"nest":"bogus"}', '{"x":"sofort"}', '{"menschen":5}', '{"kreis":null}', '{"kreis":["sofort"]}',
      '{"cloud":"sofort","cloud":"normal"}',
      '{"sicherung":"normal","menschen":"normal","community":"hintergrund","kreis":"sofort","cloud":"normal","nest":"sofort"}',
      '{"__proto__":"sofort","kreis":"sofort"}',
      ' {"kreis" : "normal"} ',
      '{"Kreis":"sofort"}', '{"kreis":"Sofort"}', '{"kreis":"sofort ","nest":"normal"}',
      '{"1":"sofort","kreis":"hintergrund"}',
      '{"menschen":"sofort","community":"sofort"}',
      '{"kreis":"sofort"',
    ];
    const kinds = [...KINDS, 'x'];
    for (const raw of raws) {
      const w = { stored: { prio: raw } };
      for (const kind of kinds) {
        await run(`priority: ${kind} over ${raw}`, 'priority', [kind], w, () => getPriority(kind));
      }
      await run(`priorities over ${raw}`, 'priorities', [], w, () => getPriorities());
      for (const kind of kinds) {
        for (const p of ['sofort', 'normal', 'hintergrund', null]) {
          await run(`choose: ${kind} ${p} over ${raw}`, 'setPriority', [kind, p], w, () => setPriority(kind, p));
        }
      }
    }

    // ── the cap ──
    for (const raw of [null, '', '0', '1', '1000', '1000.9', '-5', 'abc', 'Infinity', '-Infinity', '1e3', ' 42 ', '\n7\t', '0x10', '0b11', '0o7', '1e400', '0.5', '0.99', 'NaN', '12abc', '9007199254740993', '1_000', '+8', '.5e1', '5.']) {
      await run(`rate over ${J(raw)}`, 'rate', [], { stored: { rate: raw } }, () => getRate());
    }
    for (const n of [null, 0, -0, -1, 0.5, 0.999, 1, 1000, 1000.7, 1e21, 1.5e21, 2 ** 53 + 2, NaN, Infinity, -Infinity, 1e-7, 123456789.123]) {
      await run(`set rate ${String(n)}`, 'setRate', [n], {}, () => setRate(n));
    }

    // ── the gate ──
    const scenario = async (name: string, rate: number | null, ops: Op[]) => {
      const w = { rate, ops };
      world = { rate, prio: { ...DEFAULTS } };
      calls = [];
      let t = 1_000_000;
      let sleepId = 0;
      let sleeps: Array<{ id: number; at: number; resolve: () => void }> = [];
      const gate = createGate({
        now: () => t,
        sleep: (ms: number) => {
          calls.push(['sleep', ms]);
          return new Promise<void>((resolve) => sleeps.push({ id: sleepId++, at: t + ms, resolve }));
        },
        priorityOf: (kind: string) => world.prio[kind],
        rateLimit: () => world.rate,
      });
      const passes = new Map<string, any>();
      const out: unknown[] = [];
      let resolved: string[] = [];
      let piece = 0;
      const flush = async () => { await settle(5); };
      await flush();
      out.push(['start', calls]);
      for (const op of ops) {
        calls = [];
        resolved = [];
        switch (op[0]) {
          case 'enter': passes.set(op[1], gate.enter(op[2], op[3])); break;
          case 'bytes': {
            const label = `${op[1]}#${piece++}`;
            passes.get(op[1]).bytes(op[2]).then(() => resolved.push(label));
            break;
          }
          case 'done': passes.get(op[1]).done(); break;
          case 'advance': {
            const target = t + op[1];
            for (;;) {
              let next: (typeof sleeps)[number] | null = null;
              for (const s of sleeps) if (s.at <= target && (!next || s.at < next.at)) next = s;
              if (!next) break;
              sleeps = sleeps.filter((s) => s !== next);
              t = next.at;
              next.resolve();
              await flush();
            }
            t = target;
            break;
          }
          case 'count': out.push(['count', ['sofort', 'normal', 'hintergrund'].map((p) => gate.activeCount(p))]); break;
          case 'refresh': gate.refreshSettings(); break;
          case 'choose': world.prio[op[1]] = op[2]; break;
          case 'rate': world.rate = op[1]; break;
        }
        await flush();
        out.push([op[0], t, resolved, calls]);
      }
      steps.push({ name: `gate: ${name}`, fn: 'gate', args: J(ops), world: J(w), ret: J(out), calls: J([]) });
    };
    // the buckets are a stand-in: they record and let everything through.
    scope.createTokenBucket = (rate: number) => {
      const dir = (scope as any).__dirs.shift();
      calls.push(['bucket', dir, rate]);
      return {
        take: (n: number) => { calls.push(['take', dir, n]); return Promise.resolve(); },
        setRate: (r: number) => { calls.push(['setRate', dir, r]); },
      };
    };
    const gateScenario = async (name: string, rate: number | null, ops: Op[]) => {
      (scope as any).__dirs = ['send', 'receive'];
      await scenario(name, rate, ops);
    };

    for (const kind of [...KINDS]) {
      for (const dir of ['send', 'receive'] as const) {
        await gateScenario(`${kind} ${dir} alone`, null, [['enter', 'a', kind, dir], ['count'], ['bytes', 'a', 100], ['bytes', 'a', 0], ['done', 'a'], ['count']]);
      }
    }
    for (const [hi, lo] of [['menschen', 'cloud'], ['menschen', 'kreis'], ['kreis', 'nest'], ['community', 'sicherung']]) {
      await gateScenario(`${lo} steps back for ${hi}, woken when it is done`, null, [
        ['enter', 'a', hi, 'send'], ['enter', 'b', lo, 'send'], ['bytes', 'a', 10], ['bytes', 'b', 50], ['advance', 100], ['advance', 200],
        ['done', 'a'], ['advance', 300], ['bytes', 'b', 60], ['done', 'b'], ['count'],
      ]);
      await gateScenario(`${lo} starves through ${hi}`, null, [
        ['enter', 'a', hi, 'receive'], ['enter', 'b', lo, 'receive'], ['bytes', 'b', 10], ['advance', 9999], ['advance', 1], ['bytes', 'b', 20], ['advance', 5000], ['done', 'a'], ['done', 'b'], ['count'],
      ]);
    }
    await gateScenario('starving in uneven steps', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'b', 'cloud', 'receive'], ['bytes', 'b', 1],
      ['advance', 333], ['advance', 1234], ['advance', 4321], ['advance', 4000], ['advance', 111], ['advance', 1], ['count'],
    ]);
    await gateScenario('three ranks', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'b', 'kreis', 'send'], ['enter', 'c', 'nest', 'receive'],
      ['bytes', 'c', 7], ['bytes', 'b', 8], ['advance', 250], ['done', 'a'], ['advance', 250], ['done', 'b'], ['advance', 250], ['bytes', 'c', 9], ['done', 'c'], ['count'],
    ]);
    await gateScenario('a lower rank emptying wakes in vain', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'b', 'kreis', 'send'], ['enter', 'c', 'cloud', 'send'],
      ['bytes', 'b', 5], ['advance', 100], ['done', 'c'], ['advance', 100], ['advance', 400], ['done', 'a'], ['count'],
    ]);
    await gateScenario('two of the top rank, one done wakes nobody', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'a2', 'community', 'receive'], ['enter', 'b', 'sicherung', 'send'],
      ['bytes', 'a', 1], ['bytes', 'a2', 2], ['bytes', 'b', 3], ['done', 'a'], ['advance', 250], ['done', 'a2'], ['count'],
    ]);
    await gateScenario('the class is booked once on entry', null, [
      ['enter', 'a', 'kreis', 'send'], ['choose', 'kreis', 'hintergrund'], ['enter', 'b', 'kreis', 'send'], ['count'],
      ['enter', 's', 'menschen', 'send'], ['bytes', 'a', 1], ['bytes', 'b', 2], ['advance', 250], ['done', 's'], ['done', 'a'], ['count'], ['choose', 'menschen', 'hintergrund'],
      ['enter', 'm', 'menschen', 'receive'], ['count'], ['bytes', 'b', 3], ['bytes', 'm', 4], ['done', 'b'], ['done', 'm'], ['count'],
    ]);
    await gateScenario('a finished pass lets nothing through and frees once', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'b', 'cloud', 'send'], ['done', 'a'], ['done', 'a'], ['bytes', 'a', 10], ['count'], ['bytes', 'b', 4], ['done', 'b'], ['done', 'b'], ['count'],
    ]);
    await gateScenario('piece sizes', null, [
      ['enter', 'a', 'menschen', 'send'], ['bytes', 'a', -5], ['bytes', 'a', 0], ['bytes', 'a', 1.5], ['bytes', 'a', 4 * 1024 ** 3], ['bytes', 'a', -0.5], ['done', 'a'],
    ]);
    await gateScenario('two pieces of one pass waiting at once', null, [
      ['enter', 'a', 'community', 'send'], ['enter', 'b', 'nest', 'receive'], ['bytes', 'b', 1], ['advance', 120], ['bytes', 'b', 2], ['advance', 500], ['done', 'a'], ['advance', 10000], ['count'],
    ]);
    await gateScenario('a waiter after the starving one starts its own ten seconds', null, [
      ['enter', 'a', 'menschen', 'send'], ['enter', 'b', 'cloud', 'send'], ['bytes', 'b', 1], ['advance', 6000], ['enter', 'c', 'nest', 'send'], ['bytes', 'c', 2], ['advance', 4000], ['advance', 6000], ['done', 'a'],
    ]);
    for (const rate of [null, 0, 1000, 1.5, -3]) {
      await gateScenario(`the cap ${rate} and its changes`, rate, [
        ['refresh'], ['rate', 50_000], ['refresh'], ['rate', null], ['refresh'], ['rate', 0], ['refresh'], ['rate', 2 ** 40], ['refresh'],
      ]);
    }

    return { description: 'What the shared transfer gate decides (4933g, card 0 0.134.8): transfer-gate.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`transfer-gate: no step where ${what}`); };
  any('a chosen class was read', steps.some((s) => s.fn === 'priority' && s.ret === '"hintergrund"'));
  any('the overrides were dropped', steps.some((s) => s.fn === 'setPriority' && s.calls.includes('"drop"')));
  any('the overrides were written', steps.some((s) => s.fn === 'setPriority' && s.calls.includes('"write"')));
  any('a cap was read', steps.some((s) => s.fn === 'rate' && s.ret === '1000'));
  any('a cap was written', steps.some((s) => s.fn === 'setRate' && s.calls.includes('"write"')));
  any('a piece napped', steps.some((s) => s.fn === 'gate' && (s.ret ?? '').includes('"sleep",250')));
  if (steps.length < 500) problems.push(`transfer-gate: only ${steps.length} steps`);
  return problems;
}
