// Smoke-Test 350a — Web-Push (VAPID) Fundament.
//
// Prüft:
//   1. GET /push/vapid-public-key liefert einen base64url-Schlüssel.
//   2. POST /push/register mit provider 'webpush' + gültigem Abo → ok.
//   3. provider 'webpush' mit kaputtem Abo → 400 invalid_subscription.
//   4. unbekannter provider → 400 invalid_provider.
//   5. POST /push/wakeup an das Ziel → der Server verschlüsselt (RFC 8291) und
//      stellt an den (lokal gemockten) Push-Endpoint zu; Body trägt Content-
//      Encoding: aes128gcm + Authorization: vapid. Mock entschlüsselt und sieht
//      das Wecksignal {_t:'wakeup'} — kein Klartext-Inhalt.
//   6. kind 'revoke' (stiller Rückzugs-Weckruf) steht in der Whitelist und wird
//      durchgereicht — fiele er raus, weckte ein Rückzug als 'message' und das
//      Ziel meldete „Neue Nachricht" für eine gelöschte Sache.
//   7. Unbekannter kind fällt auf 'message' zurück (Whitelist wirkt).
//   8. Test-Benachrichtigung an das EIGENE Gerät: der Server quittiert sofort
//      (`scheduled`) und pusht erst nach der Wartezeit — mit Test-Markierung in
//      der Nutzlast.
//   9. Dieselbe Markierung an ein FREMDES Gerät wird ignoriert: normaler
//      Weckruf, sofort, ohne Marke. Sonst könnte jeder fremden Geräten
//      „Test"-Meldungen unterschieben oder verzögerte Weckrufe stellen.
//
// Lauf: node signaling-server/web-push-vapid.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createServer } from 'http';
import crypto from 'crypto';
import { webcrypto } from 'crypto';
import { makeIdentity, signDirectory, online } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-webpush-smoke.db';
const TEST_PORT = '33882';
const MOCK_PORT = 33883;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64urlDec(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }

// ── Client-Abo (UA-Keypair + auth secret) ────────────────────────────────────
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = crypto.randomBytes(16);

let received = null; // wird vom Mock-Endpoint befüllt
const mock = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    received = { headers: req.headers, body: Buffer.concat(chunks) };
    res.writeHead(201); res.end();
  });
});

