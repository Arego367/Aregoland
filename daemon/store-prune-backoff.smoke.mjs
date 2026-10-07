// Guard for the daemon's log retention and reconnect backoff (task 2912x,
// landed with 2912bw; review 3006a).
//
// store.js: until 2912x nothing ever left the `messages` table — every frame,
// every call SDP/ICE, with its payload — and a long-running house node filled
// its disk. Now rows older than maxAgeMs go, and above maxRows the oldest;
// pruned once at open and every 500 inserts. The dedicated tables keep their
// latest state and are not touched. upsertMlsGroupState keeps an unknown
// epoch as null (not 0) and stores an object blob as JSON (String(obj) wrote
// "[object Object]" and the group state was lost).
//
// ws-client.js: before 2912x a revoked node hammered the server every 5 s,
// forever. Now the delay doubles from reconnectDelayMs up to 5 min, resets
// after node_auth_ok; after node_auth_error it waits at least 5 min, doubling
// per refusal in a row up to 1 h. A close of an older socket schedules
// nothing (its successor already runs). The server's `pong` never reaches the
// handler stack, and a missing pong tears a half-open line down.
//
// Checks:
//   1. Defaults: 7 days, 50 000 rows.
//   2. Prune at open drops rows past the age.
//   3. pruneMessages() drops past the row cap, keeps the newest, returns the count.
//   4. Auto-prune on the 500th insert, not before.
//   5. sender_keys / room_state survive a prune, however old.
//   6. upsertMlsGroupState: unknown epoch → null, object blob → JSON.
//   7. Backoff doubles from the base and caps at 5 min.
//   8. node_auth_ok resets the backoff to the base.
//   9. node_auth_error: 5 min, 10, 20, 40, then capped at 60 min; auth_ok resets.
//  10. A stale socket's close schedules nothing; stop() schedules nothing.
//  11. Invalid reconnectDelayMs falls back to 5 s.
//  12. pong is not dispatched; other frames are.
//  13. Heartbeat: ping sent, a missing pong terminates the socket, a frame in
//      time cancels the pong timer.
//
// Runs as:  node daemon/store-prune-backoff.smoke.mjs   (from the repo root)

import { mkdirSync, rmSync } from 'fs';
import { openDaemonStore, MESSAGE_MAX_AGE_MS, MESSAGE_MAX_ROWS } from './store.js';
import { createWsClient } from './ws-client.js';
import { loadOrCreateIdentity } from './identity.js';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

let passed = 0;
let failed = 0;
function ok(cond, msg, extra = '') {
  if (cond) { passed++; console.log(`  ok   ${msg}`); }
  else { failed++; console.error(`  FAIL ${msg}${extra !== '' ? `\n       ${extra}` : ''}`); }
}

const BASE_DIR = smokeDbPath('daemon-store-prune-backoff');
try { rmSync(BASE_DIR, { recursive: true, force: true }); } catch {}
mkdirSync(BASE_DIR, { recursive: true });
let dirN = 0;
const freshDir = () => { const d = `${BASE_DIR}/s${++dirN}`; mkdirSync(d, { recursive: true }); return d; };

const ago = (ms) => new Date(Date.now() - ms).toISOString();
function insertRaw(store, receivedAt, room = 'r') {
  store.db.prepare(`INSERT INTO messages (room, sender, type, payload, received_at) VALUES (?, 's', 't', '{}', ?)`)
    .run(room, receivedAt);
}

