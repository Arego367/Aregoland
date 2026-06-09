// Smoke-Test für Aufgabe 182k (Weg C, Teil 1) — Server-seitige Kanal-Zustell-
// Trennung. Audit 6.4 (Kanal-Rollen-Matrix): die Lese-Trennung war nur Anzeige-
// + Schlüssel-Ebene; der Server leitete Kanal-Verkehr blind weiter. Jetzt
// veröffentlicht der Gründer pro beschränktem Kanal die Lese-Allowlist
// (POST /space-channel-acl, gründer-signiert), und der Server gated damit das
// Sender-Key-Relay (POST /space-sender-key-share) gegen die Allowlist:
// keine Rolle → keine Daten. Globale/öffentliche bzw. nicht publizierte Kanäle
// bleiben offen (fail-open — die kryptografische Garantie liefert Weg A/182i).
//
// Lauf: `node signaling-server/space-channel-acl.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-channel-acl-smoke.db';
const TEST_PORT = '33761';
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

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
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

// MUSS bit-identisch zu canonicalAclsHash (server.js) und canonicalAclsHashHex
// (spaces-api.ts) sein.
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function publishAcl(spaceId, founder, acls, version, { signer, claimId } = {}) {
  const ts = Date.now();
  const gruenderId = claimId ?? founder.deviceId;
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${gruenderId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical((signer ?? founder).privateKey, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruenderId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

function senderKeyShare(targetId, spaceId, channelId) {
  return fetch(`${BASE}/space-sender-key-share`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target_user_id: targetId,
      payload: { sender_device_id: 'AC-FFFF-FFFFFFFF', channel_id: channelId, space_id: spaceId, signal_message: { type: 3, body: 'x' } },
    }),
  });
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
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

  const sockets = [];
  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const founder = await generateIdentity();
    const mallory = await generateIdentity();

    // 374: Der Gründer signiert HTTP-Anfragen (subscription + ACL-Publish). Der
    // Server prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer
    // online bringen. Mallory (Angreifer) bleibt OFFLINE, damit seine gefälschte
    // Signatur weiter scheitert (invalid_signature).
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));
    const reader = 'AC-1111-11111111';   // darf den Kanal lesen
    const guest = 'AC-2222-22222222';    // darf NICHT lesen
    const spaceId = 'space-smoke-182k';
    const restrictedCh = 'ch-mod-board';
    const JSON_H = { 'Content-Type': 'application/json' };

    // Founder-Anker anlegen (Trial-Abo) — sonst kennt der Server den Gründer nicht.
    await check('setup: subscription init (Founder-Anker) → 200', async () => {
      const ts = Date.now();
      const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    const acls = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId, reader] }];

    // ── Publish-Auth ──────────────────────────────────────────────────────────

    await check('publish: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.deviceId, acls, version: 1 }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('publish: Nicht-Gründer (Mallory signiert sich selbst) → 403', async () => {
      // Mallory behauptet, der Gründer zu sein — Signatur über founder-id mit
      // Mallorys Key. Founder-Anker greift VOR der Signatur: 403 nicht der Gründer.
      const res = await publishAcl(spaceId, mallory, acls, 5, { signer: mallory, claimId: mallory.deviceId });
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'nicht der Gründer', 'error');
    });

    await check('publish: fremde Signatur über Gründer-ID → 401 invalid_signature', async () => {
      const res = await publishAcl(spaceId, founder, acls, 5, { signer: mallory });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('publish: manipulierte acls (Hash bricht) → 401 invalid_signature', async () => {
      // Über die Original-acls signieren, dann den Body mit fremder Allowlist
      // austauschen — der Hash in der kanonischen Zeichenkette passt nicht mehr.
      const ts = Date.now();
      const aclsHash = await canonicalAclsHashHex(acls);
      const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|6|${aclsHash}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const tampered = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId, reader, guest] }];
      const res = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.deviceId, version: 6, timestamp: ts, acls: tampered, signature, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('publish: gültiger Gründer-Nachweis → 200', async () => {
      const res = await publishAcl(spaceId, founder, acls, 10);
      assertEq(res.status, 200, 'status');
      assertEq(res.headers.get('content-type')?.includes('application/json'), true, 'content-type json');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      assertEq(data.channels, 1, 'channels');
    });

    await check('publish: veraltete Version → 409 stale_version', async () => {
      const res = await publishAcl(spaceId, founder, acls, 9);
      assertEq(res.status, 409, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'stale_version', 'error');
    });

    // ── Sender-Key-Relay-Gate gegen die publizierte Allowlist ──────────────────

    await check('relay: Key an Lese-berechtigten Empfänger → 200', async () => {
      const res = await senderKeyShare(reader, spaceId, restrictedCh);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('relay: Key an NICHT-berechtigten Gast → 403 channel_access_denied', async () => {
      const res = await senderKeyShare(guest, spaceId, restrictedCh);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'channel_access_denied', 'error');
    });

    await check('relay: Kanal ohne Allowlist (global/unpubliziert) → offen (200)', async () => {
      const res = await senderKeyShare(guest, spaceId, 'ch-global-news');
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('relay: anderer Space (kein Eintrag) → offen (200)', async () => {
      const res = await senderKeyShare(guest, 'space-other', restrictedCh);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    // ── Rechte-Entzug: Gast war drin, fällt raus → wird gesperrt ───────────────

    await check('publish: Allowlist verengt (reader raus) → 200', async () => {
      const narrowed = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId] }];
      const res = await publishAcl(spaceId, founder, narrowed, 20);
      assertEq(res.status, 200, 'status');
    });

    await check('relay: vormaliger Leser jetzt gesperrt → 403', async () => {
      const res = await senderKeyShare(reader, spaceId, restrictedCh);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'channel_access_denied', 'error');
    });

    // ── Kanal aus ACL entfernt → fällt offen (fail-open) ───────────────────────

    await check('publish: leere ACL (Kanal entfernt) → 200', async () => {
      const res = await publishAcl(spaceId, founder, [], 30);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).channels, 0, 'channels');
    });

    await check('relay: entfernter Kanal jetzt offen → 200', async () => {
      const res = await senderKeyShare(guest, spaceId, restrictedCh);
      assertEq(res.status, 200, 'status');
    });
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
