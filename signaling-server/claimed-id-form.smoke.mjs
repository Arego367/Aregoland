// Smoke test for cover sheet 1426 — a claimed identifier has the form of one,
// or it does not land in a table.
//
// A signature proves WHO sends an identifier, not what it looks like. Every
// write below is signed by its real owner and still carries a KZ marker as its
// identifier: the owner proof alone let such an identifier into the table, and
// from there into every place that prints it — the UID line of the calendar
// feed, the public house page, an issue body (S13, S17). Each run goes through
// the endpoint itself, never straight into the table.
//
// Checked:
//   House     POST /spaces: a marker id of a house the server already knows
//             → 400 space_id_form, no row; the app's
//             bound form → 200, and its heartbeat → 200; an older house in the
//             base-36 form the app made before → 200.
//   Device    WS auth: a marker id → auth_error id_form, no `user_auth` row; a
//             real id → auth_ok; a row that is already there in another form
//             keeps its heartbeat. POST /soft-block and POST /contact-ban: a
//             marker as the blocked id → 400; a real id → 200.
//   Content   calendar-broadcast, downloads-broadcast, push/reminders: an entry
//             with a marker id is left out, the rest lands — and the ICS feed
//             that goes out to foreign calendar programs carries no marker.
//
// Run: `node signaling-server/claimed-id-form.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { gebundeneHausKennung, saeAnkerZeile, signiere } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('claimed-id-form-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

const MARKER = '<!-- al-id:AL-FREMD -->';

const founder = await makeIdentity();
const other = await makeIdentity();
const BOUND_SPACE = gebundeneHausKennung(founder.id, 'smoke-1426');
// An older house: the form the app made before space-id.ts, known to the
// server through its anchor row (seeded — no endpoint makes this form any more).
const OLD_SPACE = 'space-mu7ekzxz';
// A row from before the check, in no device form (two such rows exist live).
const OLD_DEVICE_ROW = 'AL-PROBE9999';
// A marker id the server already knows as a house of this founder — standing
// for one that came in through another door. For an UNKNOWN id the bind check
// answers 403 anyway; a KNOWN one skips that check, and there the form is the
// only thing left between the marker and the directory.
const MARKED_SPACE = `space-x${MARKER}`;

saeAnkerZeile(TEST_DB, OLD_SPACE, founder.id);
saeAnkerZeile(TEST_DB, MARKED_SPACE, founder.id);

const readDb = () => new Database(TEST_DB, { readonly: true, fileMustExist: true });
function rowCount(sql, params) {
  const db = readDb();
  try { return db.prepare(sql).get(...params).n; } finally { db.close(); }
}

