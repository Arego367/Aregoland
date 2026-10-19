// 3301ab — a 12–17 child's separated profiles never stand in the guardian's
// `linked_children` (CEO answer 3301ab): the guardian sees the account and its
// real devices, never which profiles exist. The guardian's rules still apply to
// the profile row on the server (it keeps `guardian_1`).
//
//   1. The profile row carries the guardian (rules apply) — the anchor: without
//      it the filter below would be measured on nothing.
//   2. /whoami of the guardian lists the child, not the profile.
//   3. `auth_ok` of the guardian's line lists the child, not the profile.
//
// Runs as:  node signaling-server/profile-guardian-list.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signChildLink, whoamiOwnerRequest, signIdentitySeparate, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('profile-guardian-list-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

const guardian = await makeIdentity();
const child = await makeIdentity();
const profile = await makeIdentity();
const EUDI_G = 'eudi-3301ab-guardian';
const EUDI_C = 'eudi-3301ab-child';

const out = [];
const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [child.id]: 12 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (b) => out.push(b.toString()));
server.stderr.on('data', (b) => out.push(b.toString()));

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const row = (id) => {
  const s = new Database(TEST_DB);
  try { return s.prepare('SELECT guardian_1 AS g1, fsk_stufe AS fsk FROM user_auth WHERE device_id = ?').get(id) ?? null; } finally { s.close(); }
};

try {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  ok((await post('/identity/link', await signIdentityLink(guardian, EUDI_G))).status === 200, 'setup: guardian linked');
  ok((await post('/identity/link', await signIdentityLink(child, EUDI_C))).status === 200, 'setup: child linked');
  const childLine = await online(TEST_PORT, child, { fsk: 12 });
  const guardianLine0 = await online(TEST_PORT, guardian, { fsk: 18 });
  ok((await post('/child-link', await signChildLink(child, guardian))).status === 200, 'setup: guardian takes the child');
  const sep = await post('/identity/separate', await signIdentitySeparate(child, EUDI_C, 'create', profile));
  ok(sep.status === 200, `setup: the child (12) makes a separated profile (${sep.status} ${JSON.stringify(sep.json)})`);
  await new Promise((r) => setTimeout(r, 300));

  // 1.
  ok(row(profile.id)?.g1 === guardian.id, '1: the profile row keeps the guardian (rules apply on the server)');

  // 2.
  const init = await whoamiOwnerRequest(guardian);
  const who = await (await fetch(`${BASE}/whoami/${encodeURIComponent(guardian.id)}`, init)).json();
  const whoIds = (who.linked_children ?? []).map((c) => c.child_id);
  ok(whoIds.includes(child.id), '2: /whoami lists the child');
  ok(!whoIds.includes(profile.id), '2: /whoami does not list the profile');

  // 3.
  let authOk = null;
  const guardianLine = await online(TEST_PORT, guardian, { fsk: 18, onAuthOk: (m) => { authOk = m; } });
  const authIds = (authOk?.linked_children ?? []).map((c) => c.child_id);
  ok(authIds.includes(child.id), '3: auth_ok lists the child');
  ok(!authIds.includes(profile.id), '3: auth_ok does not list the profile');
  for (const ws of [childLine, guardianLine0, guardianLine]) { try { ws.close(); } catch {} }
} catch (err) {
  failed++;
  console.error('✗ run broke:', err);
  console.error(out.join('').slice(-3000));
} finally {
  server.kill('SIGKILL');
}
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
