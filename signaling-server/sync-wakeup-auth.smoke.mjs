// Smoke-Test 483g — POST /push/sync-wakeup (STILLER Geräte-Abgleich-Weckruf).
//
// Der Weckruf holt ein anderes EIGENES Gerät online, damit sich beide im
// device-sync-Raum treffen und Wartendes (Profil/Kontakte/Kalender/…) per P2P
// nachziehen. Der Server speichert NICHTS — er löst nur den Plattform-Push aus.
//
// Geprüft:
//   1. sync-wakeup MIT public_key_jwk, OHNE offene WS → 200, Token gefunden: das zuvor
//      registrierte FCM-Token des Ziels wird gefunden (self-zertifizierend, 424l;
//      FCM im Test nicht konfiguriert → No-Op; seit 2912v zählt `pushed` nur,
//      was Google annimmt, also 0 — der Beweis ist das Fehlen von `no_tokens`).
//   2. sync-wakeup mit KAPUTTER Signatur → 403 invalid_signature.
//   3. Ein FREMDES Gerät (nie unter denselben Anker verknüpft) → 403
//      not_own_device, kein Push (1883).
//   4. Ein vom Ziel GESPERRTER → ebenfalls 403. Das ist der Kern von 1883: an
//      /push/wakeup und /push/call hielt die Sperre, hier kam der Gesperrte
//      durch — still, das Opfer erfuhr es nie (**S12**).
//   5. Die GEGENRICHTUNG, sonst hieße grün hier nichts: das eigene SPEICHER-Gerät
//      (Nest, is_storage_device=1) bleibt ein gültiges Ziel. Es steht in der
//      Geräte-Liste des Kontos und damit in `knownDevices` — wer den Riegel über
//      `getLinkedDeviceIds` baut (filtert Speicher-Geräte), würgt den Abgleich
//      mit dem eigenen Nest still ab und wird hier rot.
//   6. Rate-Limit: der 6. Weckruf binnen einer Minute → 429.
//
// GEGENGEPROBT: Riegel (`isOwnSyncTarget`) im Handler ausgebaut → rot in 3 und 4
// mit 200/pushed=1, also genau dem gemessenen Befund aus 1883b; 1, 5 und 6
// bleiben dabei grün.
//
// Lauf: node signaling-server/sync-wakeup-auth.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide, signIdentityLink, signStorageLink, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('sync-wakeup-auth-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// Spiegelbild von registerPushToken: v2-Signatur über id, provider, timestamp, token.
async function signPushRegister(identity, token) {
  const timestamp = new Date().toISOString();
  return {
    device_id: identity.id, token, provider: 'fcm', sig_v: 2,
    signature: await sign(identity, pushSignedStringV2('push-register', [identity.id, 'fcm', timestamp, token])), timestamp,
    public_key_jwk: identity.jwk,
  };
}
// Spiegelbild von sendSyncWakeup: v2-Signatur (2955 C) über
// `aregoland/push-sync-wakeup/v2|device_id|target_device_id|timestamp`.
async function signSyncWakeup(sender, targetId, { breakSig = false } = {}) {
  const timestamp = new Date().toISOString();
  const sig = await sign(sender, pushSignedStringV2('push-sync-wakeup', [sender.id, targetId, timestamp]));
  return {
    device_id: sender.id, target_device_id: targetId, timestamp, sig_v: 2,
    signature: breakSig ? 'AAAA' + sig.slice(4) : sig,
    public_key_jwk: sender.jwk,
  };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-1883-sync-wakeup';
  const phone = await makeIdentityWide();   // Ziel (wird geweckt)
  const pc = await makeIdentityWide();       // Sender (eigenes anderes Gerät)
  const tablet = await makeIdentityWide();   // drittes eigenes Gerät (eigener 5/min-Topf)
  const nest = await makeIdentityWide();     // eigenes Speicher-Gerät (Nest)
  const token = 'fcm-sync-token-' + phone.id.slice(3, 11);

  // 1883: Der Weckruf geht nur noch an ein EIGENES Gerät — die Geräte also unter
  // denselben Konto-Anker hängen (dieselbe Liste, aus der der Client seine Ziele
  // bezieht: /identity/list → listClusterForCaller). Das erste Personen-Gerät ist
  // das Gründungsgerät.
  for (const [dev, extra, label] of [
    [phone, { device_name: 'Handy' }, 'Handy (Gründungsgerät)'],
    [pc, { device_name: 'PC' }, 'PC'],
    [tablet, { device_name: 'Tablet' }, 'Tablet'],
    [nest, { role: 'storage', device_name: 'Nest' }, 'Nest (Speicher-Gerät)'],
  ]) {
    const r = await post('/identity/link', extra.role === 'storage'
      ? await signStorageLink(dev, HASH, phone, extra) // 5670b: the phone vouches for the Nest
      : await signIdentityLink(dev, HASH, extra));
    assertEq(r.status, 200, `0 ${label} verknüpft`);
  }

  // Ziel-Token registrieren (self-zert., ohne WS).
  const reg = await post('/push/register', await signPushRegister(phone, token));
  assertEq(reg.status, 200, '0 Ziel-Token registriert');

  // ── 1) sync-wakeup mit Key, ohne WS → 200, pushed=1 ─────────────────────────
  const r1 = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id));
  assertEq(r1.status, 200, '1 sync-wakeup akzeptiert (self-zert., ohne WS)');
  // 2912v: `pushed` counts only what Google accepted — FCM is not configured
  // in the test, so 0. The token was found: no `reason: 'no_tokens'`.
  assertEq(r1.json?.reason, undefined, '1 Ziel-Token gefunden (kein no_tokens)');
  assertEq(r1.json?.pushed, 0, '1 pushed zählt nur angenommene Pushes (FCM im Test aus)');

  // ── 2) kaputte Signatur → 403 ───────────────────────────────────────────────
  const r2 = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id, { breakSig: true }));
  assertEq(r2.status, 403, '2 kaputte Signatur abgewiesen');
  assertEq(r2.json?.error, 'invalid_signature', '2 Fehlercode invalid_signature');

  // ── 3) fremdes Gerät: gültig unterschrieben, aber nie verknüpft → 403 ───────
  // Der Befund aus 1883b: hier kam vorher 200 mit pushed=1 zurück. Die Kennung
  // ist rein lokal erzeugt und kostet nichts — sie ist genau das, womit der
  // Absender-Topf (5/min) umgangen wurde.
  const fremd = await makeIdentityWide();
  const r3 = await post('/push/sync-wakeup', await signSyncWakeup(fremd, phone.id));
  assertEq(r3.status, 403, '3 fremdes Gerät abgewiesen');
  assertEq(r3.json?.error, 'not_own_device', '3 Fehlercode not_own_device');
  assertEq(r3.json?.pushed, undefined, '3 nichts gepusht');

  // ── 4) der Gesperrte kommt auch nicht durch (S12) ───────────────────────────
  // Das Opfer sperrt regulär über /contact-ban. An /push/wakeup und /push/call
  // hielt die Sperre; an diesem Endpunkt wurde sie gar nicht gefragt, und weil
  // der Weckruf still ist, erfuhr das Opfer nie davon. Der Riegel macht es
  // unmöglich, statt es zu verbieten — die Sperr-Frage daneben wäre hinter ihm
  // tote Strecke.
  const gesperrt = await makeIdentityWide();
  const banTs = Date.now();
  const banBody = {
    target_id: gesperrt.id,
    timestamp: banTs,
    blocker_public_key_jwk: phone.jwk,
    signature: await sign(phone, `contact-ban-set|${phone.id}|${gesperrt.id}|${banTs}`),
  };
  const banRes = await fetch(`${BASE}/contact-ban`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': phone.id },
    body: JSON.stringify(banBody),
  });
  const banJson = await banRes.json().catch(() => null);
  assertEq(banRes.status, 200, '4 Sperre gesetzt');
  assertEq(banJson?.status, 'active', '4 Sperre aktiv');
  const r4 = await post('/push/sync-wakeup', await signSyncWakeup(gesperrt, phone.id));
  assertEq(r4.status, 403, '4 Gesperrter abgewiesen');
  assertEq(r4.json?.error, 'not_own_device', '4 Fehlercode not_own_device');
  assertEq(r4.json?.pushed, undefined, '4 nichts gepusht');

  // ── 5) Gegenrichtung: das eigene Nest bleibt weckbar ────────────────────────
  const nestToken = 'fcm-sync-nest-' + nest.id.slice(3, 11);
  assertEq((await post('/push/register', await signPushRegister(nest, nestToken))).status, 200, '5 Nest-Token registriert');
  const r5 = await post('/push/sync-wakeup', await signSyncWakeup(tablet, nest.id));
  assertEq(r5.status, 200, '5 eigenes Speicher-Gerät weckbar');
  assertEq(r5.json?.reason, undefined, '5 Nest-Token gefunden (kein no_tokens, 2912v)');

  // ── 6) Rate-Limit: 5/min pro Sender und Ziel-Gerät (2943), der 6. → 429 ─────
  // r1 war Versuch 1 des PC; vier weitere füllen das Fenster, der sechste fällt
  // durch. Die abgewiesenen Weckrufe oben zählen nicht in diesen Topf — sie kamen
  // von anderen Kennungen, und Punkt 5 lief über das Tablet.
  let last;
  for (let i = 0; i < 5; i++) {
    last = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id));
  }
  assertEq(last.status, 429, '6 sechster Weckruf binnen 1 min rate-limited');
  assertEq(last.json?.error, 'rate_limit', '6 Fehlercode rate_limit');

  // ── 7) 2943: the pot is per sender AND sibling — a drained pot for one sibling
  // does not starve the next one (from 4 devices the last sibling never woke).
  const r7 = await post('/push/sync-wakeup', await signSyncWakeup(pc, nest.id));
  assertEq(r7.status, 200, '7 der volle Topf zum Handy hält den Weckruf an ein anderes eigenes Gerät nicht auf');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