// RFC 8291 Entschlüsselung (UA-Seite) — verifiziert den Server-Versand.
function decrypt(body) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const serverPub = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const shared = ua.computeSecret(serverPub);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), serverPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const enc = ciphertext.subarray(0, ciphertext.length - 16);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(tag);
  const out = Buffer.concat([d.update(enc), d.final()]);
  return out.subarray(0, out.length - 1).toString('utf8');
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stderr.on('data', (b) => process.env.DEBUG && console.error(b.toString()));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function registerWebPush(ident, subscription) {
  const token = JSON.stringify(subscription);
  const timestamp = new Date().toISOString();
  const signature = await sign(ident, ident.id + token + timestamp);
  return post('/push/register', { device_id: ident.id, token, provider: 'webpush', signature, timestamp });
}
async function wakeup(caller, targetId, kind, extra = {}) {
  const timestamp = new Date().toISOString();
  const signature = await sign(caller, caller.id + targetId + timestamp);
  // `kind`/`test`/`delay_ms` gehen NICHT in die Signatur ein (Routing-Tags wie callType).
  return post('/push/wakeup', { device_id: caller.id, target_device_id: targetId, signature, timestamp, ...(kind ? { kind } : {}), ...extra });
}
/** Wartet, bis der Mock etwas bekommen hat (oder die Frist abläuft). */
async function waitForPush(timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (received !== null) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

let failed = false;
let sockets = [];
try {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  await waitForReady();
  console.log('server ready');

  const alice = await makeIdentity();
  const bob = await makeIdentity();
  for (const u of [alice, bob]) {
    assertEq((await post('/directory', await signDirectory(u, { displayName: u.id }))).status, 200, `directory ${u.id}`);
  }
  // 374: Der Server prüft signierte HTTP-Anfragen gegen den live im WS-Login
  // bewiesenen Identitäts-Schlüssel (kein Schlüssel-Vorrat mehr). Beide Identitäten
  // online bringen + Verbindung offen halten, sonst kein Schlüssel zum Prüfen.
  sockets = [await online(TEST_PORT, alice), await online(TEST_PORT, bob)];

  // 1) VAPID public key.
  const vapidResp = await fetch(`${BASE}/push/vapid-public-key`);
  const vapidJson = await vapidResp.json();
  assertEq(vapidResp.status, 200, '1 vapid status');
  assert(typeof vapidJson.publicKey === 'string' && b64urlDec(vapidJson.publicKey).length === 65, '1 vapid key is 65-byte point');

  // 2) Register a valid webpush subscription for bob (endpoint = local mock).
  const subscription = {
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/bob`,
    keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(authSecret) },
  };
  const reg = await registerWebPush(bob, subscription);
  assertEq(reg.status, 200, '2 register webpush status');
  assertEq(reg.json?.ok, true, '2 register webpush ok');

  // 3) Broken subscription → 400.
  {
    const token = JSON.stringify({ endpoint: 'http://x', keys: {} });
    const timestamp = new Date().toISOString();
    const signature = await sign(bob, bob.id + token + timestamp);
    const r = await post('/push/register', { device_id: bob.id, token, provider: 'webpush', signature, timestamp });
    assertEq(r.status, 400, '3 broken sub status');
    assertEq(r.json?.error, 'invalid_subscription', '3 broken sub error');
  }

  // 4) Unknown provider → 400.
  {
    const token = 'whatever';
    const timestamp = new Date().toISOString();
    const signature = await sign(bob, bob.id + token + timestamp);
    const r = await post('/push/register', { device_id: bob.id, token, provider: 'apns', signature, timestamp });
    assertEq(r.status, 400, '4 bad provider status');
    assertEq(r.json?.error, 'invalid_provider', '4 bad provider error');
  }

  // 5) Wakeup → server encrypts and POSTs to the mock endpoint.
  received = null;
  const wk = await wakeup(alice, bob.id);
  assertEq(wk.status, 200, '5 wakeup status');
  assertEq(wk.json?.ok, true, '5 wakeup ok');
  assertEq(wk.json?.pushed, 1, '5 wakeup pushed=1');
  assert(received !== null, '5 mock endpoint received POST');
  assertEq(received.headers['content-encoding'], 'aes128gcm', '5 content-encoding aes128gcm');
  assert(String(received.headers['authorization'] || '').startsWith('vapid t='), '5 vapid authorization header');
  // 446d: /push/wakeup markiert das Wecksignal als 'message' (inhaltsfrei, nur der
  // Typ) — die native Hülle / der Service Worker zeigt damit bei gesperrtem Gerät
  // „neue Nachricht". Weiterhin KEIN Absender, KEIN Text in der Nutzlast.
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'message' }), '5 decrypted payload is message wakeup signal');

  // 6) Stiller Rückzugs-Weckruf: kind 'revoke' steht in der Whitelist und wird
  //    unverändert durchgereicht. Fiele er raus, griffe der 'message'-Fallback
  //    und der Empfänger meldete „Neue Nachricht" für eine gelöschte Sache.
  received = null;
  const rv = await wakeup(alice, bob.id, 'revoke');
  assertEq(rv.status, 200, '6 revoke wakeup status');
  assertEq(rv.json?.pushed, 1, '6 revoke wakeup pushed=1');
  assert(received !== null, '6 mock endpoint received POST');
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'revoke' }), '6 kind revoke passes the whitelist unchanged');

  // 7) Unbekannter kind → Fallback 'message' (die Whitelist wirkt wirklich).
  received = null;
  const uk = await wakeup(alice, bob.id, 'kind_aus_der_zukunft');
  assertEq(uk.status, 200, '7 unknown kind status');
  assert(received !== null, '7 mock endpoint received POST');
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'message' }), '7 unknown kind falls back to message');

  // 8) Test-Benachrichtigung an SICH SELBST, mit Verzögerung: Der Server nimmt
  //    sie sofort an (`scheduled`), pusht aber erst nach der Wartezeit — und
  //    markiert die Nutzlast als Test, damit das Gerät „Test-Benachrichtigung"
  //    statt „Neuer Termin" zeigt. Die Wartezeit MUSS beim Server liegen: ein
  //    weggeschaltetes Handy friert die App ein, ihr eigener Zeitgeber liefe nie
  //    ab — und genau der Fall (Meldung am gesperrten Bildschirm) ist der, den
  //    der Test prüfen soll.
  received = null;
  const tw = await wakeup(bob, bob.id, 'calendar', { test: true, delay_ms: 400 });
  assertEq(tw.status, 200, '8 test wakeup status');
  assertEq(tw.json?.scheduled, true, '8 test wakeup eingeplant statt sofort');
  assertEq(received, null, '8 vor Ablauf der Wartezeit ist noch nichts raus');
  assert(await waitForPush(), '8 nach der Wartezeit kommt der Push');
  assertEq(
    decrypt(received.body),
    JSON.stringify({ _t: 'wakeup', kind: 'calendar', test: true }),
    '8 Nutzlast trägt den gezogenen Typ + Test-Markierung',
  );

  // 9) Test-Markierung von FREMD: alice schickt bob einen „Test" mit langer
  //    Wartezeit. Beides darf NUR fürs eigene Gerät gelten — sonst könnte jeder
  //    fremden Geräten Test-Meldungen unterschieben oder ihnen verzögerte
  //    Weckrufe stellen. Erwartung: ganz normaler Weckruf, sofort, ohne Marke.
  received = null;
  const fw = await wakeup(alice, bob.id, 'calendar', { test: true, delay_ms: 20000 });
  assertEq(fw.status, 200, '9 fremder Test-Versuch status');
  assertEq(fw.json?.scheduled, undefined, '9 keine Verzögerung für fremde Geräte');
  assertEq(fw.json?.pushed, 1, '9 sofort zugestellt');
  assert(received !== null, '9 mock endpoint received POST');
  assertEq(
    decrypt(received.body),
    JSON.stringify({ _t: 'wakeup', kind: 'calendar' }),
    '9 fremder Weckruf trägt KEINE Test-Markierung',
  );

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  try { for (const s of sockets ?? []) s.close(); } catch {}
  child.kill('SIGTERM');
  mock.close();
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
