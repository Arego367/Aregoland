/**
 * A pot's own rules in the device sync (5985g, card 0 §0.134.8, start
 * module): `sync-pot-rules.ts` — whether a pot keeps the entry it holds over
 * the two stamps (newer wins, a tie keeps), the announce mark of an own entry
 * over texts (empty, plain, JSON, non-BMP, long) against a kept mark (none,
 * empty, the same, another, the same in capitals), and what a Nest at a
 * child's place handed back: which seen stamps count and whether the own copy
 * is strictly newer. Each answer as JSON text.
 */
import { installEnv } from './env';

const STAMPS = [0, -1, 1, 1.5, 1_733_000_000_000, 1_733_000_000_001, 8.64e15, -8.64e15];
const TEXTS = ['', 'a', '{"device_id":"AC-1","name":"Pixel"}', '{"nest":"n1","place":"only-this"}', 'Größe 😀 ünd', 'x'.repeat(5000)];
const SEEN: unknown[] = [0, 1, -1, 1.5, 1_733_000_000_000, NaN, Infinity, -Infinity, '5', null, undefined, true, [], {}];
const MINE = [NaN, 0, 1, 5, 1_733_000_000_000];
const AT = [-1, 0, 1, 5, 1.5, 1_733_000_000_000];

export async function build() {
  const env = installEnv('sync-pot-rules-5985g');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  const { potKeepsOwn, announceMark, seenUsable, ownIsNewer } = await import('../../../src/app/lib/sync-pot-rules');
  const keeps: Array<{ have: number; came: number; keeps: string }> = [];
  for (const have of STAMPS) for (const came of STAMPS) keeps.push({ have, came, keeps: JSON.stringify(potKeepsOwn(have, came)) });
  const marks: Array<{ text: string; kept: string | null; answer: string }> = [];
  for (const text of TEXTS) {
    const own = announceMark(text, null).mark;
    for (const kept of [null, '', own, '00000000', own.toUpperCase()]) {
      marks.push({ text: text.length > 200 ? `x × ${text.length}` : text, kept: kept === own ? '(own)' : kept, answer: JSON.stringify(announceMark(text, kept)) });
    }
  }
  const seen = SEEN.map((at) => ({ at: at === undefined ? 'undefined' : typeof at === 'number' ? String(at) : JSON.stringify(at), usable: JSON.stringify(seenUsable(at)) }));
  const newer: Array<{ mine: string; at: number; newer: string }> = [];
  for (const mine of MINE) for (const at of AT) newer.push({ mine: String(mine), at, newer: JSON.stringify(ownIsNewer(mine, at)) });
  return {
    about: "a pot's own rules in the device sync (5985g, card 0 §0.134.8): sync-pot-rules.ts",
    keeps,
    marks,
    seen,
    newer,
    sources: ['src/app/lib/sync-pot-rules.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.keeps.some((k) => k.keeps === 'false')) bad.push('sync-pot-rules: an incoming entry never wins');
  if (!doc.marks.some((m) => m.answer.includes('"send":false'))) bad.push('sync-pot-rules: an unchanged own entry is always announced');
  if (!doc.seen.some((s) => s.usable === 'false')) bad.push('sync-pot-rules: every seen stamp counts');
  if (!doc.newer.some((n) => n.newer === 'true')) bad.push('sync-pot-rules: the own copy is never newer');
  return bad;
}
