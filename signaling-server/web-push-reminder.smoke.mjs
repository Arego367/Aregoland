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
//   5. 2944d #7: Nimmt der Push-Dienst nicht an (500), bleibt die Zeile liegen
//      und wird im nächsten Tick erneut versucht; nach der ersten 2xx-Annahme
//      ist sie weg. TTL des Reminder-Weckrufs ≥ 1 h.
//   6. 2944d #6: Ein Endpoint, der nie antwortet, hält den Ticker nicht fest —
//      ein zweites Gerät im selben Tick bekommt seinen Weckruf sofort; /push/
//      register lehnt Adressen außerhalb der Push-Dienst-Liste ab.
//   7. 2944d #21: Ein älterer Satz (überholter Parallel-Sync / Replay) ersetzt
//      keinen neueren (409); unlesbarer Zeitstempel → 400.
//   8. 2944d #18: Body > 64 KiB → 413; ein großer, gültiger Satz geht durch.
//
// Lauf: REMINDER_TICK_MS=400 node signaling-server/web-push-reminder.smoke.mjs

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
let mockStatus = 201; // 2944d #7: Antwort des Mock-Dienstes für /push/bob
const mock = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    // 2944d #6: /push/hang nimmt an und antwortet nie (slow loris).
    if (req.url === '/push/hang') return;
    res.writeHead(req.url === '/push/bob' ? mockStatus : 201); res.end();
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
  const signature = await sign(ident, pushSignedStringV2('push-register', [ident.id, 'webpush', timestamp, token]));
  return post('/push/register', { device_id: ident.id, token, provider: 'webpush', signature, timestamp, sig_v: 2 });
}
// 2944d #21: Der Server nimmt je Gerät nur einen jüngeren Satz an — wie die App
// zählt der Smoke streng hoch (zwei Syncs in derselben Millisekunde).
let lastSyncMs = 0;
function nextSyncTimestamp() {
  lastSyncMs = Math.max(Date.now(), lastSyncMs + 1);
  return new Date(lastSyncMs).toISOString();
}
async function syncReminders(ident, list, timestamp = nextSyncTimestamp()) {
  const reminders = JSON.stringify(list);
  // 2955ch: the route-named v2 string, as the app signs it (reminder-sync.ts).
  const signature = await sign(ident, `aregoland/push-reminders/v2|${ident.id}|${timestamp}|${reminders}`);
  return post('/push/reminders', { device_id: ident.id, reminders, signature, timestamp, sig_v: 2 });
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
  // bewiesenen Schlüssel, nicht am Verzeichnis.
  // Das öffentliche Personen-Verzeichnis ist inzwischen ganz entfallen.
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

  // 5) Push-Dienst nimmt nicht an → Zeile bleibt, nächster Tick versucht erneut.
  {
    mockStatus = 500;
    received.length = 0;
    await syncReminders(bob, [{ id: dueId, fireAt: Date.now() - 1000 }]);
    await new Promise((r) => setTimeout(r, TICK_MS * 4));
    assert(received.length >= 2, `5 failed delivery retried on later ticks (${received.length} attempts)`);
    assertEq(received[0].headers['ttl'], '3600', '5 reminder TTL is 1 h');
    mockStatus = 201;
    await new Promise((r) => setTimeout(r, TICK_MS * 3));
    received.length = 0;
    await new Promise((r) => setTimeout(r, TICK_MS * 3));
    assertEq(received.length, 0, '5 row gone after the first 2xx');
  }

  // 6) Hängender Endpoint hält den Ticker nicht fest; Adress-Liste an /push/register.
  {
    const eve = await makeIdentity();
    sockets.push(await online(TEST_PORT, eve));
    const hangSub = {
      endpoint: `http://127.0.0.1:${MOCK_PORT}/push/hang`,
      keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(authSecret) },
    };
    assertEq((await registerWebPush(eve, hangSub)).status, 200, '6 register hanging endpoint');
    const evil = await registerWebPush(eve, { ...hangSub, endpoint: 'https://169.254.169.254/latest' });
    assertEq(evil.status, 400, '6 endpoint outside the push-service list → 400');
    assertEq(evil.json?.error, 'endpoint_not_allowed', '6 error endpoint_not_allowed');
    // Reihenfolge der Geräte im Tick ist offen — beide fällig im selben Tick.
    const t = Date.now() - 1000;
    await syncReminders(eve, [{ id: dueId, fireAt: t }], new Date().toISOString());
    await syncReminders(bob, [{ id: futureId, fireAt: t }]);
    received.length = 0;
    await new Promise((r) => setTimeout(r, TICK_MS * 3));
    assert(received.some((x) => x.url === '/push/bob'), '6 bob woken although eve\'s endpoint hangs');
    assert(received.some((x) => x.url === '/push/hang'), '6 hanging endpoint was tried');
    // Nach der 5-s-Frist kommt der Ticker frei und versucht eve erneut.
    received.length = 0;
    await new Promise((r) => setTimeout(r, 5000 + TICK_MS * 4));
    assert(received.some((x) => x.url === '/push/hang'), '6 ticker free again after the 5 s timeout (eve retried)');
    await syncReminders(eve, [], new Date().toISOString());
  }

  // 7) Älterer Satz ersetzt keinen neueren; NaN-Zeitstempel.
  {
    const older = nextSyncTimestamp();
    const newer = nextSyncTimestamp();
    const r1 = await syncReminders(bob, [{ id: futureId, fireAt: Date.now() + 3600_000 }], newer);
    assertEq(r1.status, 200, '7 newer set accepted');
    const r2 = await syncReminders(bob, [], older);
    assertEq(r2.status, 409, '7 older set → 409');
    assertEq(r2.json?.error, 'stale_sync', '7 error stale_sync');
    const r3 = await syncReminders(bob, [], newer);
    assertEq(r3.status, 409, '7 replay of the same set → 409');
    const r4 = await syncReminders(bob, [], 'kein-datum');
    assertEq(r4.status, 400, '7 unreadable timestamp → 400');
    assertEq(r4.json?.error, 'timestamp_expired', '7 error timestamp_expired');
  }

  // 8) Body-Grenze 64 KiB.
  {
    const big = Array.from({ length: 500 }, () => ({ id: b64url(crypto.randomBytes(16)), fireAt: Date.now() + 3600_000 }));
    const ok = await syncReminders(bob, big);
    assertEq(ok.status, 200, '8 500 entries fit');
    const r = await fetch(`${BASE}/push/reminders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: bob.id, reminders: 'x'.repeat(70 * 1024), signature: 'AAAA', timestamp: new Date().toISOString() }),
    }).catch(() => null);
    assertEq(r?.status, 413, '8 body over 64 KiB → 413');
    await syncReminders(bob, []);
  }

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
