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
//   9) 266b Notriegel: Schreib-Endpoints (PUT/DELETE) verlangen Header +
//      Gründer-Signatur und sind auf den Haus-Gründer beschränkt:
//      - ohne Header → 401, ohne Signatur → 401
//      - Nicht-Gründer (gültige Signatur) → 403 not_space_founder
//
// Lauf: `node signaling-server/space-storage-provider.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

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

const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

// Identitäts-Helfer (gespiegelt aus space-cloud.smoke.mjs) — die ID ist der
// Fingerabdruck des Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad
// greift und der Schlüssel im user_directory landet (verifyEcdsaSignature).
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Server zertifiziert nur die volle 96-Bit-ID (12 Byte, 2-Byte-Gruppen).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
// 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung offen.
// Der Server prüft signierte HTTP-Anfragen (PUT/DELETE) gegen den LIVE im
// WS-Login bewiesenen, nur im Arbeitsspeicher an die offene Verbindung
// gebundenen Schlüssel — der Socket muss bis zum Test-Ende offen bleiben.
const sockets = [];
async function registerUserPubkey(id) {
  sockets.push(await online(TEST_PORT, { id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey }));
}
// Registriert `space_id` mit `founder` als Gründer (public_spaces) — die Quelle,
// die getSpaceFounderId für die 266b-Gründer-Sperre liest.
async function registerSpaceFounder(spaceId, founder) {
  const ts = Date.now();
  const sig = await signCanonical(founder.privateKey, `register-space|${spaceId}|${founder.deviceId}|${ts}`);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: spaceId, name: 'Smoke Storage Haus', gruender_id: founder.deviceId,
      signature: sig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
  if (res.status !== 200) throw new Error(`registerSpaceFounder failed: ${res.status} ${await res.text()}`);
}
// Signierte Schreib-Helfer für die 266b-Auth (Header + Gründer-Signatur).
async function putBinding(ident, fields) {
  const ts = Date.now();
  const roomId = fields.room_id || '';
  const provider = String(fields.provider || '');
  const canonical = `space-storage-provider-set|${fields.space_id}|${roomId}|${ident.deviceId}|${provider}|${ts}`;
  const sig = await signCanonical(ident.privateKey, canonical);
  return fetch(`${BASE}/space-storage-provider`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': ident.deviceId },
    body: JSON.stringify({ ...fields, room_id: roomId, updated_by: ident.deviceId, signature: sig, timestamp: ts }),
  });
}
async function deleteBinding(ident, spaceId, roomId = '') {
  const ts = Date.now();
  const canonical = `space-storage-provider-delete|${spaceId}|${roomId}|${ident.deviceId}|${ts}`;
  const sig = await signCanonical(ident.privateKey, canonical);
  return fetch(`${BASE}/space-storage-provider`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': ident.deviceId },
    body: JSON.stringify({ space_id: spaceId, room_id: roomId, updated_by: ident.deviceId, signature: sig, timestamp: ts }),
  });
}

async function run() {
  await waitForReady();

  const SPACE = 'smoke_storage_space';
  const ROOM = 'smoke_storage_room';
  const founder = await generateIdentity();
  const outsider = await generateIdentity();
  await registerUserPubkey(founder);
  await registerUserPubkey(outsider);
  await registerSpaceFounder(SPACE, founder);
  const ADMIN = founder.deviceId;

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
    const res = await putBinding(founder, { space_id: SPACE, provider: 'dropbox' });
    assertJsonContentType(res, 'PUT bad provider');
    assertEq(res.status, 400, 'PUT bad provider status');
    const data = await res.json();
    assertEq(data.error, 'provider_not_accepted', 'PUT bad provider error');
  }
  console.log('  ✓ Unbekannter Provider wird abgewiesen');

  // 3a) PUT 'aregoland-hetzner' → seit 1227b 400 (Endkunden-Auswahl gesperrt)
  {
    const res = await putBinding(founder, { space_id: SPACE, provider: 'aregoland-hetzner' });
    assertJsonContentType(res, 'PUT haus hetzner-rejected');
    assertEq(res.status, 400, 'PUT haus hetzner-rejected status');
    const data = await res.json();
    assertEq(data.error, 'provider_not_accepted', 'PUT haus hetzner-rejected error');
  }
  console.log('  ✓ 1227b: aregoland-hetzner aus Endkunden-Auswahl abgewiesen');

  // 3b) PUT 'custom-s3' (mit leerer Config = Null-Adapter, reicht für Auth-Pfad-Test)
  {
    const res = await putBinding(founder, { space_id: SPACE, provider: 'custom-s3', config: {} });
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
    const res = await putBinding(founder, { space_id: SPACE, room_id: ROOM, provider: 'custom-s3', config: {} });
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
    const res = await deleteBinding(founder, SPACE, ROOM);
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
    const res = await deleteBinding(founder, SPACE);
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
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': ADMIN },
      body: JSON.stringify({ provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertJsonContentType(res, 'PUT no space');
    assertEq(res.status, 400, 'PUT no space status');
  }
  console.log('  ✓ PUT ohne space_id wird abgewiesen');

  // 9) 266b Notriegel: Auth-Pflicht + Gründer-Sperre
  // 9a) PUT ohne Header → 401
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ space_id: SPACE, provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertEq(res.status, 401, 'PUT no header status');
    assertEq((await res.json()).error, 'device_id_header_required', 'PUT no header error');
  }
  // 9b) PUT ohne Signatur → 401
  {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': ADMIN },
      body: JSON.stringify({ space_id: SPACE, provider: 'custom-s3', config: {}, updated_by: ADMIN }),
    });
    assertEq(res.status, 401, 'PUT no sig status');
    assertEq((await res.json()).error, 'signature_required', 'PUT no sig error');
  }
  // 9c) PUT durch Nicht-Gründer (gültige Signatur, aber nicht der Gründer) → 403
  {
    const res = await putBinding(outsider, { space_id: SPACE, provider: 'custom-s3', config: {} });
    assertEq(res.status, 403, 'PUT outsider status');
    assertEq((await res.json()).error, 'not_space_founder', 'PUT outsider error');
  }
  // 9d) DELETE durch Nicht-Gründer → 403
  {
    const res = await deleteBinding(outsider, SPACE);
    assertEq(res.status, 403, 'DELETE outsider status');
    assertEq((await res.json()).error, 'not_space_founder', 'DELETE outsider error');
  }
  console.log('  ✓ 266b: Schreib-Endpoints verlangen Header + Gründer-Signatur, Nicht-Gründer 403');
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
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
