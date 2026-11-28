/**
 * House posts on a not-newer sync (N2, 4009bc; card 6 6.23): what a sync
 * that is not newer than the held house may bring of its posts — posts this
 * device never held and did not delete, likes and comments that join a held
 * post, never a held post's own fields (`postsGainedFromStaleSync`) — and the
 * posts this device wrote that a newer sync lacks (`ownPostsMissingIn`),
 * written by the web's `space-posts-stale.ts` before it ran on the core.
 *
 * Each case: the op, its arguments as JSON text, its answer `ret` as JSON
 * text (or `throws <Name>`). Since 4009bc the two are adapters over the core
 * (`core/src/cards/house/sync/merges.rs`), so writing this file runs the
 * core — the committed file is the web's behaviour from before the switch
 * (`core/tests/vectors_house_posts_stale.rs`).
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('house-posts-stale-4009');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { postsGainedFromStaleSync, ownPostsMissingIn } = await import('../../../src/app/lib/space-posts-stale');
    const cases: Array<Record<string, unknown>> = [];
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const add = (name: string, op: string, args: unknown[], run: () => unknown) => {
      let ret: string | null;
      try { ret = J(run()); } catch (e) { ret = `throws ${(e as Error).name}`; }
      cases.push({ name, op, args: args.map((a) => J(a)), ret });
    };
    const post = (id: string, o: Record<string, unknown> = {}) => ({ id, authorId: 'founder', authorName: 'A', authorRole: 'founder', title: id, text: '', badge: 'news', pinned: false, public: true, upvotes: [], comments: [], createdAt: '2026-11-28T10:00:00.000Z', ...o });
    const c = (id: string, at: string, by = 'member') => ({ id, authorId: by, text: id, createdAt: at });
    const held = [post('p1', { title: 'Neu bearbeitet', upvotes: ['x'], comments: [c('c0', '2026-11-28T09:00:00.000Z', 'founder')] }), post('p2', { createdAt: '2026-11-27T10:00:00.000Z' })];
    const gain = (name: string, local: unknown, incoming: unknown, deleted: unknown) =>
      add(name, 'postsGainedFromStaleSync', [local, incoming, deleted], () => postsGainedFromStaleSync(local as never, incoming, deleted));
    gain('new post', held, [post('pB', { authorId: 'member', createdAt: '2026-11-28T11:00:00.000Z' })], undefined);
    gain('new post, older than the held', held, [post('pOld', { createdAt: '2026-11-01T00:00:00.000Z' })], undefined);
    gain('two new, one twice', held, [post('n1'), post('n2'), post('n1', { title: 'again' })], undefined);
    gain('deleted stays away', held, [post('pGone')], ['pGone']);
    gain('deleted record odd', held, [post('pGone')], { pGone: 1 });
    gain('likes and comments join', held, [post('p1', { title: 'Alt', text: 'alt', pinned: true, upvotes: ['member', 'x'], comments: [c('c1', '2026-11-28T12:00:00.000Z')] })], undefined);
    gain('a comment held twice', held, [post('p1', { comments: [c('c0', '2026-11-28T09:00:00.000Z', 'someone'), c('c2', '2026-11-28T08:00:00.000Z')] })], undefined);
    gain('held fields never change', held, [post('p1', { title: 'Alt', badge: 'event', public: false, eventDate: '2026-12-01' })], undefined);
    gain('nothing new', held, [post('p1', { upvotes: ['x'] }), post('p2')], undefined);
    gain('likes not a list', held, [post('p1', { upvotes: 'member', comments: { a: 1 } })], undefined);
    gain('incoming not a list', held, { p: 1 }, undefined);
    gain('incoming empty', held, [], undefined);
    gain('incoming junk rows', held, [null, 7, 'x', { id: 5 }, { title: 'no id' }, post('ok')], undefined);
    gain('nothing held', undefined, [post('a'), post('b', { createdAt: '2026-11-29T00:00:00.000Z' })], undefined);
    gain('held list empty, incoming empty', [], [], []);
    gain('held junk rows', [null, post('h1'), { id: 3 }], [post('h1', { upvotes: ['m'] }), post('n')], undefined);
    gain('rsvp of a held post stays', [post('e1', { badge: 'event', rsvp: { a: 'yes' } })], [post('e1', { badge: 'event', rsvp: { a: 'no', b: 'yes' }, upvotes: ['b'] })], undefined);
    gain('a stub of a held post', held, [{ id: 'p1', stub: true }], undefined);
    const miss = (name: string, local: unknown, incoming: unknown, me: unknown, deleted: unknown) =>
      add(name, 'ownPostsMissingIn', [local, incoming, me, deleted], () => ownPostsMissingIn(local as never, incoming, me as never, deleted));
    const mine = [post('m1', { authorId: 'me' }), post('m2', { authorId: 'me' }), post('m3', { authorId: 'me' }), post('o1', { authorId: 'other' })];
    miss('my missing post', mine, [post('m2')], 'me', ['m3']);
    miss('all there', mine, [post('m1'), post('m2'), post('m3')], 'me', undefined);
    miss('a stub counts as there', mine, [{ id: 'm1', stub: true }, post('m2'), post('m3')], 'me', undefined);
    miss('nobody', mine, [], undefined, undefined);
    miss('empty me', mine, [], '', undefined);
    miss('incoming not a list', mine, 'x', 'me', undefined);
    miss('nothing held', undefined, [], 'me', undefined);
    miss('held junk rows', [null, 5, { id: 7, authorId: 'me' }, post('m9', { authorId: 'me' })], [], 'me', undefined);
    miss('another author only', [post('o1', { authorId: 'other' })], [], 'me', undefined);
    return { note: 'House posts on a not-newer sync (4009bc): each case is one web function of space-posts-stale.ts with its arguments as JSON text (null = undefined) and its answer ret as JSON text.', cases };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return Array.isArray(doc.cases) && doc.cases.length >= 25 ? [] : ['house-posts-stale: fewer cases than written'];
}
