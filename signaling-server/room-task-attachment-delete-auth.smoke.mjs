// Smoke for 3475 — the platform bucket for room-task proofs and house images
// is gone (Aras, 20.10.2026: Aregoland stores nothing of houses).
//
// Before, /room-task-attachments/upload-url|download-url|delete minted presigned
// addresses into our bucket (1158e, 208c, 2945j, 3402) and kept the owner of
// every file in `room_task_attachment_owners`. Live had no bucket any more, so
// every call answered 500. Now:
//   R1  all three routes answer 410 `platform_storage_gone` — with or without
//       a session token, with any body — and never 500
//   R2  the owner table is dropped at start, and with it the uploader and
//       task-creator ids it still held from before
//
// Run: node signaling-server/room-task-attachment-delete-auth.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import Database from 'better-sqlite3';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('rta-gone-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// A database from before 3475: the owner table with one row.
{
  const seed = new Database(TEST_DB);
  seed.exec(`CREATE TABLE room_task_attachment_owners (s3_key TEXT PRIMARY KEY, uploader_id TEXT NOT NULL, created_at TEXT NOT NULL, creator_id TEXT DEFAULT NULL)`);
  seed.prepare(`INSERT INTO room_task_attachment_owners VALUES (?, ?, ?, ?)`)
    .run('room-task-attachments/haus-alt/att1', 'uploader-alt', new Date().toISOString(), 'creator-alt');
  seed.close();
}

const alice = await makeIdentity();
process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({ [alice.id]: 18 });

await import('./server.js');
const { openDb } = await import('./db.js');
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server not listening — smoke aborted.'); process.exit(1); }
}
const db = openDb(TEST_DB);

let token = null;
const leitung = await online(TEST_PORT, alice, { onAuthOk: (m) => { token = m.session_token; } });

// R1
for (const action of ['upload-url', 'download-url', 'delete']) {
  for (const withToken of [false, true]) {
    const headers = { ...JSON_H, 'X-Aregoland-Id': alice.id };
    if (withToken && token) headers['x-session-token'] = token;
    const r = await fetch(`${BASE}/room-task-attachments/${action}`, {
      method: 'POST', headers,
      body: JSON.stringify({ spaceId: 'haus-alt', attachmentId: 'att1', s3Key: 'room-task-attachments/haus-alt/att1' }),
    });
    let data = {};
    try { data = await r.json(); } catch {}
    expect(r.status === 410 && data.error === 'platform_storage_gone',
      `R1 ${action} ${withToken ? 'with' : 'without'} session token → 410 platform_storage_gone (HTTP ${r.status} ${data.error ?? ''})`);
  }
}
expect(!!token, 'R1 the session token was there for the token calls');

// R2
{
  const rows = db.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'room_task_attachment_owners'`);
  expect(!(rows.length && rows[0].values.length), 'R2 the owner table is dropped at start (its uploader and creator ids with it)');
}

try { leitung.close(); } catch {}
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
