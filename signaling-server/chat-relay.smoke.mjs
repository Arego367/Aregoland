// 3425 (step a) — the live chat relay for a 1:1 line without WebRTC.
//
// `chat_relay` carries a sealed frame from one side of a pair room to the other
// side's online lines and keeps nothing. This run holds:
//
//   1. forwarded to the online peer, rebuilt with its room, and the sender is
//      told `handedOver: true` (with its own `ack` back);
//   2. (none — a second line of the same identity evicts the first from the
//      pair room, 654; the own-identity filter is a guard only);
//   3. dropped when the peer is absent — `no_peer`, and a peer joining later
//      gets nothing (no queue, no retry);
//   4. a frame above the bound is refused whole (`too_large`, `max_bytes`), the
//      peer gets nothing;
//   5. a pump is cut by the per-line rate limit (`rate_limit`);
//   6. a blocked pair hands over nothing (`no_peer`, like offline);
//   7. not a pair room (inbox) → `not_pair_room`;
//   8. nothing kept: the payload's marker stands nowhere in the database files.
//
// Run: node signaling-server/chat-relay.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('chat-relay-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const DB_FILES = [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm'];
for (const p of DB_FILES) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

const subtle = globalThis.crypto.subtle;
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ok: ${msg}`); else { failed++; console.error(`  FAIL: ${msg}`); } };
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const pairRoom = (x, y) => [x, y].sort().join(':');

const lines = [];
async function line() {
  const ws = new WebSocket(WS_URL);
  lines.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch {} });
  const wait = async (pred, ms = 2000, from = 0) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const f = frames.slice(from).find(pred);
      if (f) return f;
      await settle(20);
    }
    return null;
  };
  return { ws, frames, wait, send: (m) => ws.send(JSON.stringify(m)), close: () => { try { ws.close(); } catch {} } };
}
async function joined(ident, roomId) {
  const l = await line();
  l.send({ type: 'join', roomId, mux: true, ...(await lineProof(l.ws, ident, 'join')) });
  const r = await l.wait((m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === roomId);
  if (r?.type !== 'joined') throw new Error(`join ${roomId} failed: ${JSON.stringify(r)}`);
  return l;
}
async function relay(l, roomId, payload, ack) {
  const from = l.frames.length;
  l.send({ type: 'chat_relay', room: roomId, payload, ack });
  return l.wait((m) => m.type === 'chat_relay_result' && m.ack === ack, 2000, from);
}
const relayedTo = (l, marker) => l.frames.filter((f) => f.type === 'chat_relay' && String(f.payload).includes(marker));

const a = await makeIdentity();
const b = await makeIdentity();
const ROOM = pairRoom(a.id, b.id);
const MARK = `KEEPNOTHING${Date.now()}`;

const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverErr = [];
server.stderr?.on('data', (d) => serverErr.push(String(d)));

try {
  const end = Date.now() + 15_000;
  for (;;) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
    if (Date.now() > end) throw new Error(`server not ready\n${serverErr.join('')}`);
    await settle(100);
  }
  for (const ident of [a, b]) { const ws = await online(TEST_PORT, ident); try { ws.close(); } catch {} }

  console.log('1. forwarded to the online peer');
  let la = await joined(a, ROOM);
  const lb = await joined(b, ROOM);
  const r1 = await relay(la, ROOM, `sealed-${MARK}-1`, 'm1');
  ok(r1?.handedOver === true && !r1.reason, `sender told handed over (${JSON.stringify(r1)})`);
  const got = await lb.wait((f) => f.type === 'chat_relay');
  ok(got?.payload === `sealed-${MARK}-1` && got.room === ROOM, 'peer got the payload with its room');
  ok(got && Object.keys(got).sort().join(',') === 'payload,room,type', 'only type/room/payload ride along (no ack, no extras)');
  ok(relayedTo(la, MARK).length === 0, 'sender gets no copy of its own frame');
  const r1b = await relay(lb, ROOM, `sealed-${MARK}-back`, 'm1b');
  ok(r1b?.handedOver === true && relayedTo(la, `${MARK}-back`).length === 1, 'other direction too');

  lb.close();
  console.log('3. dropped when the peer is absent, nothing kept');
  await settle();
  const r3 = await relay(la, ROOM, `sealed-${MARK}-3`, 'm3');
  ok(r3?.handedOver === false && r3.reason === 'no_peer', `absent peer → no_peer (${JSON.stringify(r3)})`);
  const lb2 = await joined(b, ROOM);
  await settle(600);
  ok(relayedTo(lb2, MARK).length === 0, 'peer joining later gets nothing (no queue, no retry)');

  console.log('4. oversize refused whole');
  const big = 'x'.repeat(70 * 1024);
  const r4 = await relay(la, ROOM, big, 'm4');
  ok(r4?.handedOver === false && r4.reason === 'too_large' && r4.max_bytes === 64 * 1024, `too_large (${JSON.stringify({ ...r4 })})`);
  await settle();
  ok(!lb2.frames.some((f) => f.type === 'chat_relay' && f.payload === big), 'peer got nothing of it');

  console.log('5. rate limit per line');
  const lr = await joined(a, ROOM);
  const from = lr.frames.length;
  for (let i = 0; i < 80; i++) lr.send({ type: 'chat_relay', room: ROOM, payload: `p${i}`, ack: `r${i}` });
  await lr.wait((m) => m.type === 'chat_relay_result' && m.ack === 'r79', 3000, from);
  const results = lr.frames.slice(from).filter((m) => m.type === 'chat_relay_result');
  const limited = results.filter((m) => m.reason === 'rate_limit').length;
  ok(results.length === 80 && limited > 0 && limited < 80, `80 frames at once → ${limited} cut by rate_limit`);
  lr.close();
  await settle();
  la = await joined(a, ROOM); // the burst line replaced it (654)

  console.log('6. blocked pair hands over nothing');
  const ts = Date.now();
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, b.priv,
    new TextEncoder().encode(`contact-ban-set|${b.id}|${a.id}|${ts}`));
  const ban = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': b.id },
    body: JSON.stringify({ target_id: a.id, signature: Buffer.from(sig).toString('base64'), timestamp: ts, blocker_public_key_jwk: b.jwk }),
  });
  ok(ban.status === 200, `ban set (${ban.status})`);
  const r6 = await relay(la, ROOM, `sealed-${MARK}-6`, 'm6');
  ok(r6?.handedOver === false && r6.reason === 'no_peer', `blocked → no_peer (${JSON.stringify(r6)})`);
  await settle();
  ok(relayedTo(lb2, `${MARK}-6`).length === 0, 'blocked peer got nothing');

  console.log('7. not a pair room');
  const inbox = `inbox:${b.id}`;
  la.send({ type: 'join', roomId: inbox, mux: true, ...(await lineProof(la.ws, a, 'join')) });
  await la.wait((m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === inbox);
  const r7 = await relay(la, inbox, `sealed-${MARK}-7`, 'm7');
  ok(r7?.handedOver === false && r7.reason === 'not_pair_room', `inbox → not_pair_room (${JSON.stringify(r7)})`);

  console.log('8. nothing kept in the database');
  for (const l of [la, lb2]) l.close();
  await settle(500);
  const kept = DB_FILES.filter((p) => existsSync(p) && readFileSync(p).includes(MARK));
  ok(kept.length === 0, `marker in no database file (${kept.join(', ') || 'none'})`);
} catch (err) {
  failed++;
  console.error('  FAIL:', err?.message || err);
} finally {
  for (const ws of lines) { try { ws.close(); } catch {} }
  server.kill('SIGTERM');
  await settle(300);
  for (const p of DB_FILES) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks green');
process.exit(failed ? 1 : 0);
