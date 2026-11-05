// 4012ce — a posting block stops writing in a house chat, not reading.
//
// THE FINDING (tester 4012ce, 6:P27 run 2): a member under a soft block
// („Posten in diesem Haus") read nothing in the house's chats — no history,
// not even messages written after the block. The relay dropped EVERY frame
// the blocked member sent into a `space-chat:` room, the reader's history
// request (`space-chat-digest`) included, so nobody ever answered it with
// the missed messages. Card 6.65 / P36: a block blocks writing, not receiving.
//
// Checked:
//   S1  (anchor) before the block, the member's message reaches a reader.
//   S2  under the block, a message, its gossip copy, a backfill of messages and
//       file bytes reach nobody, and the sender is told `soft_block_blocked`.
//   S3  under the block, the reader's asks still go through: the history
//       digest, the backfill end marker and the file request.
//   S4  a ban still drops all of them, the asks included.
//
// Every absence has a fence instead of a clock: the reader's own line joins a
// throwaway room afterwards, and only what came before its `joined` counts.
//
// Run:  node signaling-server/soft-block-chat-reader.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { banInDb } from './test-space-ban.mjs';
import { gebundeneHausKennung, verankereHaus, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('soft-block-chat-reader.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}
function setup(cond, label) {
  expect(cond, `SETUP ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} fail (setup failed)`); process.exit(1); }
}

const founder = await makeIdentity();
const blocked = await makeIdentity();
const reader = await makeIdentity();
const all = [founder, blocked, reader];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries(all.map((x) => [x.id, 18])));

await import('./server.js');
const { openDb } = await import('./db.js');
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  setup(ready, 'the server listens');
}
const db = openDb(TEST_DB);
const HOUSE = gebundeneHausKennung(founder.id, '4012ce-haus');
const ROOM = `space-chat:${HOUSE}:ch-global-${HOUSE}`;
const keys = (w) => ({ privateKey: w.priv, publicKeyJwk: w.jwk });

for (const w of all) await online(TEST_PORT, w);
await verankereHaus(BASE, HOUSE, founder.id, keys(founder));
await publiziereAnwesenheitsListe(BASE, HOUSE, founder.id, keys(founder), [blocked.id, reader.id], []);

async function until(cond, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await new Promise((r) => setTimeout(r, 20)); }
  return cond();
}
let fenceNr = 0;
async function line(who) {
  const ws = new WebSocket(WS_URL);
  const l = { ws, inbox: [] };
  ws.on('message', (raw) => { try { l.inbox.push(JSON.parse(raw.toString())); } catch {} });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  ws.send(JSON.stringify({ type: 'auth', ...(await lineProof(ws, who, 'auth')) }));
  setup(await until(() => l.inbox.some((m) => m.type === 'auth_ok')), `auth_ok for ${who.id.slice(0, 8)}`);
  return l;
}
async function join(l, roomId) {
  const from = l.inbox.length;
  l.ws.send(JSON.stringify({ type: 'join', roomId, mux: true }));
  return until(() => l.inbox.slice(from).some((m) => m.type === 'joined' && m.room === roomId));
}
/** What reached `l` since `from`, read once a fence on its own line stood. */
async function fence(l, from) {
  const z = `fence-4012ce-${++fenceNr}`;
  l.ws.send(JSON.stringify({ type: 'join', roomId: z, mux: true }));
  setup(await until(() => l.inbox.slice(from).some((m) => m.room === z && m.type === 'joined')), `fence ${z}`);
  return l.inbox.slice(from);
}
const frame = (type, id) => JSON.stringify({ _t: 'msg', room: ROOM, type, id, channelId: `ch-global-${HOUSE}` });

const b = await line(blocked);
const r = await line(reader);
setup(await join(b, ROOM) && await join(r, ROOM), 'blocked member and reader sit in the house chat');

// ── S1 ──
{
  const from = r.inbox.length;
  b.ws.send(frame('space-chat-msg', 's1-msg'));
  expect(await until(() => r.inbox.slice(from).some((m) => m.id === 's1-msg')), 'S1 before the block the member\'s message reaches the reader');
}

const now = new Date();
db.run(`INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
        VALUES (?, ?, 'space-post', ?, '', ?, ?, ?, 'active')`,
  ['block-4012ce', blocked.id, HOUSE, founder.id, now.toISOString(), new Date(now.getTime() + 86_400_000).toISOString()]);

const POSTS = ['space-chat-msg', 'space-chat-gossip', 'space-chat-backfill', 'space-chat-file-chunk'];
const ASKS = ['space-chat-digest', 'space-chat-backfill-end', 'space-chat-file-want'];

// ── S2 + S3 ──
{
  const fromR = r.inbox.length;
  const fromB = b.inbox.length;
  for (const t of [...POSTS, ...ASKS]) b.ws.send(frame(t, `s-${t}`));
  const got = await fence(r, fromR);
  for (const t of POSTS) expect(!got.some((m) => m.id === `s-${t}`), `S2 under the block \`${t}\` reaches nobody`);
  expect(b.inbox.slice(fromB).some((m) => m.type === 'soft_block_blocked'), 'S2 the sender is told `soft_block_blocked`');
  for (const t of ASKS) expect(got.some((m) => m.id === `s-${t}`), `S3 under the block the reader's \`${t}\` still goes through`);
}

// ── S4 ──
{
  banInDb(db, { id: 'ban-4012ce', spaceId: HOUSE, deviceId: blocked.id });
  const fromR = r.inbox.length;
  for (const t of ASKS) b.ws.send(frame(t, `ban-${t}`));
  const got = await fence(r, fromR);
  for (const t of ASKS) expect(!got.some((m) => m.id === `ban-${t}`), `S4 a ban drops \`${t}\` too`);
}

console.log(`\n${ok} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
