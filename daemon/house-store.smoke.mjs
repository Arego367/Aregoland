// 3510df — the house's data lies in the house's S3, sealed (house-store.js,
// card 6.73; Aras 3510t: no house data on the node's own disk).
//
// Through the daemon's real dispatch (handlers.js) and catch-up, on an
// in-memory bucket with the same four calls as the S3 adapter (`s3Objects`):
//  * posts go to the bucket, nothing of them on the node's disk;
//  * no house, channel or post id in an object key, no post content or name
//    in an object;
//  * after a restart the node reads them back from the bucket;
//  * without the node key nothing in the bucket opens;
//  * what an older node kept on its disk moves to the bucket once, then
//    leaves the disk; without a bucket the node keeps and answers nothing;
//  * over S3 a missing object reads as none.
//
// Run: `node daemon/house-store.smoke.mjs`.

import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { openDaemonStore } from './store.js';
import { createHandlers } from './handlers.js';
import { createHouseStore, s3Objects } from './house-store.js';
import { loadOrCreateIdentity } from './identity.js';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const dir = mkdtempSync(join(tmpdir(), 'house-store-'));
const store = openDaemonStore(dir);
const identity = await loadOrCreateIdentity(dir);
const bucket = new Map();
const objects = {
  put: async (k, b) => { bucket.set(k, Buffer.from(b)); },
  get: async (k) => bucket.get(k) ?? null,
  delete: async (k) => { bucket.delete(k); },
  list: async (prefix) => [...bucket.keys()].filter((k) => k.startsWith(prefix)),
};
const NODE = 'node-HOUSESTORE00001';
const HOUSE = 'haus-1';
const RAUM = 'space-chat:haus-1:kanal-1';
const house = await createHouseStore({ objects, identity, nodeId: NODE, spaceId: HOUSE });
const posts = house.posts;
const handlers = createHandlers({ store, storage: null, log: () => {}, posts });
const post = (n) => ({
  id: `p-${String(n).padStart(4, '0')}`,
  timestamp: new Date(Date.UTC(2026, 9, 21, 10, 0, n)).toISOString(),
  channelId: 'kanal-1', authorId: 'AC-AUTOR', enc: { iv: 'aXY=', ct: `c2Vh${n}` },
});

try {
  console.log('── posts in the bucket ──');
  for (let n = 1; n <= 5; n++) await handlers.dispatch({ type: 'space-chat-msg', room: RAUM, msg: post(n) });
  const asked = [];
  await handlers.dispatch({ type: 'space-chat-digest', room: RAUM, channelId: 'kanal-1', requesterId: 'AC-FRAGT-1', have: '' }, (f) => asked.push(f));
  expect((await posts.meta(RAUM)).length === 5 && asked.filter((f) => f.messages).length === 5, 'posts are kept and a catch-up is answered from the bucket');
  console.log('\n── sealed ──');
  expect(store.allChatPosts().length === 0, 'nothing of it on the node\'s disk');
  const keys = [...bucket.keys()];
  const blob = [...bucket.values()].map((b) => b.toString('latin1')).join('');
  expect(keys.every((k) => k.startsWith('aregoland-node/') && !k.includes(HOUSE) && !k.includes('kanal-1') && !k.includes('p-0001')),
    'no house, channel or post id in an object key');
  expect(!blob.includes('c2Vh1') && !blob.includes('AC-AUTOR') && !blob.includes('kanal-1'), 'no post content and no name in an object');
  const reopened = await createHouseStore({ objects, identity, nodeId: NODE, spaceId: HOUSE });
  expect((await reopened.posts.meta(RAUM)).length === (await posts.meta(RAUM)).length
    && await reopened.posts.wire(RAUM, 'p-0002') === JSON.stringify(post(2)), 'after a restart the node reads them back from the bucket');
  const otherDir = mkdtempSync(join(tmpdir(), 'chat-catchup-other-'));
  const stranger = await createHouseStore({ objects, identity: await loadOrCreateIdentity(otherDir), nodeId: NODE, spaceId: HOUSE });
  expect((await stranger.posts.meta(RAUM)).length === 0 && await stranger.posts.wire(RAUM, 'p-0002') === null, 'without the node key nothing in the bucket opens');
  rmSync(otherDir, { recursive: true, force: true });

  console.log('\n── the move from disk, and no bucket ──');
  store.db.prepare(`INSERT INTO chat_posts (room, msg_id, ts, wire, received_at) VALUES (?, ?, ?, ?, ?)`)
    .run('space-chat:haus-1:kanal-3', 'alt-1', '2026-10-20T10:00:00.000Z', '{"id":"alt-1"}', new Date().toISOString());
  const moved = await house.moveFromDisk(store);
  expect(moved === 1 && store.allChatPosts().length === 0 && await posts.wire('space-chat:haus-1:kanal-3', 'alt-1') === '{"id":"alt-1"}',
    'a post an older node kept on its disk moves to the bucket once and leaves the disk');
  const bare = createHandlers({ store, storage: null, log: () => {} });
  await bare.dispatch({ type: 'space-chat-msg', room: RAUM, msg: post(900) });
  const askedBare = [];
  await bare.dispatch({ type: 'space-chat-digest', room: RAUM, channelId: 'kanal-1', requesterId: 'AC-NEU-1', have: '' }, (f) => askedBare.push(f));
  expect(store.allChatPosts().length === 0 && askedBare.length === 0, 'without a bucket the node keeps nothing and answers nothing');
  const fake = s3Objects({ getObject: async () => { const e = new Error('nf'); e.status = 404; throw e; }, deleteObject: async () => { const e = new Error('nf'); e.status = 404; throw e; } });
  expect(await fake.get('x') === null && (await fake.delete('x'), true), 'over S3: a missing object reads as none, deleting one is no error');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
