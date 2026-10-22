// 3510k — the node keeps a house's sealed channel posts and answers a member's
// catch-up question with what it misses (chat-catchup.js, card 6.73).
//
// Through the daemon's real dispatch (handlers.js) on a real store:
//  * posts from `space-chat-msg`, `-gossip` and a peer's `-backfill` are kept
//    per channel room, once per id, and not in the log as well; a post naming
//    another channel than its room, or without id/time, is not kept;
//  * a digest with a `have` list gets exactly the missing posts as
//    `node_backfill`, then the verdict; `wantFrom` bounds it; past 50 the
//    verdict says more; a digest on the old form gets the posts after its mark
//    and no verdict; the same asker within the cooldown gets nothing;
//  * past CHAT_POSTS_PER_ROOM the oldest posts go.
//
// 3510df: the posts lie in the house's S3 (house-store.js) — here an in-memory
// bucket with the same four calls; the store itself is house-store.smoke.mjs.
//
// Run: `node daemon/chat-catchup.smoke.mjs`.

import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { openDaemonStore, CHAT_POSTS_PER_ROOM } from './store.js';
import { createHandlers } from './handlers.js';
import { haveFingerprint, ASK_COOLDOWN_MS } from './chat-catchup.js';
import { createHouseStore } from './house-store.js';
import { loadOrCreateIdentity } from './identity.js';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const dir = mkdtempSync(join(tmpdir(), 'chat-catchup-'));
const store = openDaemonStore(dir);
const identity = await loadOrCreateIdentity(dir);
/** The house's bucket as the store sees it — in memory, the same four calls. */
const bucket = new Map();
const objects = {
  put: async (k, b) => { bucket.set(k, Buffer.from(b)); },
  get: async (k) => bucket.get(k) ?? null,
  delete: async (k) => { bucket.delete(k); },
  list: async (prefix) => [...bucket.keys()].filter((k) => k.startsWith(prefix)),
};
const NODE = 'node-CATCHUPCATCHUP01';
const HOUSE = 'haus-1';
const house = await createHouseStore({ objects, identity, nodeId: NODE, spaceId: HOUSE });
const posts = house.posts;
const handlers = createHandlers({ store, storage: null, log: () => {}, posts });
const RAUM = 'space-chat:haus-1:kanal-1';
const ANDERER = 'space-chat:haus-1:kanal-2';
const list = async (room) => {
  const out = [];
  for (const m of await posts.meta(room)) out.push({ ...m, wire: await posts.wire(room, m.id) });
  return out;
};

const post = (n, channelId = 'kanal-1') => ({
  id: `p-${String(n).padStart(4, '0')}`,
  timestamp: new Date(Date.UTC(2026, 9, 21, 10, 0, n)).toISOString(),
  channelId, authorId: 'AC-AUTOR', enc: { iv: 'aXY=', ct: `c2Vh${n}` },
});
const ask = async (fields) => {
  const out = [];
  await handlers.dispatch({ type: 'space-chat-digest', room: RAUM, channelId: 'kanal-1', ...fields }, (f) => out.push(f));
  return out;
};
let asker = 0;
const nextAsker = () => `AC-FRAGT-${++asker}`;

try {
  console.log('── keeping ──');
  const logBefore = store.countMessages();
  for (let n = 1; n <= 10; n++) await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: post(n) });
  await handlers.dispatch({ type: 'space-chat-gossip', room: RAUM, msg: post(11), hopCount: 1 });
  await handlers.dispatch({ type: 'space-chat-backfill', room: RAUM, channelId: 'kanal-1', targetId: 'AC-X', messages: [post(12), post(3)] });
  await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: { ...post(1), enc: { iv: 'b3RoZXI=', ct: 'bmV1' } } });
  expect((await list(RAUM)).length === 12, 'posts from msg, gossip and a peer backfill are kept, each id once');
  expect((await list(RAUM))[0].wire === JSON.stringify(post(1)), 'the first copy of an id stays, untouched');
  expect(store.countMessages() === logBefore, 'and none of them goes into the log as well');

  await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: post(50, 'kanal-2') });
  await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: { ...post(51), id: '' } });
  await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: { ...post(52), timestamp: 7 } });
  await handlers.dispatch({ type: 'space-chat-msg', msg: post(53) });
  expect((await list(RAUM)).length === 12 && (await list(ANDERER)).length === 0,
    'a post naming another channel than its room, one without id or time, a frame without room → not kept');

  console.log('\n── answering ──');
  const all = await list(RAUM);
  const have = all.filter((p, i) => i % 2 === 0).map((p) => haveFingerprint(p.id)).join('');
  let out = await ask({ requesterId: nextAsker(), have, wantFrom: null });
  const sentIds = out.filter((f) => f.messages).map((f) => f.messages[0].id);
  expect(JSON.stringify(sentIds) === JSON.stringify(all.filter((p, i) => i % 2 === 1).map((p) => p.id)),
    'with a have list: exactly the missing posts, oldest first, one per frame');
  expect(out.every((f) => f.type === 'node_backfill' && f.room === RAUM && f.targetId === `AC-FRAGT-${asker}`),
    'as node_backfill to the asker, in the asked room');
  expect(JSON.stringify(out.find((f) => f.messages).messages[0]) === all[1].wire, 'the post goes out as it was received');
  expect(out.at(-1).end === true && out.at(-1).more === false, 'then the verdict: nothing more');

  out = await ask({ requesterId: nextAsker(), have: '', wantFrom: all[8].ts });
  expect(out.filter((f) => f.messages).length === 4, 'wantFrom bounds the answer to the posts from that time on');

  const again = `AC-FRAGT-${asker}`;
  out = await ask({ requesterId: again, have: '', wantFrom: null });
  expect(out.length === 0, `the same asker within ${ASK_COOLDOWN_MS} ms gets nothing`);

  out = await ask({ requesterId: nextAsker(), lastMessageTimestamp: all[9].ts });
  expect(out.length === 2 && out.every((f) => f.messages), 'the old form (no have): the posts after the mark, and no verdict');

  out = await ask({ requesterId: '', have: '' });
  expect(out.length === 0, 'a digest without asker gets nothing');

  for (let n = 100; n < 160; n++) await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: post(n) });
  out = await ask({ requesterId: nextAsker(), have: '' });
  expect(out.filter((f) => f.messages).length === 50 && out.at(-1).more === true,
    'past 50: the newest 50 go, and the verdict says there is more');

  console.log('\n── the cap ──');
  for (let n = 1000; n < 1000 + CHAT_POSTS_PER_ROOM; n++) {
    await posts.put(ANDERER, `q-${n}`, new Date(Date.UTC(2026, 9, 21, 12, 0, 0, n)).toISOString(), '{}');
  }
  await posts.put(ANDERER, 'q-neu', '2026-10-22T00:00:00.000Z', '{}');
  const left = await posts.meta(ANDERER);
  expect(left.length === CHAT_POSTS_PER_ROOM && left[0].id === 'q-1001' && left.at(-1).id === 'q-neu',
    `past ${CHAT_POSTS_PER_ROOM} posts of a room the oldest goes`);
  expect(await posts.wire(ANDERER, 'q-1000') === null, 'the dropped post is gone from the bucket');

} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
