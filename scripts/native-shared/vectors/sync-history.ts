/**
 * The sync engine's change history (4928c, card 4 part `sync`): written by
 * the web's own `sync-engine.ts` —
 *
 *   * the rows of `aregoland_sync_history_v1`: own changes and changes taken
 *     from a sibling (with the sender's change time, clamped against a clock
 *     ahead and never after the row's sequence, or none), deletions with
 *     their time, the sequence counting on at an unmoved clock;
 *   * the cap: past 4,000 rows the oldest 1,001 go (ties in their order),
 *     the horizon moves behind them; a stored history from before `base`
 *     takes `start`, its other members and their order stay;
 *   * the condensed times `aregoland_sync_history_condensed`: a dropped row's
 *     hour (rounded up, base 36) under its FNV hash, a collision keeps the
 *     larger, a row recorded again takes its hash away, past 20,000 hashes the
 *     oldest lift `floor`;
 *   * changedAt as the full state and the exports read it (row, condensed
 *     hour, `base`/`floor`);
 *   * the write-behind: one timer for a burst, the store written when it
 *     fires; a store emptied under the page is not written back, the history
 *     starts again; text that is no history starts fresh;
 *   * the watermarks `aregoland_sync_peer_seq`: raised by a sibling's answer,
 *     never lowered, compared as JavaScript compares, dropped by the way back.
 *
 * The clock is set per step. Each step records what the web answered (the
 * full state's `maxSeq`/`changedAt`, the exports), whether the write timer
 * waits, and the three stored texts (long ones as length and SHA-256). Since
 * 4928c the history is the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_sync_history.rs`).
 */
import { createHash } from 'node:crypto';

import { FIXED_NOW, installEnv } from './env';

const H = 60 * 60 * 1000;
const D = 24 * H;
const T0 = FIXED_NOW;
const POT = 'hist';
const STORE = 'aregoland_vh_hist';
const HISTORY = 'aregoland_sync_history_v1';
const CONDENSED = 'aregoland_sync_history_condensed';
const PEER_SEQ = 'aregoland_sync_peer_seq';
/** Two ids whose `hist\0<id>` share one FNV-1a hash (3257251758). */
const COLLIDE = ['c189db', 'c57828'];

/** A small deterministic draw. */
function draw(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x;
  };
}

/** The condensed store this device had before: 19,990 traces, a member of its own first. */
function condensedSeed(): string {
  const next = draw(4928);
  const at: Record<string, string> = {};
  while (Object.keys(at).length < 19_990) {
    const hash = next().toString(36);
    at[hash] = Math.ceil((T0 - (next() % 400) * D - (next() % D)) / H).toString(36);
  }
  return JSON.stringify({ v: 1, at, floor: 0 });
}

/** A stored history from before `base`: 3,999 rows, members in another order, one of its own. */
function historySeed(): { text: string; ids: string[] } {
  const entries: Record<string, Record<string, unknown>> = {};
  const ids: string[] = [];
  let s = T0 - 50 * D;
  for (let i = 0; i < 3997; i++) {
    if (i % 17 !== 0) s += 1000; // every 17th shares its predecessor's sequence
    const id = `s${i}`;
    const row: Record<string, unknown> = { s, o: i % 3 ? 'Handy' : 'Tablet' };
    if (i % 7 === 0) row.d = s - 5;
    if (i % 11 === 0) row.c = null;
    else if (i % 5 !== 0) row.c = s - (i % 9) * 37 * 60 * 1000;
    if (i % 13 === 0) row.k = 1;
    entries[`${POT}\u0000${id}`] = row;
    if (i % 7 !== 0) ids.push(id);
  }
  // The colliding pair among the oldest: both drop, the later hour stays.
  entries[`${POT}\u0000${COLLIDE[0]}`] = { s: T0 - 60 * D, o: 'Handy', c: T0 - 70 * D };
  entries[`${POT}\u0000${COLLIDE[1]}`] = { s: T0 - 60 * D + 1, o: 'Handy', c: T0 - 65 * D };
  ids.push(...COLLIDE);
  return { text: JSON.stringify({ start: T0 - 50 * D, seq: s + 10, entries, x: 'keep' }), ids };
}

function held(text: string | null): unknown {
  if (text === null || text.length <= 3000) return text;
  return { length: text.length, sha256: createHash('sha256').update(text).digest('hex') };
}

type Step = Record<string, unknown> & { op: string; now: number };