async function postJson(path, body, headers = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function registerSpace(spaceId) {
  const ts = Date.now();
  const signature = await signiere(founder.priv, `register-space|${spaceId}|${founder.id}|${ts}`);
  return postJson('/spaces', {
    space_id: spaceId, name: 'Kennungs-Haus', gruender_id: founder.id,
    signature, timestamp: ts, gruender_public_key_jwk: founder.jwk,
  });
}

/** WS auth with `deviceId` and no proof; resolves with the first answer. */
function wsAuth(deviceId) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
    const t = setTimeout(() => { ws.terminate(); res({ type: 'timeout' }); }, 3000);
    ws.once('error', rej);
    ws.once('open', () => ws.send(JSON.stringify({ type: 'auth', deviceId })));
    ws.on('message', (m) => {
      let msg; try { msg = JSON.parse(m.toString()); } catch { return; }
      if (msg.type !== 'auth_ok' && msg.type !== 'auth_error') return;
      clearTimeout(t); ws.close(); res(msg);
    });
  });
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      // Only a founder with FSK 16 or more publishes a house.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.id]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    // Signed HTTP writes are checked against the key proven live on the socket.
    sockets.push(await online(TEST_PORT, founder));
    sockets.push(await online(TEST_PORT, other));

    // ── House ──────────────────────────────────────────────────────────────
    await check('House: signed marker id of a known house → 400 space_id_form, no row', async () => {
      const { status, json } = await registerSpace(MARKED_SPACE);
      assertEq(status, 400, 'status');
      assertEq(json.error, 'space_id_form', 'error');
      assertEq(rowCount('SELECT COUNT(*) n FROM public_spaces WHERE space_id = ?', [MARKED_SPACE]), 0, 'rows');
    });

    await check('House: an id that is not a string → 400 space_id_form', async () => {
      const ts = Date.now();
      const { status, json } = await postJson('/spaces', {
        space_id: ['space-abc'], name: 'x', gruender_id: founder.id, signature: 'x', timestamp: ts,
      });
      assertEq(status, 400, 'status');
      assertEq(json.error, 'space_id_form', 'error');
    });

    await check('House: the app\'s bound id → 200, row there', async () => {
      const { status } = await registerSpace(BOUND_SPACE);
      assertEq(status, 200, 'status');
      assertEq(rowCount('SELECT COUNT(*) n FROM public_spaces WHERE space_id = ?', [BOUND_SPACE]), 1, 'rows');
    });

    await check('House: its heartbeat → 200', async () => {
      const { status } = await registerSpace(BOUND_SPACE);
      assertEq(status, 200, 'status');
    });

    await check('House: an older house in the base-36 form → 200', async () => {
      const { status } = await registerSpace(OLD_SPACE);
      assertEq(status, 200, 'status');
    });

    // ── Device ─────────────────────────────────────────────────────────────
    await check('Device: WS auth with a marker id → id_form, no user_auth row', async () => {
      const marked = `AC-${MARKER}`;
      const msg = await wsAuth(marked);
      assertEq(msg.type, 'auth_error', 'type');
      assertEq(msg.error, 'id_form', 'error');
      assertEq(rowCount('SELECT COUNT(*) n FROM user_auth WHERE device_id = ?', [marked]), 0, 'rows');
    });

    await check('Device: WS auth with a real id → auth_ok', async () => {
      const fresh = await makeIdentity();
      const msg = await wsAuth(fresh.id);
      assertEq(msg.type, 'auth_ok', 'type');
    });

    await check('Device: a row already there in another form keeps its heartbeat', async () => {
      const seed = new Database(TEST_DB);
      try {
        seed.prepare('INSERT INTO user_auth (device_id, letzter_heartbeat) VALUES (?, ?)')
          .run(OLD_DEVICE_ROW, '2026-01-01T00:00:00.000Z');
      } finally { seed.close(); }
      const msg = await wsAuth(OLD_DEVICE_ROW);
      assertEq(msg.type, 'auth_ok', 'type');
      const db = readDb();
      try {
        const hb = db.prepare('SELECT letzter_heartbeat h FROM user_auth WHERE device_id = ?').get(OLD_DEVICE_ROW).h;
        assertTrue(hb > '2026-01-01T00:00:00.000Z', `heartbeat moved (${hb})`);
      } finally { db.close(); }
    });

    async function softBlock(deviceId) {
      const ts = Date.now();
      const scope = 'space-post';
      const canonical = `soft-block-set:v2|${founder.id}|${deviceId}|${scope}|${BOUND_SPACE}|1||${ts}`; // 2957g: v2 only
      return postJson('/soft-block', {
        device_id: deviceId, scope, scope_target: BOUND_SPACE, reason: '', duration_days: 1,
        set_by: founder.id, signature: await signiere(founder.priv, canonical), timestamp: ts,
        set_by_public_key_jwk: founder.jwk,
      }, { 'x-aregoland-id': founder.id });
    }

    await check('Device: soft-block on a marker id → 400 device_id_form, no row', async () => {
      const marked = `AC-${MARKER}`;
      const { status, json } = await softBlock(marked);
      assertEq(status, 400, 'status');
      assertEq(json.error, 'device_id_form', 'error');
      assertEq(rowCount('SELECT COUNT(*) n FROM aregoland_soft_blocks WHERE device_id = ?', [marked]), 0, 'rows');
    });

    await check('Device: soft-block on a real id → 200', async () => {
      const { status } = await softBlock(other.id);
      assertEq(status, 200, 'status');
    });

    async function contactBan(targetId) {
      const ts = Date.now();
      return postJson('/contact-ban', {
        target_id: targetId, timestamp: ts, blocker_public_key_jwk: founder.jwk,
        signature: await signiere(founder.priv, `contact-ban-set|${founder.id}|${targetId}|${ts}`),
      }, { 'x-aregoland-id': founder.id });
    }

    await check('Device: contact-ban on a marker id → 400 target_id_form, no row', async () => {
      const marked = `AC-${MARKER}`;
      const { status, json } = await contactBan(marked);
      assertEq(status, 400, 'status');
      assertEq(json.error, 'target_id_form', 'error');
      assertEq(rowCount('SELECT COUNT(*) n FROM aregoland_contact_bans WHERE target_id = ?', [marked]), 0, 'rows');
    });

    await check('Device: contact-ban on a real id → 200', async () => {
      const { status } = await contactBan(other.id);
      assertEq(status, 200, 'status');
    });

    // ── Content ────────────────────────────────────────────────────────────
    const GOOD_POST = 'post-mufa0001';
    const NEW_POST = 'post-3f9a0c1e7b2d4a6598e1c0f2a4b6d8e0';
    await check('Content: calendar — the marker event is left out, the ICS feed carries no marker', async () => {
      const events = [
        { post_id: GOOD_POST, title: 'Sommerfest', event_date: '2026-07-01', public: true },
        { post_id: NEW_POST, title: 'Herbstfest', event_date: '2026-10-01', public: true },
        { post_id: `post-x${MARKER}`, title: 'Unterschoben', event_date: '2026-07-02', public: true },
      ];
      const eventsJson = JSON.stringify(events);
      const ts = Date.now();
      const push = await postJson(`/spaces/${encodeURIComponent(BOUND_SPACE)}/calendar-broadcast`, {
        events_json: eventsJson, sender_id: founder.id, timestamp: ts, public_key_jwk: founder.jwk,
        signature: await signiere(founder.priv, `calendar-broadcast|${BOUND_SPACE}|${founder.id}|${ts}|${eventsJson}`),
      });
      assertEq(push.status, 200, 'broadcast status');

      const ts2 = Date.now();
      const tok = await postJson(`/spaces/${encodeURIComponent(BOUND_SPACE)}/caldav-token`, {
        gruender_id: founder.id, timestamp: ts2, gruender_public_key_jwk: founder.jwk,
        signature: await signiere(founder.priv, `caldav-enable|${BOUND_SPACE}|${founder.id}|${ts2}|keep`),
      });
      assertEq(tok.status, 200, 'caldav-token status');
      const ics = await fetch(`${BASE}/spaces/${encodeURIComponent(BOUND_SPACE)}/calendar.ics?token=${tok.json.caldav_token}`);
      assertEq(ics.status, 200, 'ics status');
      // RFC 5545 folds long lines; a marker split over a fold is still a marker.
      const text = (await ics.text()).replace(/\r?\n[ \t]/g, '');
      assertTrue(text.includes(`UID:${GOOD_POST}@${BOUND_SPACE}.aregoland`), 'the real event is in the feed');
      assertTrue(text.includes(`UID:${NEW_POST}@${BOUND_SPACE}.aregoland`), 'the new-form event is in the feed');
      assertTrue(!text.includes('<!--') && !text.includes('AL-FREMD'), 'no marker in the feed');
    });

    await check('Content: downloads — the marker entry is left out, the real one lands', async () => {
      const good = 'scdl-0f8e2a5c-3b1d-4c7e-9a60-2d4b8f1e7c93';
      const entry = (entryId) => ({
        entry_id: entryId, title: 'Satzung', file_name: 'satzung.pdf', size_bytes: 10,
        content_hash: 'a'.repeat(64), public_url: null, seal_json: null,
      });
      const downloadsJson = JSON.stringify([entry(good), entry(`scdl-x${MARKER}`)]);
      const ts = Date.now();
      const { status } = await postJson(`/spaces/${encodeURIComponent(BOUND_SPACE)}/downloads-broadcast`, {
        downloads_json: downloadsJson, sender_id: founder.id, timestamp: ts, public_key_jwk: founder.jwk,
        signature: await signiere(founder.priv, `downloads-broadcast|${BOUND_SPACE}|${founder.id}|${ts}|${downloadsJson}`),
      });
      assertEq(status, 200, 'status');
      const db = readDb();
      try {
        const ids = db.prepare('SELECT entry_id FROM public_space_downloads WHERE space_id = ?').all(BOUND_SPACE).map((r) => r.entry_id);
        assertEq(JSON.stringify(ids), JSON.stringify([good]), 'stored entries');
      } finally { db.close(); }
    });

    await check('Content: reminders — the marker id is left out, the real one lands', async () => {
      const good = 'Mz3kQ9_vXb-1LcP0aW7nRt';
      const fireAt = Date.now() + 60 * 60 * 1000;
      const reminders = JSON.stringify([{ id: good, fireAt }, { id: `x${MARKER}`, fireAt }]);
      const timestamp = new Date().toISOString();
      const { status, json } = await postJson('/push/reminders', {
        device_id: founder.id, reminders, timestamp, sig_v: 2,
        signature: await signiere(founder.priv, `aregoland/push-reminders/v2|${founder.id}|${timestamp}|${reminders}`),
      });
      assertEq(status, 200, 'status');
      assertEq(json.count, 1, 'count');
      const db = readDb();
      try {
        const ids = db.prepare('SELECT reminder_id FROM reminder_schedule WHERE device_id = ?').all(founder.id).map((r) => r.reminder_id);
        assertEq(JSON.stringify(ids), JSON.stringify([good]), 'stored reminders');
      } finally { db.close(); }
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
