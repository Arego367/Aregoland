/**
 * How a house channel catches up (4929c, card App part `gossip`): written by
 * the web's own `gossip.ts` —
 *
 *   * the fingerprint of a message id (two FNV-1a runs over its UTF-16
 *     units, 32 + 16 bits as 12 hex characters);
 *   * the sketch of what a device holds (newest first, at most 1000 distinct
 *     fingerprints) and reading a foreign one (only a lowercase hex text of
 *     whole fingerprints up to the cap; the empty text is „I have nothing",
 *     anything else is no sketch);
 *   * the lower bound a device wants (the user's floor, or its oldest held
 *     message once it is at the keep limit) and reading a foreign one (a text
 *     of 1–40 units);
 *   * the digest (the last message, the count, and with the gap half the
 *     sketch and the bound);
 *   * the old high-water answer (the newest 50 without a mark, else the
 *     first 50 after it) and the gap answer (what the sketch lacks, newest
 *     picked first and sent oldest first, stopped at the bound; one more
 *     counted to say whether there is more beyond);
 *   * the round's bookkeeping (the held ids, whether something arrived, the
 *     merged „more" report, whether the asker still misses something) and
 *     the spread of an answer (100–500 ms over the platform's random draw).
 *
 * Each step records the call's arguments and the answer as text (a subset
 * as the caller's own items). Since 4929c the rules are the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_gossip_catchup.rs`).
 */
import { installEnv } from './env';

type Item = { id?: unknown; timestamp?: unknown; body?: string };
type Step = { op: string; [k: string]: unknown };

