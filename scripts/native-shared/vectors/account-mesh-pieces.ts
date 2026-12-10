/**
 * Own-device mesh piece vectors (N2, 3642o, card 2 rest part 7d, 3996k): how
 * `src/app/lib/device-sync-mesh.ts` splits a frame longer than CHUNK_SIZE into
 * pieces `{__dsc, i, n, d}` (`sendOnLink` → `sendChunks`) and puts received
 * pieces back together (`receiveFrame`) — written by the web's own methods,
 * cut out of the file as it stands (`tests/harness/source-reader.mjs`) and run
 * on a stand-in link whose lines only record:
 *
 *   * split: frames at and around the size, several pieces, non-ASCII text;
 *     each piece's length and SHA-256 (the frames themselves are made from a
 *     recipe, so the file stays small);
 *   * receive: whole frames and texts that only look like pieces, pieces in
 *     and out of order, repeats, the guards of 2943/3642at (whole numbers, the
 *     range, another total for the same frame), 32 unfinished frames at most,
 *     the 60-second staleness at and past its edge, a teardown, two links with
 *     the same frame id, an over-long text — after every step what went up.
 *
 * Built in a process of its own (`isolated.ts`). Since 3996k the rules are an
 * adapter over the core's account card (part `sync`, start module): the file
 * is the web's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_mesh_pieces.rs`).
 */
import { createHash } from 'node:crypto';
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';
import { actCard, queryCard, CoreCard } from '../../../src/app/lib/core/app-core';
import { meshGap, meshWhole } from '../../../src/app/lib/device-sync-link';

const MESH = 'src/app/lib/device-sync-mesh.ts';
const T0 = Date.UTC(2026, 9, 29, 22, 0, 0);

/** A frame from its recipe: `unit` repeated `count` times. */
interface Recipe { unit: string; count: number }
const frameOf = (r: Recipe) => r.unit.repeat(r.count);

const SPLITS: Recipe[] = [
  { unit: 'a', count: 10 },
  { unit: 'b', count: 48_000 },
  { unit: 'c', count: 48_001 },
  { unit: '0123456789', count: 9_600 },
  { unit: '0123456789', count: 9_601 },
  { unit: '{"k":"Jörg Ünal ÄÖÜß"}', count: 7_000 },
  { unit: 'x', count: 48_000 * 5 + 17 },
];

const piece = (id: string, i: unknown, n: unknown, d: unknown) => JSON.stringify({ __dsc: id, i, n, d });

type Step = { op: 'recv'; link: string; data: string } | { op: 'wait'; ms: number } | { op: 'teardown'; link: string } | { op: 'recvBig'; link: string; recipe: Recipe };

