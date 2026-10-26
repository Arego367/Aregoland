/**
 * Media holder vectors (N2, 3835bm, card 10): which own device holds the
 * bytes of which medium, written by the web app's own `media-holders.ts`:
 *
 *   * the bucket of an id (FNV-1a over its UTF-16 units, 64 buckets);
 *   * this device noting what it holds and lets go — the stored text after
 *     every step, the stamps (always younger than the bucket's last), ids it
 *     refuses, a broken or missing store, no identity;
 *   * a sibling's bucket coming in — taken, refused (own bucket, older or the
 *     same stamp, wrong shape, an id in the wrong bucket, too many ids) — and
 *     a bucket removed;
 *   * who holds a medium, against the account roster;
 *   * the reconcile's plan against what the media stores hold.
 *
 * Since 3835bm the pot is the core's (`core/src/cards/cloud/holders.rs`); the
 * committed file is the web app's behaviour from before
 * (`core/tests/vectors_media_holders.rs`).
 */
import { installEnv } from './env';

const KEY = 'aregoland_media_holders';
const ME = 'DEV-ME';

export async function build() {
  const env = installEnv('media-holders-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const h = await import('../../../src/app/lib/media-holders');
    const ls = globalThis.localStorage;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    ls.setItem('aregoland_account_devices', JSON.stringify({ a: { deviceId: 'DEV-A' }, b: { deviceId: 'DEV-B' }, me: { deviceId: ME } }));

    const ids = ['cm-1', 'cm-2', 'att-x', 'cm-ümlaut', 'cm-😀', '', 'a'.repeat(64), 'a'.repeat(65), 'cm-3', 'cm-4', 'cm-5', 'cm-6'];
    const buckets = ids.map((id) => ({ id, bucket: h.mediaHolderBucketOf(id) }));
    // Two ids of one bucket, for order within a bucket.
    let twin = '';
    for (let i = 0; i < 5000 && !twin; i++) if (h.mediaHolderBucketOf(`cm-t${i}`) === h.mediaHolderBucketOf('cm-1')) twin = `cm-t${i}`;

    const steps: Array<Record<string, unknown>> = [];
    const raw = () => ls.getItem(KEY);
    const step = (name: string, f: () => unknown) => {
      let ret: unknown;
      try { ret = f(); } catch (e) { ret = { throws: String(e) }; }
      steps.push({ name, ret: ret === undefined ? null : JSON.stringify(ret), store: raw() });
    };
    const set = (text: string | null) => (text === null ? ls.removeItem(KEY) : ls.setItem(KEY, text));

    step('note cm-1', () => h.noteMediaHolding('cm-1', true));
    step('note cm-1 again', () => h.noteMediaHolding('cm-1', true));
    step('note twin', () => h.noteMediaHolding(twin, true));
    step('note cm-2', () => h.noteMediaHolding('cm-2', true));
    step('drop cm-1', () => h.noteMediaHolding('cm-1', false));
    step('drop cm-1 again', () => h.noteMediaHolding('cm-1', false));
    step('note empty', () => h.noteMediaHolding('', true));
    step('note 64', () => h.noteMediaHolding('a'.repeat(64), true));
    step('note 65', () => h.noteMediaHolding('a'.repeat(65), true));
    step('note emoji', () => h.noteMediaHolding('cm-😀', true));
    const b2 = h.mediaHolderBucketOf('cm-2');
    set(JSON.stringify({ [`${ME}|${b2}`]: { deviceId: ME, bucket: b2, ids: ['cm-2'], updatedAt: '2030-01-01T00:00:00.000Z' } }));
    step('stamp after a future one', () => h.noteMediaHolding('cm-3', h.mediaHolderBucketOf('cm-3') === b2) ?? h.noteMediaHolding('cm-2', false));
    set(JSON.stringify({ [`${ME}|${b2}`]: { deviceId: ME, bucket: b2, ids: ['cm-2'], updatedAt: 'kaputt' } }));
    step('stamp after a broken one', () => h.noteMediaHolding('cm-2', false));
    set('kaputt');
    step('note on a broken store', () => h.noteMediaHolding('cm-4', true));
    set('null');
    step('note on null', () => h.noteMediaHolding('cm-5', true));
    set(null);
    ls.removeItem('aregoland_identity');
    step('note without identity', () => h.noteMediaHolding('cm-6', true));
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    step('note cm-6', () => h.noteMediaHolding('cm-6', true));

    const pot = h.mediaHolderPot;
    const bA = h.mediaHolderBucketOf('cm-1');
    const item = (o: Record<string, unknown>) => ({ deviceId: 'DEV-A', bucket: bA, ids: ['cm-1'], updatedAt: '2026-10-21T12:00:00.000Z', ...o });
    const incoming: Array<[string, unknown]> = [
      ['sibling', item({})],
      ['sibling older', item({ updatedAt: '2026-10-21T11:00:00.000Z', ids: [] })],
      ['sibling same stamp', item({ ids: [] })],
      ['sibling newer', item({ updatedAt: '2026-10-21T13:00:00.000Z', ids: ['cm-1', twin] })],
      ['own bucket handed back', item({ deviceId: ME, updatedAt: '2031-01-01T00:00:00.000Z', ids: [] })],
      ['foreign B', item({ deviceId: 'DEV-B', ids: ['cm-1'] })],
      ['not in roster', item({ deviceId: 'DEV-X', ids: ['cm-1'] })],
      ['id in the wrong bucket', item({ deviceId: 'DEV-C', ids: ['cm-2'] })],
      ['bucket 64', item({ deviceId: 'DEV-C', bucket: 64 })],
      ['bucket -1', item({ deviceId: 'DEV-C', bucket: -1 })],
      ['bucket 1.5', item({ deviceId: 'DEV-C', bucket: 1.5 })],
      ['bucket text', item({ deviceId: 'DEV-C', bucket: String(bA) })],
      ['no device', item({ deviceId: '' })],
      ['device number', item({ deviceId: 7 })],
      ['ids no list', item({ deviceId: 'DEV-C', ids: 'cm-1' })],
      ['id empty', item({ deviceId: 'DEV-C', ids: [''] })],
      ['id 65', item({ deviceId: 'DEV-C', ids: ['a'.repeat(65)] })],
      ['id number', item({ deviceId: 'DEV-C', ids: [5] })],
      ['too many ids', item({ deviceId: 'DEV-C', ids: Array.from({ length: 20_001 }, () => 'cm-1') })],
      ['stamp broken', item({ deviceId: 'DEV-C', updatedAt: 'kaputt' })],
      ['stamp missing', item({ deviceId: 'DEV-C', updatedAt: undefined })],
      ['not an object', 'DEV-C'],
      ['null', null],
      ['extra member', item({ deviceId: 'DEV-C', extra: true })],
    ];
    const remote = incoming.map(([name, it]) => {
      const accepted = pot.accept!(it as never);
      let applied: unknown;
      try { applied = pot.applyUpsert(it as never); } catch (e) { applied = { throws: String(e) }; }
      const short = name === 'too many ids' ? '(20001 ids)' : JSON.stringify(it ?? null);
      return { name, item: short, accepted, applied, idOf: it && typeof it === 'object' ? pot.idOf(it as never) : null, store: raw() };
    });
    const removes = [`DEV-B|${bA}`, 'missing|1', 'toString', '__proto__', `DEV-B|${bA}`].map((id) => ({ id, ret: pot.applyRemove!(id), store: raw() }));
    const holders = ['cm-1', twin, 'cm-2', 'cm-6', 'nope'].map((id) => ({ id, ret: h.mediaHoldersOf(id) }));
    const state = JSON.stringify(pot.readState());
    const plan = JSON.stringify(h.mediaHolderReconcilePlan(ME, new Set(['cm-6', 'att-x', 'cm-9', 'cm-😀']), new Set(['att-x'])));
    return { about: 'which own device holds which medium (3835bm, card 10)', me: ME, twin, buckets, steps, remote, removes, holders, state, plan };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.remote.find((r) => r.name === 'own bucket handed back')?.applied !== false) bad.push('media-holders: an own bucket was taken back');
  return bad;
}