export async function build() {
  const env = installEnv('sync-history-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor; setTimeout: unknown; clearTimeout: unknown };
  const RealDate = Date;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  // The engine's write timer is held here and fired by the `tick` steps.
  const waiting = new Set<{ fn: () => void }>();
  const realError = console.error;
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    g.setTimeout = (fn: () => void, ms?: number, ...rest: unknown[]) => {
      const caller = new Error().stack?.split('\n')[2] ?? '';
      if (ms === 2000 && caller.includes('sync-engine')) {
        const t = { fn, unref() { return t; }, ref() { return t; } };
        waiting.add(t);
        return t;
      }
      return realSetTimeout(fn, ms, ...(rest as []));
    };
    g.clearTimeout = (t: unknown) => {
      if (waiting.has(t as { fn: () => void })) { waiting.delete(t as { fn: () => void }); return; }
      return realClearTimeout(t as ReturnType<typeof setTimeout>);
    };
    const seed = condensedSeed();
    localStorage.setItem(CONDENSED, seed);
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    engine.registerJsonArrayPot({ pot: POT as never, storageKey: STORE as never });
    const items = (): Array<{ id: string; updatedAt: string }> => JSON.parse(localStorage.getItem(STORE) ?? '[]');
    const put = (id: string) => {
      const it = { id, updatedAt: new RealDate(clock).toISOString() };
      localStorage.setItem(STORE, JSON.stringify([...items().filter((x) => x.id !== id), it]));
      return it;
    };
    const iso = (t: number) => new RealDate(t).toISOString();
    const hist = historySeed();

    const STEPS: Step[] = [
      { op: 'full', now: T0 },
      { op: 'upsert', now: T0, id: 'a' },
      { op: 'upsert', now: T0, id: 'b' },
      { op: 'upsert', now: T0, id: 'c' },
      { op: 'remove', now: T0 + 5, id: 'b', at: T0 + 4 },
      { op: 'export', now: T0 + 6, since: null },
      { op: 'export', now: T0 + 6, since: T0 + 1 },
      { op: 'full', now: T0 + 6 },
      { op: 'tick', now: T0 + 2006 },
      { op: 'state', now: T0 + 3000, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 500, origin: 'Tablet', pots: { [POT]: [{ id: 'x', updatedAt: iso(T0 - D) }, { id: 'y', updatedAt: iso(T0 - D) }, { id: 'z', updatedAt: iso(T0 - D) }, { id: 'w', updatedAt: iso(T0 - D) }] }, changedAt: { [POT]: { x: T0 - 10 * H, y: T0 + 1e9, z: 'not a number' } } } },
      { op: 'state', now: T0 + 3001, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 300, pots: {} } },
      { op: 'state', now: T0 + 3002, from: 'dev2', event: { type: 'sync_state', full: false, maxSeq: 600, pots: {} } },
      { op: 'state', now: T0 + 3003, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 900, origin: 7, pots: {}, removes: { [POT]: [{ id: 'x', at: T0 + 2500 }, { id: 'nope', at: T0 }] } } },
      { op: 'state', now: T0 + 3004, from: 'cloud', event: { type: 'sync_state', full: false, maxSeq: 5000, pots: { [POT]: [{ id: 'q', updatedAt: iso(T0) }] } } },
      { op: 'export', now: T0 + 3005, since: T0 + 2 },
      { op: 'full', now: T0 + 3005 },
      { op: 'tick', now: T0 + 5005 },
      { op: 'peers', now: T0 + 5006, text: '{"dev1":"700","dev2":null,"dev3":{"a":1}}' },
      { op: 'state', now: T0 + 5007, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 650, pots: {} } },
      { op: 'state', now: T0 + 5008, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 800, pots: {} } },
      { op: 'state', now: T0 + 5009, from: 'dev2', event: { type: 'sync_state', full: false, maxSeq: -1, pots: {} } },
      { op: 'state', now: T0 + 5010, from: 'dev3', event: { type: 'sync_state', full: false, maxSeq: 1, pots: {} } },
      { op: 'peers', now: T0 + 5011, text: '[1,2]' },
      { op: 'state', now: T0 + 5012, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 1, pots: {} } },
      { op: 'peers', now: T0 + 5013, text: 'not json' },
      { op: 'state', now: T0 + 5014, from: 'dev4', event: { type: 'sync_state', full: false, maxSeq: 2, pots: {} } },
      { op: 'restoreChoice', now: T0 + 5015 },
      { op: 'state', now: T0 + 5016, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 3, pots: {} } },
      // The store emptied under the page: the burst's write does not bring it back.
      { op: 'wipe', now: T0 + 6000 },
      { op: 'upsert', now: T0 + 6001, id: 'after-wipe' },
      { op: 'tick', now: T0 + 8001 },
      { op: 'export', now: T0 + 8002, since: null },
      { op: 'flush', now: T0 + 8003 },
      // An older history comes in from the store (no base, its own order).
      { op: 'wipe', now: T0 + 8004 },
      { op: 'flush', now: T0 + 8005 },
      { op: 'seed', now: T0 + 8006 },
      { op: 'export', now: T0 + 8007, since: T0 - 50 * D + 1_000_000 },
      { op: 'upsert', now: T0 + 8008, id: 'n1' },
      { op: 'upsert', now: T0 + 8009, id: 'n2' },
      // 5749: the condensed times wait for the flush like the rows.
      { op: 'flush', now: T0 + 8009 },
      { op: 'export', now: T0 + 8010, since: T0 - 30 * D },
      { op: 'full', now: T0 + 8011 },
      { op: 'upsert', now: T0 + 8012, id: 's1' },
      { op: 'flush', now: T0 + 8012 },
      { op: 'upsert', now: T0 + 8013, id: COLLIDE[0] },
      { op: 'flush', now: T0 + 8013 },
      { op: 'full', now: T0 + 8014 },
      { op: 'tick', now: T0 + 10014 },
      { op: 'remove', now: T0 + 10015, id: 's2', at: 0 },
      { op: 'upsert', now: T0 + 10016, id: 'n3' },
      { op: 'export', now: T0 + 10017, since: T0 + 10014 },
      { op: 'tick', now: T0 + 12017 },
      // Text that is no history: a fresh one.
      { op: 'wipe', now: T0 + 12018 },
      { op: 'flush', now: T0 + 12019 },
      { op: 'history', now: T0 + 12020, text: 'not json' },
      { op: 'full', now: T0 + 12021 },
      { op: 'upsert', now: T0 + 12022, id: 'fresh' },
      { op: 'tick', now: T0 + 14022 },
    ];

    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      const a = s as unknown as { id: string; at: number; since: number | null; event: Parameters<typeof engine.applySyncState>[0]; from: string; text: string };
      let result: unknown = null;
      switch (s.op) {
        case 'full': {
          const st = engine.buildFullState((p) => p === POT);
          result = { maxSeq: st.maxSeq, changedAt: st.changedAt[POT] ?? {} };
          break;
        }
        case 'upsert': engine.syncUpsert(POT as never, put(a.id) as never); break;
        case 'remove': {
          localStorage.setItem(STORE, JSON.stringify(items().filter((x) => x.id !== a.id)));
          engine.syncRemove(POT as never, a.id, a.at);
          break;
        }
        case 'export': {
          const e = engine.exportChangesSince(a.since);
          result = { maxSeq: e.maxSeq, full: e.full, changes: e.changes.filter((c) => c.pot === POT).map((c) => { const { item, ...rest } = c; void item; return rest; }) };
          break;
        }
        case 'tick': for (const t of [...waiting]) { waiting.delete(t); t.fn(); } break;
        case 'flush': engine.flushSyncHistory(); break;
        case 'state': await engine.applySyncState(a.event, a.from); break;
        case 'peers': localStorage.setItem(PEER_SEQ, a.text); break;
        case 'restoreChoice': engine.fetchAgainAfterRestoreChoice(); break;
        case 'wipe': localStorage.removeItem(HISTORY); break;
        case 'history': localStorage.setItem(HISTORY, a.text); break;
        case 'seed': {
          localStorage.setItem(HISTORY, hist.text);
          localStorage.setItem(STORE, JSON.stringify(hist.ids.map((id) => ({ id, updatedAt: iso(T0 - 40 * D) }))));
          break;
        }
        default: throw new Error(`sync-history: unknown op ${s.op}`);
      }
      steps.push({
        args: JSON.stringify(s),
        result,
        timer: waiting.size,
        history: held(localStorage.getItem(HISTORY)),
        condensed: held(localStorage.getItem(CONDENSED)),
        peers: localStorage.getItem(PEER_SEQ),
      });
    }
    return { about: 'the sync engine\'s change history (4928c, card 4 part `sync`)', pot: POT, condensedSeed: seed, historySeed: hist.text, steps };
  } finally {
    g.Date = RealDate;
    g.setTimeout = realSetTimeout;
    g.clearTimeout = realClearTimeout;
    console.error = realError;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const texts = doc.steps.map((s) => JSON.stringify(s.condensed));
  if (new Set(texts).size < 5) bad.push('sync-history: the condensed store hardly changed');
  if (!doc.steps.some((s) => s.timer === 1)) bad.push('sync-history: the write timer never waited');
  if (!doc.steps.some((s) => typeof s.peers === 'string' && s.peers.includes('900'))) bad.push('sync-history: no watermark was raised');
  return bad;
}
