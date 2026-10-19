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
//      Ziel meldete „Neue Nachricht" für eine gelöschte Sache. 6b: dasselbe für
//      'deliver' (956, Rück-Weckruf „ich bin wach, schick jetzt").
//   Seit 956 trägt jeder Weckruf an ein FREMDES Gerät zusätzlich den Paar-Raum —
//   nur so weiß der Geweckte, WER ihn erreichen will, und kann den Absender
//   zurückwecken. Auf diesem Weg im Klartext, weil die Nutzlast nach RFC 8291 für
//   den Vermittler unlesbar ist (Punkt 5 prüft genau das mit). Beim SELBST-Test
//   fehlt er — dort gibt es keinen Gegenüber.
//   7. Unbekannter kind fällt auf 'message' zurück (Whitelist wirkt).
//   8. Test-Benachrichtigung an das EIGENE Gerät: der Server quittiert sofort
//      (`scheduled`) und pusht erst nach der Wartezeit — mit Test-Markierung in
//      der Nutzlast.
//   9. Dieselbe Markierung an ein FREMDES Gerät wird ignoriert: normaler
//      Weckruf, sofort, ohne Marke. Sonst könnte jeder fremden Geräten
//      „Test"-Meldungen unterschieben oder verzögerte Weckrufe stellen.
//  10. 2955br: a legacy wakeup (no `sig_v: 2`) is refused — 403, nothing pushed.
//  11./12. A v2 signature carries over neither to another kind nor another route.
//  13. 2955br: a legacy self-test is refused too — 403, nothing scheduled.
//
// Lauf: node signaling-server/web-push-vapid.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createServer } from 'http';
import crypto from 'crypto';
import { webcrypto } from 'crypto';
import { makeIdentity, online, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('webpush-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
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
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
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
  const signature = await sign(ident, pushSignedStringV2('push-register', [ident.id, 'webpush', timestamp, token]));
  return post('/push/register', { device_id: ident.id, token, provider: 'webpush', signature, timestamp, sig_v: 2 });
}
// 2955 (B/C): mirrors sendWakeup / sendTestWakeup — the v2 string names
// the route and covers kind, test and delay_ms.
function wakeupV2String(callerId, targetId, timestamp, kind, extra = {}) {
  const test = extra.test === true ? '1' : '0';
  const delay = String(Math.floor(Number(extra.delay_ms)) || 0);
  return `aregoland/push-wakeup/v2|${callerId}|${targetId}|${timestamp}|${kind ?? ''}|${test}|${delay}`;
}
async function wakeup(caller, targetId, kind, extra = {}) {
  const timestamp = new Date().toISOString();
  const signature = await sign(caller, wakeupV2String(caller.id, targetId, timestamp, kind, extra));
  return post('/push/wakeup', { device_id: caller.id, target_device_id: targetId, signature, timestamp, sig_v: 2, ...(kind ? { kind } : {}), ...extra });
}
/** The pre-2955 request: signature over id + target + ts, nothing else signed.
 *  Refused since 2955br — kept to prove exactly that (cases 10 and 13). */
async function wakeupLegacy(caller, targetId, kind, extra = {}) {
  const timestamp = new Date().toISOString();
  const signature = await sign(caller, caller.id + targetId + timestamp);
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
  const carol = await makeIdentity();
  // 1701e: Der Verzeichnis-Eintrag dieser Personas ist raus — Beiwerk. Geprüft
  // wird hier der VAPID-Weg; die Signaturen hängen seit 374 am live im WS-Login
  // bewiesenen Schlüssel, nicht am Verzeichnis.
  // Das öffentliche Personen-Verzeichnis ist inzwischen ganz entfallen.
  // 374: Der Server prüft signierte HTTP-Anfragen gegen den live im WS-Login
  // bewiesenen Identitäts-Schlüssel (kein Schlüssel-Vorrat mehr). Beide Identitäten
  // online bringen + Verbindung offen halten, sonst kein Schlüssel zum Prüfen.
  sockets = [await online(TEST_PORT, alice), await online(TEST_PORT, bob), await online(TEST_PORT, carol)];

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
    const signature = await sign(bob, pushSignedStringV2('push-register', [bob.id, 'webpush', timestamp, token]));
    const r = await post('/push/register', { device_id: bob.id, token, provider: 'webpush', signature, timestamp, sig_v: 2 });
    assertEq(r.status, 400, '3 broken sub status');
    assertEq(r.json?.error, 'invalid_subscription', '3 broken sub error');
  }

  // 4) Unknown provider → 400.
  {
    const token = 'whatever';
    const timestamp = new Date().toISOString();
    const signature = await sign(bob, pushSignedStringV2('push-register', [bob.id, 'gcm', timestamp, token]));
    const r = await post('/push/register', { device_id: bob.id, token, provider: 'gcm', signature, timestamp, sig_v: 2 });
    assertEq(r.status, 400, '4 bad provider status');
    assertEq(r.json?.error, 'invalid_provider', '4 bad provider error');
  }

  // 5) Wakeup → server encrypts and POSTs to the mock endpoint.
  received = null;
  const wk = await wakeup(alice, bob.id);
  assertEq(wk.status, 200, '5 wakeup status');
  // 1763: An ein FREMDES Gerät antwortet der Server nur noch `{ok:true}`, und
  // zwar bevor er zustellt — ob beim Ziel etwas angemeldet ist, liest der
  // Absender nicht mehr ab. Ob der Push rausging, misst darum der Mock.
  assertEq(JSON.stringify(wk.json), JSON.stringify({ ok: true }), '5 wakeup reply is bare ok');
  assert(await waitForPush(), '5 mock endpoint received POST');
  assertEq(received.headers['content-encoding'], 'aes128gcm', '5 content-encoding aes128gcm');
  assert(String(received.headers['authorization'] || '').startsWith('vapid t='), '5 vapid authorization header');
  // 446d: /push/wakeup markiert das Wecksignal als 'message' (inhaltsfrei, nur der
  // Typ) — die native Hülle / der Service Worker zeigt damit bei gesperrtem Gerät
  // „neue Nachricht". Weiterhin KEIN Absender, KEIN Text in der Nutzlast.
  // 956: Dazu der Paar-Raum Absender↔Empfänger. Er sagt dem geweckten Gerät, WER
  // es erreichen will, damit es den Absender zurückwecken kann — ohne das blieb
  // die Nachricht liegen, wenn dessen App inzwischen schläft. Auf DIESEM Weg steht
  // er im Klartext: die Web-Push-Nutzlast ist nach RFC 8291 für den Vermittler
  // unlesbar verschlüsselt (genau das prüft `decrypt` hier). Über den Google-Push
  // reist stattdessen nur die verschleierte Kennung `rn`/`rt`.
  const pairRoom = [alice.id, bob.id].sort().join(':');
  assertEq(
    decrypt(received.body),
    JSON.stringify({ _t: 'wakeup', kind: 'message', room: pairRoom }),
    '5 decrypted payload is message wakeup signal',
  );
  // Der Raum ist die Beziehung — er darf NUR verschlüsselt rausgehen. Der
  // Vermittler (hier: der Mock-Endpunkt) sieht ausschließlich den Geheimtext.
  assert(!received.body.toString('binary').includes(alice.id) && !received.body.toString('binary').includes(bob.id),
    '5 raw web-push body carries no plain device id');

  // 6) Stiller Rückzugs-Weckruf: kind 'revoke' steht in der Whitelist und wird
  //    unverändert durchgereicht. Fiele er raus, griffe der 'message'-Fallback
  //    und der Empfänger meldete „Neue Nachricht" für eine gelöschte Sache.
  received = null;
  const rv = await wakeup(alice, bob.id, 'revoke');
  assertEq(rv.status, 200, '6 revoke wakeup status');
  assert(await waitForPush(), '6 mock endpoint received POST');
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'revoke', room: pairRoom }), '6 kind revoke passes the whitelist unchanged');

  // 6b) 956: Der stille Rück-Weckruf „ich bin wach, schick jetzt". Er MUSS die
  //     Whitelist passieren — fiele er auf 'message' zurück, meldete das Gerät des
  //     Absenders „Neue Nachricht", obwohl es für ihn nichts Neues gibt; er soll
  //     nur seine wartende Sendung losschicken.
  received = null;
  // Richtung wie oben (nur bob hat ein Abo hinterlegt); der Paar-Raum ist
  // derselbe, egal wer weckt — er ist ja sortiert.
  const dv = await wakeup(alice, bob.id, 'deliver');
  assertEq(dv.status, 200, '6b deliver wakeup status');
  assert(await waitForPush(), '6b mock endpoint received POST');
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'deliver', room: pairRoom }), '6b kind deliver passes the whitelist unchanged');

  // 7) Unbekannter kind → Fallback 'message' (die Whitelist wirkt wirklich).
  received = null;
  const uk = await wakeup(alice, bob.id, 'kind_aus_der_zukunft');
  assertEq(uk.status, 200, '7 unknown kind status');
  assert(await waitForPush(), '7 mock endpoint received POST');
  assertEq(decrypt(received.body), JSON.stringify({ _t: 'wakeup', kind: 'message', room: pairRoom }), '7 unknown kind falls back to message');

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
    // 956: KEIN `room` — der Selbst-Test weckt das eigene Gerät, es gibt keinen
    // Gegenüber, der zurückgeweckt werden müsste.
    JSON.stringify({ _t: 'wakeup', kind: 'calendar', test: true }),
    '8 Nutzlast trägt den gezogenen Typ + Test-Markierung, ohne Paar-Raum',
  );

  // 9) Test-Markierung von FREMD: alice schickt bob einen „Test" mit langer
  //    Wartezeit. Beides darf NUR fürs eigene Gerät gelten — sonst könnte jeder
  //    fremden Geräten Test-Meldungen unterschieben oder ihnen verzögerte
  //    Weckrufe stellen. Erwartung: ganz normaler Weckruf, sofort, ohne Marke.
  received = null;
  const fw = await wakeup(alice, bob.id, 'calendar', { test: true, delay_ms: 20000 });
  assertEq(fw.status, 200, '9 fremder Test-Versuch status');
  assertEq(fw.json?.scheduled, undefined, '9 keine Verzögerung für fremde Geräte');
  assert(await waitForPush(1000), '9 sofort zugestellt');
  assertEq(
    decrypt(received.body),
    JSON.stringify({ _t: 'wakeup', kind: 'calendar', room: pairRoom }),
    '9 fremder Weckruf trägt KEINE Test-Markierung',
  );

  // 10) 2955br: a legacy request (no `sig_v: 2`, old app version) is refused —
  //     the window is over. Nothing reaches the push endpoint.
  received = null;
  const lg = await wakeupLegacy(carol, bob.id, 'revoke');
  assertEq(lg.status, 403, '10 legacy wakeup refused (2955br)');
  assertEq(lg.json?.error, 'invalid_signature', '10 legacy wakeup error');
  assertEq(await waitForPush(1000), false, '10 legacy wakeup: nothing pushed');

  // 11) A v2 signature does not carry over to another kind …
  {
    const timestamp = new Date().toISOString();
    const signature = await sign(carol, wakeupV2String(carol.id, bob.id, timestamp, 'revoke'));
    const r = await post('/push/wakeup', { device_id: carol.id, target_device_id: bob.id, signature, timestamp, sig_v: 2, kind: 'contact' });
    assertEq(r.status, 403, '11 v2 signature with a swapped kind is refused');
  }
  // 12) … nor to another route: a /push/sync-wakeup v2 signature at /push/wakeup.
  {
    const timestamp = new Date().toISOString();
    const signature = await sign(carol, `aregoland/push-sync-wakeup/v2|${carol.id}|${bob.id}|${timestamp}`);
    const r = await post('/push/wakeup', { device_id: carol.id, target_device_id: bob.id, signature, timestamp, sig_v: 2, kind: '' });
    assertEq(r.status, 403, '12 another route\'s v2 signature is refused');
  }
  // 13) 2955br: a legacy self-test is refused as well — nothing scheduled.
  received = null;
  const lt = await wakeupLegacy(carol, carol.id, 'calendar', { test: true, delay_ms: 20000 });
  assertEq(lt.status, 403, '13 legacy self wakeup refused (2955br)');
  assertEq(lt.json?.error, 'invalid_signature', '13 legacy self wakeup error');
  assertEq(lt.json?.scheduled, undefined, '13 legacy self wakeup: nothing scheduled');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets ?? []) s.close(); } catch {}
  child.kill('SIGTERM');
  mock.close();
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