try {
  // ── Store ─────────────────────────────────────────────────────────────────
  console.log('1. defaults');
  ok(MESSAGE_MAX_AGE_MS === 7 * 24 * 60 * 60 * 1000, '1a max age is 7 days', MESSAGE_MAX_AGE_MS);
  ok(MESSAGE_MAX_ROWS === 50_000, '1b row cap is 50 000', MESSAGE_MAX_ROWS);

  console.log('2. prune at open');
  {
    const dir = freshDir();
    let s = openDaemonStore(dir);
    insertRaw(s, ago(8 * 24 * 3600_000));
    insertRaw(s, ago(8 * 24 * 3600_000));
    insertRaw(s, ago(3600_000));
    ok(s.countMessages() === 3, '2a three rows written');
    s.close();
    s = openDaemonStore(dir);
    ok(s.countMessages() === 1, '2b reopening drops the two rows older than 7 days', s.countMessages());
    s.close();
  }

  console.log('3. row cap');
  {
    const s = openDaemonStore(freshDir(), { maxRows: 10 });
    for (let i = 0; i < 25; i++) insertRaw(s, ago(1000), `room${i}`);
    const removed = s.pruneMessages();
    ok(removed === 15, '3a 15 rows removed', removed);
    ok(s.countMessages() === 10, '3b 10 rows left', s.countMessages());
    const rooms = s.db.prepare(`SELECT room FROM messages ORDER BY id`).all().map((r) => r.room);
    ok(rooms[0] === 'room15' && rooms[9] === 'room24', '3c the newest ten are kept', rooms.join(','));
    ok(s.pruneMessages() === 0, '3d a second prune removes nothing');
    s.close();
  }
  {
    const s = openDaemonStore(freshDir(), { maxAgeMs: 60_000 });
    insertRaw(s, ago(120_000));
    insertRaw(s, ago(1_000));
    ok(s.pruneMessages() === 1 && s.countMessages() === 1, '3e custom maxAgeMs drops only the old row');
    s.close();
  }

  console.log('4. auto-prune every 500 inserts');
  {
    const s = openDaemonStore(freshDir(), { maxRows: 100 });
    for (let i = 0; i < 499; i++) s.appendMessage({ room: 'r', sender: 'a', type: 't', payload: { i } });
    ok(s.countMessages() === 499, '4a 499 inserts: no prune yet', s.countMessages());
    s.appendMessage({ room: 'r', sender: 'a', type: 't', payload: { i: 499 } });
    ok(s.countMessages() === 100, '4b the 500th insert prunes to the cap', s.countMessages());
    const last = JSON.parse(s.db.prepare(`SELECT payload FROM messages ORDER BY id DESC LIMIT 1`).get().payload);
    ok(last.i === 499, '4c the newest row survives');
    s.close();
  }

  console.log('5. dedicated tables untouched');
  {
    const s = openDaemonStore(freshDir(), { maxAgeMs: 1, maxRows: 0 });
    s.upsertSenderKey('r', 'alice', 'default', { k: 1 });
    s.upsertRoomState('r', 'call', { roster: [] });
    s.db.prepare(`UPDATE sender_keys SET received_at = ?`).run(ago(365 * 24 * 3600_000));
    s.db.prepare(`UPDATE room_state SET updated_at = ?`).run(ago(365 * 24 * 3600_000));
    insertRaw(s, ago(10_000));
    s.pruneMessages();
    ok(s.countMessages() === 0, '5a messages emptied');
    ok(s.db.prepare(`SELECT COUNT(*) c FROM sender_keys`).get().c === 1, '5b sender_keys kept');
    ok(s.getRoomState('r', 'call') !== null, '5c room_state kept');
    s.close();
  }

  console.log('6. upsertMlsGroupState');
  {
    const s = openDaemonStore(freshDir());
    const row = (room) => s.db.prepare(`SELECT epoch, group_blob FROM mls_group_state WHERE room = ?`).get(room);
    s.upsertMlsGroupState('a', undefined, 'blob');
    ok(row('a').epoch === null, '6a undefined epoch stored as null', row('a').epoch);
    s.upsertMlsGroupState('b', 'abc', 'blob');
    ok(row('b').epoch === null, '6b non-numeric epoch stored as null', row('b').epoch);
    s.upsertMlsGroupState('c', '7', { tree: [1, 2] });
    ok(row('c').epoch === 7, '6c numeric epoch kept', row('c').epoch);
    ok(row('c').group_blob === '{"tree":[1,2]}', '6d object blob stored as JSON', row('c').group_blob);
    s.upsertMlsGroupState('c', 0, 'plain');
    ok(row('c').epoch === 0 && row('c').group_blob === 'plain', '6e epoch 0 and string blob kept as given');
    s.close();
  }

  // ── ws-client backoff with fake timers and a fake WebSocket ───────────────
  const realTimers = {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
  };
  const realWebSocket = globalThis.WebSocket;
  let timers = [];
  let sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url; this.readyState = 0; this.listeners = {}; this.sent = []; this.closed = 0;
      sockets.push(this);
    }
    addEventListener(t, cb) { (this.listeners[t] ??= []).push(cb); }
    fire(t, ev = {}) { for (const cb of this.listeners[t] ?? []) cb(ev); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.closed++; }
  }
  const fakeTimer = (kind) => (fn, delay) => { const t = { kind, fn, delay, cancelled: false }; timers.push(t); return t; };
  const cancel = (t) => { if (t && typeof t === 'object') t.cancelled = true; };
  function installFakes() {
    globalThis.setTimeout = fakeTimer('timeout');
    globalThis.setInterval = fakeTimer('interval');
    globalThis.clearTimeout = cancel;
    globalThis.clearInterval = cancel;
    globalThis.WebSocket = FakeSocket;
  }
  function restore() {
    Object.assign(globalThis, realTimers);
    globalThis.WebSocket = realWebSocket;
  }
  const pendingReconnects = () => timers.filter((t) => t.kind === 'timeout' && !t.cancelled && t.delay >= 1000);
  /** Close the current socket and return the reconnect delay it scheduled. */
  function dropAndRead() {
    const before = timers.length;
    sockets.at(-1).fire('close', { code: 1006, reason: '' });
    const fresh = timers.slice(before).filter((t) => t.kind === 'timeout');
    if (fresh.length !== 1) return `scheduled ${fresh.length}`;
    fresh[0].cancelled = true;
    fresh[0].fn(); // the reconnect fires: a new socket is opened
    return fresh[0].delay;
  }
  const message = (obj) => sockets.at(-1).fire('message', { data: JSON.stringify(obj) });

  const identity = await loadOrCreateIdentity(freshDir());
  const dispatched = [];
  const makeClient = (reconnectDelayMs) => createWsClient({
    wsUrl: 'ws://127.0.0.1:1/ws',
    identity,
    pairing: { node_id: 'node-1', scoped_rooms: [] },
    handlers: { dispatch: async (msg) => { dispatched.push(msg); } },
    reconnectDelayMs,
    log: () => {},
  });

  installFakes();
  try {
    console.log('7. exponential backoff');
    {
      timers = []; sockets = [];
      const c = makeClient(1000);
      c.start();
      ok(sockets.length === 1, '7a start opens one socket');
      const delays = [];
      for (let i = 0; i < 11; i++) delays.push(dropAndRead());
      const want = [1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000, 300000];
      ok(JSON.stringify(delays) === JSON.stringify(want), '7b doubles from 1 s, capped at 5 min', JSON.stringify(delays));

      console.log('8. reset after node_auth_ok');
      message({ type: 'node_auth_ok', node_id: 'node-1', space_id: 'sp' });
      ok(dropAndRead() === 1000, '8a back to the base after node_auth_ok');
      ok(dropAndRead() === 2000, '8b and doubling again from there');

      console.log('9. node_auth_error');
      const authDelays = [];
      for (let i = 0; i < 6; i++) {
        const s = sockets.at(-1);
        message({ type: 'node_auth_error', error: 'revoked' });
        if (i === 0) ok(s.closed === 1, '9a the refused socket is closed');
        authDelays.push(dropAndRead());
      }
      const wantAuth = [300000, 600000, 1200000, 2400000, 3600000, 3600000];
      ok(JSON.stringify(authDelays) === JSON.stringify(wantAuth), '9b 5, 10, 20, 40 min, then capped at 60', JSON.stringify(authDelays));
      message({ type: 'node_auth_ok', node_id: 'node-1', space_id: 'sp' });
      ok(dropAndRead() === 1000, '9c node_auth_ok clears the refusal count');

      console.log('10. stale socket and stop');
      const older = sockets.at(-1);
      dropAndRead(); // older closed, a successor is running
      const before = timers.length;
      older.fire('close', { code: 1006, reason: '' });
      ok(timers.length === before, '10a a second close of the older socket schedules nothing', timers.length - before);
      c.stop();
      ok(pendingReconnects().length === 0, '10b stop leaves no reconnect pending');
      const t2 = timers.length;
      sockets.at(-1).fire('close', { code: 1000, reason: '' });
      ok(timers.length === t2, '10c a close after stop schedules nothing');
    }

    console.log('11. invalid base delay');
    for (const bad of [NaN, 0, -5, undefined]) {
      timers = []; sockets = [];
      const c = makeClient(bad);
      c.start();
      ok(dropAndRead() === 5000, `11 reconnectDelayMs ${bad} falls back to 5 s`);
      c.stop();
    }

    console.log('12. pong is not dispatched');
    {
      timers = []; sockets = [];
      const c = makeClient(1000);
      c.start();
      dispatched.length = 0;
      message({ type: 'pong' });
      message({ type: 'space_call_sdp', room: 'r' });
      await new Promise((r) => realTimers.setTimeout(r, 10));
      ok(dispatched.length === 1 && dispatched[0].type === 'space_call_sdp', '12a only the real frame reaches the handlers', JSON.stringify(dispatched));
      c.stop();
    }

    console.log('13. heartbeat');
    {
      timers = []; sockets = [];
      const c = makeClient(1000);
      c.start();
      const s = sockets.at(-1);
      s.readyState = 1;
      s.fire('open');
      await new Promise((r) => realTimers.setTimeout(r, 50));
      ok(s.sent.some((m) => m.type === 'node_auth'), '13a node_auth sent on open');
      const beat = timers.find((t) => t.kind === 'interval' && !t.cancelled);
      ok(beat && beat.delay === 30_000, '13b heartbeat every 30 s', beat?.delay);
      beat.fn();
      ok(s.sent.some((m) => m.type === 'ping'), '13c ping sent');
      const pong = timers.find((t) => t.kind === 'timeout' && t.delay === 15_000 && !t.cancelled);
      ok(!!pong, '13d pong timer of 15 s armed');
      message({ type: 'pong' });
      ok(pong?.cancelled === true, '13e a frame in time cancels the pong timer');
      beat.fn();
      const pong2 = timers.find((t) => t.kind === 'timeout' && t.delay === 15_000 && !t.cancelled);
      const closedBefore = s.closed;
      pong2.fn();
      ok(s.closed === closedBefore + 1, '13f no pong in time: the socket is torn down');
      c.stop();
    }
  } finally {
    restore();
  }
} catch (err) {
  failed++;
  console.error(`  FAIL threw: ${err.stack || err}`);
} finally {
  try { rmSync(BASE_DIR, { recursive: true, force: true }); } catch {}
}

console.log(`\nstore-prune-backoff: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