export async function build() {
  const env = installEnv('gossip-catchup-vectors-4929');
  const realRandom = Math.random;
  try {
    const g = await import('../../../src/app/lib/gossip');
    let seed = 4929;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
    const pick = (n: number) => Math.floor(rnd() * n);
    const ts = (n: number) => new Date(Date.UTC(2026, 9, 1) + n * 1000).toISOString();
    const items = (n: number, p: string, spread = n): Item[] =>
      Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, timestamp: ts(pick(spread)), body: `b${i}` }));
    const sketchOf = (list: Item[], share: number) => list.filter(() => rnd() < share).map((m) => g.haveFingerprint(m.id as string)).join('');
    const ids = ['', 'a', 'msg-1', 'ä', '\u{1F600}', '\uD83D', 'x'.repeat(300), '0123456789abcdef', 'Ünïcödé-ʃ-漢字'];
    const fixed = items(8, 'f', 3);
    const big = items(1200, 'big');
    const wide = items(120, 'w');
    const STEPS: Step[] = [
      ...ids.map((id) => ({ op: 'fp', id })),
      { op: 'fp', id: 5 }, { op: 'fp', id: null }, { op: 'fp', id: [] },
      { op: 'sketch', held: [] }, { op: 'sketch', held: fixed },
      { op: 'sketch', held: [...fixed, ...fixed] }, { op: 'sketch', held: big },
      { op: 'sketch', held: [{ id: 'n1' }, { id: 'n2', timestamp: ts(1) }, { id: 'n3' }] },
      ...['', '0123456789ab', '0123456789ab0123456789ab', '0123456789AB', '0123456789a', 'zzzzzzzzzzzz',
        sketchOf(wide, 0.5), '0'.repeat(12000), '0'.repeat(12012), '0'.repeat(11999)].map((raw) => ({ op: 'parseHave', raw })),
      { op: 'parseHave', raw: 12 }, { op: 'parseHave', raw: null }, { op: 'parseHave' }, { op: 'parseHave', raw: ['0123456789ab'] },
      ...['', 'x', ts(5), 'y'.repeat(40), 'y'.repeat(41)].map((raw) => ({ op: 'parseWant', raw })),
      { op: 'parseWant', raw: 7 }, { op: 'parseWant', raw: null }, { op: 'parseWant' },
      { op: 'want', held: fixed, floor: null, keep: 500 }, { op: 'want', held: fixed, floor: null, keep: 8 },
      { op: 'want', held: fixed, floor: ts(1), keep: 8 }, { op: 'want', held: fixed, floor: ts(0), keep: 8 },
      { op: 'want', held: fixed, floor: ts(50), keep: 500 }, { op: 'want', held: fixed, floor: '', keep: 3 },
      { op: 'want', held: [], floor: null, keep: 0 }, { op: 'want', held: [{ id: 'q' }, { id: 'r', timestamp: ts(2) }], floor: null, keep: 1 },
      { op: 'want', held: [{ id: 'q' }, { id: 'r', timestamp: ts(2) }], floor: ts(1), keep: 1 },
      { op: 'digest', channel: 'c1', messages: [], requester: 'dev-a' },
      { op: 'digest', channel: 'c1', messages: fixed, requester: 'dev-a' },
      { op: 'digest', channel: 'c1', messages: fixed, requester: 'dev-a', gap: { held: fixed, wantFrom: null } },
      { op: 'digest', channel: 'c2', messages: [{ body: 'x' }], requester: 'dev-b', gap: { held: wide, wantFrom: ts(3) } },
      { op: 'digest', channel: 'c2', messages: [], requester: 'dev-b', gap: { held: [], wantFrom: undefined } },
      { op: 'backfill', mine: wide, after: null }, { op: 'backfill', mine: wide, after: '' },
      { op: 'backfill', mine: wide, after: ts(30) }, { op: 'backfill', mine: wide, after: ts(200) },
      { op: 'backfill', mine: fixed, after: null }, { op: 'backfill', mine: [], after: ts(1) },
      { op: 'gap', mine: [], have: [], wantFrom: null, max: 50 },
      { op: 'gap', mine: fixed, have: [], wantFrom: null, max: 3 }, { op: 'gap', mine: fixed, have: [], wantFrom: null, max: 0 },
      { op: 'gap', mine: fixed, have: [], wantFrom: ts(1), max: 50 }, { op: 'gap', mine: fixed, have: [], max: 50 },
      { op: 'gap', mine: fixed, have: [], wantFrom: null, max: -1 },
      { op: 'gap', mine: [{ id: 'u1' }, { id: 'u2', timestamp: ts(1) }, { id: 'u3' }], have: [], wantFrom: ts(0), max: 50 },
      { op: 'answer', mine: fixed, have: [], wantFrom: null, max: 8 }, { op: 'answer', mine: fixed, have: [], wantFrom: null, max: 7 },
      { op: 'answer', mine: fixed, have: [], wantFrom: null, max: 0 },
      { op: 'held', held: fixed }, { op: 'held', held: [...fixed, { id: 'f1' }] }, { op: 'held', held: [] },
      { op: 'arrived', before: ['f0', 'f1'], now: [{ id: 'f1' }, { id: 'f0' }] }, { op: 'arrived', before: ['f0'], now: [{ id: 'f0' }, { id: 'f9' }] },
      { op: 'arrived', before: [], now: [] }, { op: 'arrived', before: [], now: [{ id: 'z' }] },
      ...[true, false, null, 'x'].flatMap((current) => [true, false, null, 'true', 1, 0].map((reported) => ({ op: 'merge', current, reported }))),
      ...[true, false, null, 'x'].map((current) => ({ op: 'merge', current })),
      ...[[true, 0], [false, 0], [false, 1], [null, 0], [false, -1], [null, 2], [0, 3], ['', 0]].map(([beyond, skipped]) => ({ op: 'still', beyond, skipped })),
      ...[0, 0.25, 0.5, 0.999999, 1 / 3].map((r) => ({ op: 'delay', r })),
    ];
    // Random rounds: histories, sketches over a share of them, bounds and caps.
    for (let k = 0; k < 40; k++) {
      const mine = items(pick(140), `r${k}-`, 1 + pick(200));
      const theirs = mine.filter(() => rnd() < 0.6);
      const sketch = sketchOf(theirs, 1);
      const have = [...(g.parseHaveSketch(sketch) ?? [])];
      const wantFrom = rnd() < 0.4 ? null : ts(pick(200));
      const max = [0, 1, 7, 50, 200][pick(5)];
      STEPS.push({ op: 'sketch', held: theirs });
      STEPS.push({ op: 'answer', mine, have, wantFrom, max });
      STEPS.push({ op: 'backfill', mine, after: rnd() < 0.3 ? null : ts(pick(200)) });
      STEPS.push({ op: 'want', held: mine, floor: rnd() < 0.5 ? null : ts(pick(200)), keep: [0, 20, 80, 500][pick(4)] });
      STEPS.push({ op: 'arrived', before: mine.slice(0, pick(mine.length + 1)).map((m) => m.id), now: mine.slice(0, pick(mine.length + 1)) });
    }
    const text = (v: unknown) => {
      const t = JSON.stringify({ v: v instanceof Set ? [...v] : v });
      return t;
    };
    const steps = [];
    for (const s of STEPS) {
      const a = s as Record<string, any>;
      let out: unknown;
      let threw: string | null = null;
      try {
        switch (s.op) {
          case 'fp': out = g.haveFingerprint(a.id); break;
          case 'sketch': out = g.buildHaveSketch(a.held); break;
          case 'parseHave': out = g.parseHaveSketch(a.raw); break;
          case 'parseWant': out = g.parseWantFrom(a.raw); break;
          case 'want': out = g.gapWantFrom(a.held, a.floor, a.keep); break;
          case 'digest': out = 'gap' in a ? g.buildDigest(a.channel, a.messages, a.requester, a.gap) : g.buildDigest(a.channel, a.messages, a.requester); break;
          case 'backfill': out = g.computeBackfill(a.mine, a.after); break;
          case 'gap': out = g.computeGapBackfill(a.mine, new Set(a.have), a.wantFrom, a.max); break;
          case 'answer': out = g.computeGapAnswer(a.mine, new Set(a.have), a.wantFrom, a.max); break;
          case 'held': out = g.heldIdSet(a.held); break;
          case 'arrived': out = g.somethingArrivedSince(new Set(a.before), a.now); break;
          case 'merge': out = g.mergeGapReport(a.current, a.reported); break;
          case 'still': out = g.gapStillMissing(a.beyond, a.skipped); break;
          case 'delay': Math.random = () => a.r; out = g.randomBackfillDelay(); Math.random = realRandom; break;
          default: throw new Error(`gossip-catchup: unknown op ${s.op}`);
        }
      } catch (e) {
        threw = `${(e as Error).name}: ${(e as Error).message}`;
      }
      steps.push({ args: JSON.stringify(s), out: threw ? null : text(out), threw });
    }
    return { about: 'how a house channel catches up (4929c, card App part `gossip`)', steps };
  } finally {
    Math.random = realRandom;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const of = (op: string) => doc.steps.filter((s) => s.args.startsWith(`{"op":"${op}"`));
  if (!of('answer').some((s) => s.out?.includes('"beyond":true'))) bad.push('gossip-catchup: no answer ever had more beyond');
  if (!of('answer').some((s) => s.out?.includes('"beyond":false'))) bad.push('gossip-catchup: no answer was ever complete');
  if (!of('sketch').some((s) => (s.out?.length ?? 0) >= 12000)) bad.push('gossip-catchup: the sketch cap never cut');
  if (!of('parseHave').some((s) => s.out === '{"v":null}')) bad.push('gossip-catchup: no foreign sketch was refused');
  return bad;
}
