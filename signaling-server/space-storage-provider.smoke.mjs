// Smoke-Test für Aufgabe 1217e — Storage-Adapter-Foundation (Card 6.73 Sub e).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft die /space-storage-provider-Endpoints + die Provider-Auflösung:
//   1) GET ohne Eintrag → effective.source === 'default' und provider === 'aregoland-hetzner'
//      (server-interner Default, seit 1227b nicht mehr in accepted_providers gelistet)
//   2) PUT mit unbekanntem Provider → 400 / provider_not_accepted
//   3) PUT mit 'aregoland-hetzner' → seit 1227b 400 / provider_not_accepted
//      (Endkunden-Auswahl abgelehnt; Adapter bleibt server-intern aktiv).
//      Test setzt danach 'custom-s3' als Haus-Binding für die Folge-Schritte.
//   4) GET mit Raum-ID ohne Override → effective.source === 'space' (fällt auf Haus zurück)
//   5) PUT mit Raum-Override → GET mit Raum-ID liefert effective.source === 'explicit'
//   6) DELETE Raum-Override → GET fällt wieder auf Haus zurück
//   7) DELETE Haus-Binding → GET fällt auf default zurück
//   8) Content-Type-Check auf allen Antworten → application/json
//
// Lauf: `node signaling-server/space-storage-provider.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-storage-provider-smoke.db';
const TEST_PORT = '33731';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

async function run() {
  await waitForReady();

  const SPACE = 'smoke_storage_space';
  const ROOM = 'smoke_storage_room';
  const ADMIN = 'aregoland:smoke-admin';

  // 1) GET ohne Eintrag → default
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}`);
    assertJsonContentType(res, 'GET 1');
    assertEq(res.status, 200, 'GET 1 status');
    const data = await res.json();
    assertEq(data.binding, null, 'GET 1 binding null');
    assertEq(data.effective.source, 'default', 'GET 1 effective.source');
    assertEq(data.effective.provider, 'aregoland-hetzner', 'GET 1 effective.provider');
    assertTrue(Array.isArray(data.accepted_providers), 'GET 1 accepted_providers list');
    // 1227b: aregoland-hetzner bleibt server-interner Default (effective),
    // ist aber nicht mehr in accepted_providers (Endkunden-Sicht).
    assertTrue(!data.accepted_providers.includes('aregoland-hetzner'), 'GET 1 hetzner NOT in accepted');
    assertTrue(data.accepted_providers.includes('custom-s3'), 'GET 1 custom-s3 in accepted');
  }
  console.log('  ✓ Default-Fallback ohne Eintrag (1227b: hetzner internal-only)');

  // 2) PUT mit unbekanntem Provider → 400
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, provider: 'dropbox', updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'PUT bad provider');
    assertEq(res.status, 400, 'PUT bad provider status');
    const data = await res.json();
    assertEq(data.error, 'provider_not_accepted', 'PUT bad provider error');
  }
  console.log('  ✓ Unbekannter Provider wird abgewiesen');

  // 3a) PUT 'aregoland-hetzner' → seit 1227b 400 (Endkunden-Auswahl gesperrt)
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, provider: 'aregoland-hetzner', updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'PUT haus hetzner-rejected');
    assertEq(res.status, 400, 'PUT haus hetzner-rejected status');
    const data = await res.json();
    assertEq(data.error, 'provider_not_accepted', 'PUT haus hetzner-rejected error');
  }
  console.log('  ✓ 1227b: aregoland-hetzner aus Endkunden-Auswahl abgewiesen');

  // 3b) PUT 'custom-s3' (mit leerer Config = Null-Adapter, reicht für Auth-Pfad-Test)
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'PUT haus');
    assertEq(res.status, 200, 'PUT haus status');
    const data = await res.json();
    assertEq(data.ok, true, 'PUT haus ok');
    assertEq(data.provider, 'custom-s3', 'PUT haus provider');
  }
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}`);
    const data = await res.json();
    assertEq(data.binding?.provider, 'custom-s3', 'GET 3 binding.provider');
    assertEq(data.effective.source, 'explicit', 'GET 3 effective.source');
    assertEq(data.binding?.updated_by, ADMIN, 'GET 3 updated_by');
  }
  console.log('  ✓ Haus-Binding (custom-s3) gesetzt und abrufbar');

  // 4) GET mit Raum-ID ohne Override → fällt auf Haus zurück
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}&room_id=${ROOM}`);
    const data = await res.json();
    assertEq(data.binding, null, 'GET 4 binding null (kein Raum-Override)');
    assertEq(data.effective.source, 'space', 'GET 4 effective.source = space');
    assertEq(data.effective.provider, 'custom-s3', 'GET 4 effective.provider');
  }
  console.log('  ✓ Raum-Anfrage fällt auf Haus-Eintrag zurück');

  // 5) PUT Raum-Override
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, room_id: ROOM, provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertEq(res.status, 200, 'PUT raum status');
  }
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}&room_id=${ROOM}`);
    const data = await res.json();
    assertEq(data.binding?.provider, 'custom-s3', 'GET 5 raum binding');
    assertEq(data.effective.source, 'explicit', 'GET 5 effective.source = explicit');
  }
  console.log('  ✓ Raum-Override gesetzt');

  // 6) DELETE Raum-Override → fällt auf Haus zurück
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, room_id: ROOM, updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'DELETE raum');
    assertEq(res.status, 200, 'DELETE raum status');
  }
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}&room_id=${ROOM}`);
    const data = await res.json();
    assertEq(data.binding, null, 'GET 6 binding null (override entfernt)');
    assertEq(data.effective.source, 'space', 'GET 6 fällt auf Haus zurück');
  }
  console.log('  ✓ Raum-Override entfernt');

  // 7) DELETE Haus → Default
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, updated_by: ADMIN }),
    });
    assertEq(res.status, 200, 'DELETE haus status');
  }
  {
    const res = await fetch(`${BASE}/space-storage-provider?space_id=${SPACE}`);
    const data = await res.json();
    assertEq(data.binding, null, 'GET 7 binding null');
    assertEq(data.effective.source, 'default', 'GET 7 source = default');
  }
  console.log('  ✓ Haus-Binding entfernt — fällt auf Default');

  // 8) PUT ohne space_id → 400
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'PUT no space');
    assertEq(res.status, 400, 'PUT no space status');
  }
  console.log('  ✓ PUT ohne space_id wird abgewiesen');
}

let failed = false;
try {
  await run();
  console.log('\nAlle Checks erfolgreich.');
} catch (err) {
  failed = true;
  console.error('\nFAIL:', err.message);
  if (childOutput.length) {
    process.stderr.write('--- server output ---\n');
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
