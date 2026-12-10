/**
 * The deletion notes that travel (5985v, card 0 §0.134.8, start module;
 * 3301 H5b): `sync-tombstone-travel.ts` — the notes of the named pots as a
 * state or a change hands them to the person's other devices, without a
 * matcher and with matchers of a hidden identity (none, every id, one pot,
 * single ids, numeric ids, ids across pots, a pot asked twice or not held).
 * Notes are laid at fixed distances before this run's clock and written as
 * those distances, so the file does not move with the day. Each answer as
 * JSON text, members in their order.
 */
import { installEnv } from './env';

const SEC = 1000;
const NOTES: Array<[string, string, number]> = [
  ['contact', 'c-1', 1], ['contact', 'c-2', 2], ['contact', '10', 3], ['contact', '2', 4],
  ['chat_message', 'm-1', 5], ['chat_message', 'Größe 😀', 6],
  ['task', 't-1', 7],
  ['cal_event', '0', 8], ['cal_event', 'e-1', 9],
];
const POTS: string[][] = [
  [], ['contact'], ['contact', 'chat_message', 'task', 'cal_event'], ['task', 'contact'], ['nope'], ['contact', 'contact'], ['cal_event', 'nope', 'task'],
];
type Match = ((pot: string, id: string) => boolean) | null;
const MATCHERS: Array<[string, Match]> = [
  ['none', null],
  ['never', () => false],
  ['every', () => true],
  ['pot contact', (pot) => pot === 'contact'],
  ['id c-1', (_pot, id) => id === 'c-1'],
  ['numeric ids', (_pot, id) => /^\d+$/.test(id)],
  ['task and m-1', (pot, id) => pot === 'task' || id === 'm-1'],
  ['non-BMP', (_pot, id) => id.includes('😀')],
  ['contact c-2 only', (pot, id) => pot === 'contact' && id === 'c-2'],
  ['every id of cal_event and task', (pot) => pot === 'cal_event' || pot === 'task'],
];

export async function build() {
  const env = installEnv('sync-tombstone-travel-5985v');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const T = await import('../../../src/app/lib/device-sync-tombstones');
  const { travellingTombstones } = await import('../../../src/app/lib/sync-tombstone-travel');
  const base = Date.now();
  for (const [pot, id, ago] of NOTES) T.markTombstone(pot, id, base - ago * SEC);
  const asAgo = (b: Record<string, Record<string, number>>) =>
    JSON.stringify(Object.fromEntries(Object.entries(b).map(([pot, set]) => [pot, Object.fromEntries(Object.entries(set).map(([id, at]) => [id, (base - at) / SEC]))])));
  const travel: Array<{ pots: string[]; matcher: string; answer: string }> = [];
  for (const pots of POTS) {
    for (const [name, m] of MATCHERS) travel.push({ pots, matcher: name, answer: asAgo(travellingTombstones(pots, m)) });
  }
  return {
    about: 'the deletion notes that travel while a hidden identity keeps ids at home (5985v, card 0 §0.134.8): sync-tombstone-travel.ts',
    notes: NOTES.map(([pot, id, ago]) => ({ pot, id, secondsAgo: ago })),
    travel,
    sources: ['src/app/lib/sync-tombstone-travel.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.travel.some((t) => t.matcher === 'none' && t.answer.includes('"c-1"'))) bad.push('sync-tombstone-travel: without a matcher no note travels');
  if (!doc.travel.some((t) => t.matcher === 'every' && t.answer === '{}')) bad.push('sync-tombstone-travel: a note kept home still travels');
  if (doc.travel.some((t) => t.matcher === 'pot contact' && t.answer.includes('"contact"'))) bad.push('sync-tombstone-travel: an emptied pot travels');
  return bad;
}
