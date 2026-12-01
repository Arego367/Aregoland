/**
 * What a place says whose bytes are missing here, and which own device it
 * fetches them from (4933e; `src/app/lib/media-retrieval.ts`, 1830, P14/P16):
 * the missing-media state in the browser and in the app — devices that report
 * the bytes or none, the same one twice, one the roster does not know, this
 * device itself; the byte transport running or not, reaching the first, a
 * later or none of the holders, or a device that reports nothing; any own
 * device reachable or not — over rosters with names to trim (JavaScript's
 * white space, the byte order mark, a line separator, look-alikes that are no
 * space), empty or missing names, a device listed twice, an entry without id,
 * and an identity with this device's id, one without, and none.
 *
 * The functions are cut from the file and run as they are; the platform, the
 * identity, the roster, the holder pot and the byte transport stand in with
 * each step's data (`world`), and what the transport was asked is recorded
 * (`calls`) — it is asked lazily, so the order is part of the rule. Replayed
 * by the core in `core/tests/vectors_media_retrieval.rs`; written from HEAD's
 * web file and through the adapter over the core, the same. Fetching and
 * storing the bytes stay on the web.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
/** Keys sorted, deep — the state's own key order is no part of the rule. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const FILE = 'src/app/lib/media-retrieval.ts';

type Device = { deviceId?: string; name?: string };
type World = {
  app: boolean;
  holders: string[];
  roster: Device[];
  /** `null`: no identity; `""`: an identity without device id. */
  me: string | null;
  running: boolean;
  reachable: string[];
  ownReachable: boolean;
};

export async function build() {
  const env = installEnv('media-retrieval-4933e');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = { app: false, holders: [], roster: [], me: null, running: false, reachable: [], ownReachable: false };
    const transport = {
      isRunning: () => { calls.push(['running']); return world.running; },
      reachableHolders: (ids: string[]) => { calls.push(['reachable', [...ids]]); return [...world.reachable]; },
      hasReachableOwnDevice: () => { calls.push(['ownReachable']); return world.ownReachable; },
    };
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Object, Array,
      isTauri: () => world.app,
      loadIdentity: () => (world.me === null ? null : world.me === '' ? {} : { deviceId: world.me }),
      getAccountRoster: () => world.roster.map((d) => ({ ...d })),
      mediaHoldersOf: () => [...world.holders],
      getNestByteTransport: () => transport,
    };
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`media-retrieval vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => unknown;
    };
    // HEAD's helpers, or the adapter's (each perhaps gone on the other side).
    for (const name of ['deviceOf', 'hasOtherAccountDevices', 'ask', 'rosterFacts']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const state = fn('missingMediaState');

    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, w: World) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        ret = J(sorted(state('m-1')));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: 'state', world: J(w), ret, calls: J(calls) });
    };

    const rosters: Array<[string, Device[]]> = [
      ['empty roster', []],
      ['only this device', [{ deviceId: 'me', name: 'Dieses' }]],
      ['this device and a', [{ deviceId: 'me', name: 'Dieses' }, { deviceId: 'a', name: 'Laptop' }]],
      ['names to trim', [
        { deviceId: 'me' },
        { deviceId: 'a', name: '  Laptop \n' },
        { deviceId: 'b', name: ' ﻿ Tablet　 ' },
        { deviceId: 'x', name: '​Zero᠎' },
      ]],
      ['empty and blank names', [{ deviceId: 'a', name: '' }, { deviceId: 'b', name: ' \t  ' }, { deviceId: 'me', name: '' }]],
      ['a listed twice, an entry without id', [
        { name: 'Ohne Id' },
        { deviceId: 'a', name: 'Erstes' },
        { deviceId: 'a', name: 'Zweites' },
        { deviceId: 'b' },
      ]],
      ['only an entry without id', [{ name: 'Ohne Id' }]],
    ];
    const holderSets: string[][] = [[], ['a'], ['a', 'b'], ['b', 'a'], ['x'], ['a', 'a'], ['me']];
    const reachables: string[][] = [[], ['a'], ['b', 'a'], ['z']];
    const mes: Array<string | null> = ['me', null, ''];

    for (const [rname, roster] of rosters) {
      for (const me of mes) {
        for (const holders of holderSets) {
          const base = `${rname}, me ${J(me)}, holders ${J(holders)}`;
          add(`browser: ${base}`, { app: false, holders, roster, me, running: true, reachable: ['a'], ownReachable: true });
          for (const running of [true, false]) {
            for (const reachable of holders.length ? reachables : [[]]) {
              for (const ownReachable of holders.length ? [false] : [true, false]) {
                add(`app: ${base}, running ${running}, reaches ${J(reachable)}, own reachable ${ownReachable}`, { app: true, holders, roster, me, running, reachable, ownReachable });
              }
            }
          }
        }
      }
    }
    return { description: 'What a place says whose bytes are missing, and whom it fetches them from (4933e, card 0 0.134.8): media-retrieval.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`media-retrieval: no step where ${what}`); };
  for (const kind of ['reachable', 'unreachable', 'app-only', 'ask', 'others-offline', 'none']) {
    any(`the state was ${kind}`, steps.some((s) => (s.ret ?? '').includes(`"kind":"${kind}"`)));
  }
  any('a trimmed name was shown', steps.some((s) => (s.ret ?? '').includes('"name":"Tablet"')));
  any('the transport was asked whom it reaches', steps.some((s) => s.calls.includes('"reachable"')));
  if (steps.length < 500) problems.push(`media-retrieval: only ${steps.length} steps`);
  return problems;
}
