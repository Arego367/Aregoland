// 4009bc — what a NOT-NEWER house sync may bring of the posts, and when a
// device shows its own posts to a sender that lacks them
// (`src/app/lib/space-posts-stale.ts`, card 6 6.23).
//
//   1 a post this device never held comes in
//   2 a post this device deleted does not come back
//   3 likes and comments join a held post
//   4 a held post's own fields stay — a stale copy never reverts an edit
//   5 nothing new: nothing grew
//   6 my post a newer sync lacks is named; another's, a held one, a deleted one is not
//
// The rules run in the core (`core/src/cards/house/sync/merges.rs`); this
// drives the adapter over the real core.
//
// MUTANT (tests/mutants/tests/space-posts-stale.smoke.mjs.patch): the adapter
// hands the core the incoming posts as already held → ✗ 1, ✗ 2.
//
// Lauf: npx tsx tests/space-posts-stale.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const { postsGainedFromStaleSync, ownPostsMissingIn } = await import('../src/app/lib/space-posts-stale.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

const post = (id, o = {}) => ({ id, authorId: 'founder', authorName: 'A', authorRole: 'founder', title: id, text: '', badge: 'news', pinned: false, public: true, upvotes: [], comments: [], createdAt: '2026-11-28T10:00:00.000Z', ...o });
const held = [post('p1', { title: 'Neu bearbeitet', upvotes: ['x'] })];

const g1 = postsGainedFromStaleSync(held, [post('pB', { authorId: 'member', createdAt: '2026-11-28T11:00:00.000Z' })], undefined);
ok(`1 a post never held comes in (${g1.added}, ${g1.posts.map((p) => p.id)})`, g1.grew && g1.added.join() === 'pB' && g1.posts.some((p) => p.id === 'pB') && g1.posts.some((p) => p.id === 'p1'));

const g2 = postsGainedFromStaleSync(held, [post('pGone')], ['pGone']);
ok(`2 a deleted post does not come back (${g2.posts.map((p) => p.id)})`, !g2.grew && !g2.posts.some((p) => p.id === 'pGone'));

const comment = { id: 'c1', authorId: 'member', text: 'hi', createdAt: '2026-11-28T12:00:00.000Z' };
const g3 = postsGainedFromStaleSync(held, [post('p1', { title: 'Alt', upvotes: ['member'], comments: [comment] })], undefined);
const p1 = g3.posts.find((p) => p.id === 'p1');
ok(`3 likes and comments join (${p1?.upvotes}, ${p1?.comments?.length})`, g3.grew && p1.upvotes.includes('x') && p1.upvotes.includes('member') && p1.comments.length === 1);
ok(`4 the held fields stay (${p1?.title})`, p1.title === 'Neu bearbeitet');

const g5 = postsGainedFromStaleSync(held, [post('p1', { title: 'Alt', upvotes: ['x'] })], undefined);
ok('5 nothing new: nothing grew', !g5.grew && g5.added.length === 0);

const mine = [post('m1', { authorId: 'me' }), post('m2', { authorId: 'me' }), post('m3', { authorId: 'me' }), post('o1', { authorId: 'other' })];
const missing = ownPostsMissingIn(mine, [post('m2')], 'me', ['m3']);
ok(`6 my missing post named (${missing})`, missing.join() === 'm1' && ownPostsMissingIn(mine, [], undefined, undefined).length === 0);

console.log(failed ? `\n${failed} failed` : '\nspace-posts-stale: all green');
process.exit(failed ? 1 : 0);