const RECV: Step[] = [
  { op: 'recv', link: 'A', data: '{"id":"e1","sender":"P","iv":"x","ciphertext":"y"}' },
  { op: 'recv', link: 'A', data: 'kein JSON "__dsc"' },
  { op: 'recv', link: 'A', data: '{"__dsc":"f0","i":0,"n":1}' },
  { op: 'recv', link: 'A', data: '{"__dsc":"f0","i":"0","n":1,"d":"x"}' },
  { op: 'recv', link: 'A', data: '[{"__dsc":"f0","i":0,"n":1,"d":"x"}]' },
  { op: 'recv', link: 'A', data: piece('f1', 0, 1, 'einzig') },
  { op: 'recv', link: 'A', data: piece('f2', 0, 3, 'Ä-') },
  { op: 'recv', link: 'A', data: piece('f2', 2, 3, '-ß') },
  { op: 'recv', link: 'A', data: piece('f2', 2, 3, 'WIEDER') },
  { op: 'recv', link: 'A', data: piece('f2', 1, 2, 'X') },
  { op: 'recv', link: 'A', data: piece('f2', 1, 3, 'mitte') },
  { op: 'recv', link: 'A', data: piece('f3', 0.5, 2, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', 0, 1.5, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', 0, 0, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', 0, 4001, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', 0, 4000, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', -1, 2, 'X') },
  { op: 'recv', link: 'A', data: piece('f3', 2, 2, 'X') },
  { op: 'recv', link: 'A', data: piece('f4', 0, 2, 'eins-') },
  { op: 'recv', link: 'B', data: piece('f4', 1, 2, 'B-zwei') },
  { op: 'recv', link: 'B', data: piece('f4', 0, 2, 'B-eins-') },
  { op: 'recv', link: 'A', data: piece('f4', 1, 2, 'zwei') },
  // 32 unfinished frames at most: the oldest goes.
  ...Array.from({ length: 33 }, (_, k): Step => ({ op: 'recv', link: 'C', data: piece(`g${k}`, 0, 2, `${k}a`) })),
  { op: 'recv', link: 'C', data: piece('g0', 1, 2, 'zu spät') },
  { op: 'recv', link: 'C', data: piece('g1', 1, 2, '1b') },
  // Staleness: kept at 60,000 ms without a piece, gone past it.
  { op: 'recv', link: 'D', data: piece('h1', 0, 2, 'h1a') },
  { op: 'recv', link: 'D', data: piece('h2', 0, 2, 'h2a') },
  { op: 'wait', ms: 60_000 },
  { op: 'recv', link: 'D', data: piece('h1', 1, 2, 'h1b') },
  { op: 'wait', ms: 1 },
  { op: 'recv', link: 'D', data: piece('h2', 1, 2, 'h2b') },
  { op: 'recv', link: 'D', data: piece('h3', 0, 2, 'h3a') },
  // A teardown drops the half frame.
  { op: 'teardown', link: 'D' },
  { op: 'recv', link: 'D', data: piece('h3', 1, 2, 'h3b') },
  { op: 'teardown', link: 'Z' },
  // An over-long text is never read as a piece.
  { op: 'recv', link: 'A', data: piece('f5', 0, 1, 'y'.repeat(48_000 + 256)) },
  { op: 'recv', link: 'A', data: piece('f6', 0, 1, 'y'.repeat(48_000 + 200)) },
  // A big frame split and received back through the same methods.
  { op: 'recvBig', link: 'E', recipe: { unit: '{"k":"Jörg Ünal ÄÖÜß"}', count: 7_000 } },
];

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const short = (s: string) => (s.length > 200 ? { len: s.length, sha256: sha(s) } : s);

export async function build() {
  const env = installEnv('account-mesh-pieces-3996k');
  const realNow = Date.now;
  let clock = T0;
  Date.now = () => clock;
  try {
    const scope: Record<string, unknown> = {
      CHUNK_SIZE: 48_000, MAX_CHUNKS: 4_000, MAX_INFLIGHT_FRAMES: 32, CHUNK_STALE_MS: 60_000,
      RELAY_CHUNK_GAP_MS: 25, RELAY_LONG_FRAME_CHUNKS: 64, RELAY_CHUNK_GAP_LONG_MS: 60,
      logDiag: () => undefined, diagShortId: (x: string) => x,
      // 5985f: which frame goes whole and the relay's pause are asked of the core.
      meshWhole, meshGap,
      // 3996k: the adapter asks the core's account card (part `sync`).
      syncAct: (a: Record<string, unknown>) => actCard(CoreCard.Account, { sync: a }),
      syncAsk: (q: Record<string, unknown>) => queryCard(CoreCard.Account, { sync: q }),
    };
    const methods: Record<string, (...a: never[]) => unknown> = {};
    for (const m of ['sendOnLink', 'sendChunks', 'receiveFrame', 'teardownPeer']) {
      const c = cut(MESH, m);
      if (!c.node) throw new Error(`mesh vectors: ${m} is gone from ${MESH}`);
      methods[m] = drive(c.text, scope, { strict: true, name: MESH }).value as never;
    }
    const sent: string[] = [];
    const up: string[] = [];
    const self: Record<string, unknown> = {
      ...methods,
      hasDirectChannel: () => true, linkReachable: () => true,
      waitForChannelDrain: async () => undefined,
      emitFrame: (_l: unknown, f: string) => { sent.push(f); return true; },
      cb: { onFrame: (raw: string) => { up.push(raw); } },
    };
    const links = new Map<string, Record<string, unknown>>();
    const link = (name: string) => {
      let l = links.get(name);
      if (!l) { l = { peerId: `AL-${name}`, roomId: `dsrtc:room-${name}`, destroyed: false, channel: { readyState: 'open', bufferedAmount: 0, send() {}, close() {} }, state: 'connected', pc: null }; links.set(name, l); }
      return l;
    };
    const call = (m: string, ...a: unknown[]) => (methods[m] as unknown as (...x: unknown[]) => unknown).apply(self, a);
    const settle = async (n: number) => { for (let i = 0; i < 50 && sent.length < n; i++) await new Promise((r) => setImmediate(r)); };

    const splits = [];
    for (const r of SPLITS) {
      sent.length = 0;
      const raw = frameOf(r);
      const ret = call('sendOnLink', link('S'), raw);
      await settle(raw.length <= 48_000 ? 1 : Math.ceil(raw.length / 48_000));
      splits.push({ recipe: r, length: raw.length, ret, sent: sent.map((s) => (s === raw ? { whole: true } : { len: s.length, sha256: sha(s), head: s.slice(0, 60) })) });
    }

    const steps = [];
    for (const step of RECV) {
      up.length = 0;
      let error: string | null = null;
      try {
        if (step.op === 'recv') call('receiveFrame', link(step.link), step.data);
        else if (step.op === 'wait') clock += step.ms;
        else if (step.op === 'teardown') call('teardownPeer', link(step.link));
        else {
          sent.length = 0;
          const raw = frameOf(step.recipe);
          call('sendOnLink', link('S'), raw);
          await settle(Math.ceil(raw.length / 48_000));
          for (const s of [...sent].reverse()) call('receiveFrame', link(step.link), s);
        }
      } catch {
        error = 'threw';
      }
      const { data, ...rest } = step as Step & { data?: string };
      steps.push({ ...rest, ...(data !== undefined ? { data: short(data) } : {}), at: clock - T0, error, up: up.map(short) });
    }
    return { about: 'the own-device mesh pieces: split and reassembly (card 2, 3996k)', chunkSize: 48_000, splits, steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ error: string | null; up: unknown[] }>;
  if (steps.some((s) => s.error)) problems.push('account-mesh-pieces: a step threw');
  if (!steps.some((s) => s.up.length === 1)) problems.push('account-mesh-pieces: nothing went up');
  return problems;
}
