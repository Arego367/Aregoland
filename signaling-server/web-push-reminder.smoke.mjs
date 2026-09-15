// Smoke-Test 350b — echter Push für Kalender-/SW-Erinnerungen.
//
// Prüft die serverseitige Reminder-Infrastruktur (POST /push/reminders + Ticker):
//   1. POST /push/reminders ohne gültige Signatur → 403.
//   2. POST /push/reminders mit gültiger Signatur (ein fälliger, ein zukünftiger
//      Reminder) → ok, count=2.
//   3. Der Reminder-Ticker schickt für den fälligen Reminder genau EIN
//      inhaltsfreies Wecksignal ({_t:'wakeup', kind:'reminder'}) an das
//      registrierte Web-Push-Abo; der Mock-Endpoint entschlüsselt (RFC 8291) und
//      sieht nur das Wecksignal (der echte Reminder-Titel bleibt lokal am Gerät).
//   4. Voll-Satz-Ersatz: erneutes POST mit leerer Liste räumt den Schedule —
//      danach feuert der Ticker für diesen Nutzer nichts mehr.
//
// Lauf: REMINDER_TICK_MS=400 node signaling-server/web-push-reminder.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createServer } from 'http';
import crypto from 'crypto';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('webpush-reminder-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TICK_MS = 400;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

// ── Client-Abo (UA-Keypair + auth secret) ────────────────────────────────────
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = crypto.randomBytes(16);

const received = []; // jede Push-Zustellung an den Mock landet hier
const mock = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    received.push({ headers: req.headers, body: Buffer.concat(chunks) });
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
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '', REMINDER_TICK_MS: String(TICK_MS) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// Server-Ausgabe IMMER mitschneiden, nicht nur unter DEBUG: faellt der Start,
// war die einzige Spur im Gate-Log bisher ein nacktes "server not ready" — der
// eigentliche Grund (Portkollision, Startfehler) landete im Nichts.
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Ist der Server schon gestorben, ist Weiterpollen sinnlos: sofort mit dem
    // echten Grund abbrechen statt 8 s gegen einen toten Prozess zu klopfen.
    if (childExit) {
      throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    }
    // Jeder Versuch braucht eine eigene Frist: haelt ein fremder Prozess den Port
    // und nimmt die Verbindung zwar an, antwortet aber nie, haengt fetch sonst
    // unbegrenzt — dann wird weder die Gesamtfrist noch childExit je wieder
    // geprueft (gemessen: 19 s statt 8 s, ohne dass ein Grund im Log stand).
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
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
async function syncReminders(ident, list) {
  const reminders = JSON.stringify(list);
  const timestamp = new Date().toISOString();
  const signature = await sign(ident, ident.id + reminders + timestamp);
  return post('/push/reminders', { device_id: ident.id, reminders, signature, timestamp });
}

let failed = false;
let sockets = [];
try {
  // Ohne 'error'-Listener wuerde ein belegter Mock-Port als unbehandelte Ausnahme
  // hochgehen und die Zusage nie aufloesen — so kommt der Grund sauber im Catch an.
  await new Promise((res, rej) => { mock.once('error', rej); mock.listen(MOCK_PORT, res); });
  await waitForReady();
  console.log('server ready');

  const bob = await makeIdentity();
  // 1701e: Der Verzeichnis-Eintrag dieser Personas ist raus — Beiwerk. Geprüft
  // wird hier der Erinnerungs-Push; die Signaturen hängen seit 374 am live im WS-Login
  // bewiesenen Schlüssel, nicht am Verzeichnis. Entstehen konnte der Eintrag nur,
  // weil `POST /directory` seinen FSK-Riegel übersprang, solange es für das
  // Gerät keine `user_auth`-Zeile gab; ein Konto ohne Anker gehört nicht ins
  // öffentliche Verzeichnis (`signaling-server/directory-anchor-required.smoke.mjs`).
  // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
  // Schlüssel geprüft — bob online bringen und Verbindung offen halten.
  sockets.push(await online(TEST_PORT, bob));

  // Web-Push-Abo registrieren (endpoint = lokaler Mock).
  const subscription = {
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/bob`,
    keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(authSecret) },
  };
  assertEq((await registerWebPush(bob, subscription)).status, 200, '0 register webpush');

  const now = Date.now();
  const dueId = b64url(crypto.randomBytes(16));
  const futureId = b64url(crypto.randomBytes(16));

  // 1) Ungültige Signatur → 403.
  {
    const reminders = JSON.stringify([{ id: dueId, fireAt: now - 1000 }]);
    const timestamp = new Date().toISOString();
    const r = await post('/push/reminders', { device_id: bob.id, reminders, signature: 'AAAA', timestamp });
    assertEq(r.status, 403, '1 bad signature → 403');
    assertEq(r.json?.error, 'invalid_signature', '1 bad signature error');
  }

  // 2) Gültiger Sync: ein fälliger (Vergangenheit) + ein zukünftiger Reminder.
  {
    const r = await syncReminders(bob, [
      { id: dueId, fireAt: now - 1000 },
      { id: futureId, fireAt: now + 60 * 60_000 },
    ]);
    assertEq(r.status, 200, '2 sync status');
    assertEq(r.json?.ok, true, '2 sync ok');
    assertEq(r.json?.count, 2, '2 sync count=2');
  }

  // 3) Ticker schickt für den fälligen Reminder GENAU EIN Wecksignal.
  received.length = 0;
  await new Promise((r) => setTimeout(r, TICK_MS * 3));
  assertEq(received.length, 1, '3 ticker sent exactly one wakeup');
  assertEq(received[0].headers['content-encoding'], 'aes128gcm', '3 content-encoding aes128gcm');
  assert(String(received[0].headers['authorization'] || '').startsWith('vapid t='), '3 vapid authorization header');
  assertEq(decrypt(received[0].body), JSON.stringify({ _t: 'wakeup', kind: 'reminder' }), '3 decrypted payload is reminder wakeup signal');

  // 3b) Der zukünftige Reminder feuert (noch) nicht erneut.
  received.length = 0;
  await new Promise((r) => setTimeout(r, TICK_MS * 3));
  assertEq(received.length, 0, '3b future reminder does not fire yet');

  // 4) Voll-Satz-Ersatz mit leerer Liste räumt den Schedule.
  {
    const r = await syncReminders(bob, []);
    assertEq(r.json?.count, 0, '4 empty sync count=0');
  }
  // Selbst wenn der zukünftige Reminder fällig würde, ist er nun entfernt: einen
  // fälligen wieder reinlegen und gleich wieder leeren würde es nicht beweisen —
  // stattdessen prüfen wir, dass ein neu fälliger nach Räumen NICHT feuert.
  await syncReminders(bob, [{ id: futureId, fireAt: now - 1000 }]); // fällig
  await syncReminders(bob, []);                                     // sofort geräumt
  received.length = 0;
  await new Promise((r) => setTimeout(r, TICK_MS * 3));
  assertEq(received.length, 0, '4 cleared schedule fires nothing');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  mock.close();
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
