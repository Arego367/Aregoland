// Smoke-Test für Aufgabe 1763 — ein Weckruf von jemandem ohne Beziehung.
//
// Wer eine Arego-ID kennt, kann `/push/wakeup` rufen: der Server kennt keine
// Kontakte und soll keine kennen (S2, S11), und eine Kontakt-Anfrage kommt
// bauartbedingt von jemandem, der noch kein Kontakt ist. Zwei Dinge dürfen
// daraus nicht folgen, und dieser Lauf misst beide.
//
// A — KEINE AUSKUNFT. Die Antwort an einen fremden Absender ist immer dieselbe,
//     sofort, vor jeder Frage an das Ziel:
//   A1. Ziel MIT Anmeldung, Ziel OHNE Anmeldung und eine ID, die es gar nicht
//       gibt → Wort für Wort dieselbe Antwort. Keine Anzeige-Stufe (`reveal`),
//       kein `no_tokens`.
//   A2. Gleiche Zeit: der Push-Endpunkt hier antwortet absichtlich langsam. Die
//       Antwort an den Absender wartet nicht darauf — sonst verriete die Dauer,
//       dass beim Ziel etwas angemeldet ist.
//   A3. Der Selbst-Test sieht den Unterschied weiter: ohne Anmeldung
//       `no_tokens`, mit Anmeldung nicht (P14).
//
// B — KEIN DAUERTON, OHNE ETWAS ZU VERSCHLUCKEN. Über der Grenze je Ziel geht
//     jeder Weckruf weiter raus, nur mit `quiet`:
//   B1. Sechs Fremde wecken dasselbe Ziel gleichzeitig → alle sechs kommen an,
//       drei mit Ton, drei still.
//   B2. Die Nachrichten-Flut aus B1 macht die Kontakt-Anfrage nicht still; über
//       der Grenze ihres eigenen Topfs kommt sie an — still, nicht verworfen.
//   B3. Die Antwort an den Absender ist mit und ohne Ton dieselbe.
//   B4. Der stille Rückzug und der Rück-Weckruf verbrauchen keinen Ton-Platz.
//   B5. Ein gesperrter Absender (1197) verbraucht keinen — sonst schaltete er das
//       Ziel stumm, obwohl bei ihm nichts ankommt.
//   B6. Der Selbst-Test bleibt hörbar, auch über der Grenze.
//   B7. Haus-Weckrufe zählen in einen eigenen Topf: ein lebhaftes Haus macht
//       die Direktnachricht nicht stumm, und umgekehrt.
//   B8. Eine Nachrichten-Flut macht den Verwalter-Ruf (`family`) nicht still,
//       eine Anfrage-Flut die Nachricht nicht, Geteiltes keins von beiden.
//   B9. Die Obergrenze, die ein Fremder erreicht, der alle Arten flutet: vier
//       Töpfe × drei = zwölf Töne, alles darüber still und trotzdem zugestellt.
//
// C — DER VERWALTER-WEG. Kind und Verwalter (`user_auth`) haben je Paar einen
//     eigenen Topf; ihn füllt kein Fremder (R3, R12):
//   C1. Kontaktanfragen- und Nachrichten-Flut auf das Gerät des Verwalters →
//       der Ruf seines Kindes klingelt trotzdem.
//   C2. Dasselbe in der Gegenrichtung: Verwalter weckt Kind.
//   C3. Kein Orakel: das Kind bekommt Wort für Wort die Antwort eines Fremden,
//       ebenso schnell.
//   C4. Der Topf hängt an der Beziehung, nicht an `kind`: ein Fremder mit
//       `kind:'family'` bleibt über der Grenze still.
//
// D — DIE REIHENFOLGE. Getragen wird „keine Auskunft" nicht von einer Stoppuhr,
//     sondern davon, dass die Antwort an einen fremden Absender geschrieben ist,
//     BEVOR es irgendeine Frage an das Ziel gibt: `res.end` gibt die Bytes in
//     Node 22 noch im Aufruf an den Socket (gemessen: 500 ms synchrone Arbeit
//     direkt danach verzögern die Antwort beim Client nicht). Was danach kommt,
//     kann an Text und Zeit nichts mehr ändern. Eine Frage, die davor rutscht,
//     sähe A2 und C3 dagegen nicht — sie kostet Mikrosekunden. Darum steht die
//     Reihenfolge hier als Text-Prüfung am Handler:
//   D1. Im Block `POST /push/wakeup` steht die Antwort `{ ok: true }` vor der
//       Sperr-Frage, der Token-Abfrage und der Verwalter-Frage.
//   Die Grenze des Paar-Topfs (WAKEUP_BOND_AUDIBLE_PER_PAIR = 10 je 30 min)
//   steht hier NICHT: der Absender-Topf lässt nur 5 je Minute durch, zehn
//   Töne von einem Gerät bräuchten drei Minuten Lauf.
//
// GEGENPROBE: Gegen den Stand vor 1763 muss A1, A2 und B1 rot werden — sonst
// hieße „alles gleich" nur „ich messe nichts".
//
// Lauf: node signaling-server/wakeup-stranger.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import crypto, { webcrypto } from 'crypto';
import { makeIdentity, makeChildIdentity, signChildLink, online, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { warnPoint } from '../tests/gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('wakeup-stranger-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
// So lange braucht der Push-Endpunkt für seine Antwort. Deutlich über dem, was
// eine sofortige Antwort an den Absender braucht — die Schwelle in A2 liegt
// in der Mitte.
const MOCK_DELAY_MS = 1500;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// ── Push-Endpunkt: entschlüsselt (RFC 8291) und merkt sich, was ankam ─────────
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = crypto.randomBytes(16);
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
  return JSON.parse(out.subarray(0, out.length - 1).toString('utf8'));
}
const arrivals = []; // { target, payload }
const mock = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    arrivals.push({ target: decodeURIComponent(req.url.split('/').pop()), payload: decrypt(Buffer.concat(chunks)) });
    setTimeout(() => { res.writeHead(201); res.end(); }, MOCK_DELAY_MS);
  });
});

const b64url = (buf) => Buffer.from(buf).toString('base64url');
let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function post(path, body, headers = {}) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, ms: Date.now() - t0 };
}
async function register(ident) {
  const token = JSON.stringify({
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/${encodeURIComponent(ident.id)}`,
    keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(authSecret) },
  });
  const timestamp = new Date().toISOString();
  const signature = await sign(ident, pushSignedStringV2('push-register', [ident.id, 'webpush', timestamp, token]));
  // `reveal: 'full'` — genau die private Einstellung, die früher an jeden ging.
  return post('/push/register', { device_id: ident.id, token, provider: 'webpush', signature, timestamp, sig_v: 2, public_key_jwk: ident.jwk, prefs: { reveal: 'full' } });
}
// 2955 (B/C): mirrors sendWakeup / sendTestWakeup — the v2 string
// covers kind, test and delay_ms (an unsigned kind is ignored by the server).
async function wakeup(sender, targetId, kind = 'message', extra = {}) {
  const timestamp = new Date().toISOString();
  const test = extra.test === true ? '1' : '0';
  const delay = String(Math.floor(Number(extra.delay_ms)) || 0);
  const signature = await sign(sender, `aregoland/push-wakeup/v2|${sender.id}|${targetId}|${timestamp}|${kind}|${test}|${delay}`);
  return post('/push/wakeup', { device_id: sender.id, target_device_id: targetId, signature, timestamp, kind, sig_v: 2, public_key_jwk: sender.jwk, ...extra });
}
/** Ein Fremder, der nur die ID kennt: frisches Schlüsselpaar, frischer Absender-Topf. */
async function stranger(targetId, kind = 'message') {
  return wakeup(await makeIdentity(), targetId, kind);
}
async function waitFor(pred, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return pred();
}
const to = (id) => arrivals.filter((a) => a.target === id);

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

let crashed = false;
const sockets = [];
try {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw new Error('server not ready');

  const withPush = await makeIdentity();
  const withoutPush = await makeIdentity();
  const nobody = await makeIdentity(); // nie beim Server gewesen
  await check('Ziel meldet sich für Weckrufe an', async () => {
    const r = await register(withPush);
    assertEq(r.status, 200, 'status');
  });

  // ── A: keine Auskunft ──────────────────────────────────────────────────────
  let replies = null;
  await check('A1 Antwort ist für Ziel mit, ohne Anmeldung und erfundene ID Wort für Wort gleich', async () => {
    replies = {
      withPush: await stranger(withPush.id),
      withoutPush: await stranger(withoutPush.id),
      nobody: await stranger(nobody.id),
    };
    for (const [k, r] of Object.entries(replies)) assertEq(r.status, 200, `${k} status`);
    assertEq(replies.withPush.text, replies.withoutPush.text, 'mit vs. ohne Anmeldung');
    assertEq(replies.withPush.text, replies.nobody.text, 'mit Anmeldung vs. erfundene ID');
  });
  await check('A1 … und sie nennt weder Anzeige-Stufe noch Anmeldung', async () => {
    assertEq(replies.withPush.text, JSON.stringify({ ok: true }), 'Antwort');
  });
  await check('A1 Gegenprobe: der Weckruf an das angemeldete Ziel ging trotzdem raus', async () => {
    assertEq(await waitFor(() => to(withPush.id).length === 1), true, 'Push am Endpunkt');
  });
  await check(`A2 gleiche Zeit: die Antwort wartet nicht auf den Push-Dienst (${MOCK_DELAY_MS} ms)`, async () => {
    const a = await stranger(withPush.id);
    const b = await stranger(withoutPush.id);
    if (a.ms >= MOCK_DELAY_MS / 2) throw new Error(`Ziel mit Anmeldung: ${a.ms} ms`);
    if (b.ms >= MOCK_DELAY_MS / 2) throw new Error(`Ziel ohne Anmeldung: ${b.ms} ms`);
  });
  await check('A3 Selbst-Test ohne Anmeldung liest weiter „no_tokens"', async () => {
    const r = await wakeup(withoutPush, withoutPush.id, 'message', { test: true });
    assertEq(r.status, 200, 'status');
    assertEq(JSON.parse(r.text).reason, 'no_tokens', 'reason');
  });
  await check('A3 Selbst-Test mit Anmeldung: kein „no_tokens"', async () => {
    const r = await wakeup(withPush, withPush.id, 'message', { test: true });
    assertEq(r.status, 200, 'status');
    assertEq(JSON.parse(r.text).reason, undefined, 'reason');
    assertEq(JSON.parse(r.text).reveal, undefined, 'reveal');
  });

  // ── B: kein Dauerton, nichts verschluckt ───────────────────────────────────
  const target = await makeIdentity();
  await register(target);
  let burst = null;
  await check('B1 sechs Fremde gleichzeitig: alle sechs kommen an, drei mit Ton, drei still', async () => {
    burst = await Promise.all(Array.from({ length: 6 }, () => stranger(target.id)));
    assertEq(await waitFor(() => to(target.id).length === 6), true, `angekommen (${to(target.id).length})`);
    const quiet = to(target.id).filter((a) => a.payload.quiet === true).length;
    assertEq(quiet, 3, 'still');
    for (const a of to(target.id)) assertEq(a.payload.kind, 'message', 'kind');
  });
  await check('B2 Kontakt-Anfrage: nicht still wegen der Nachrichten-Flut, über ihrer eigenen Grenze still und zugestellt', async () => {
    for (let i = 0; i < 4; i++) assertEq((await stranger(target.id, 'contact')).status, 200, 'status');
    assertEq(await waitFor(() => to(target.id).length === 10), true, `angekommen (${to(target.id).length})`);
    const contacts = to(target.id).filter((a) => a.payload.kind === 'contact');
    assertEq(contacts.length, 4, 'alle vier Anfragen zugestellt');
    assertEq(contacts.filter((a) => a.payload.quiet === true).length, 1, 'still');
  });
  await check('B3 die Antwort verrät nicht, ob gedrosselt wurde', async () => {
    for (const r of burst) assertEq(r.text, replies.withPush.text, 'Antwort');
  });
  await check('B4 stiller Rückzug und Rück-Weckruf verbrauchen keinen Ton-Platz', async () => {
    const t = await makeIdentity();
    await register(t);
    for (const kind of ['revoke', 'revoke', 'revoke', 'deliver', 'deliver']) await stranger(t.id, kind);
    await stranger(t.id, 'message');
    assertEq(await waitFor(() => to(t.id).length === 6), true, 'angekommen');
    const msg = to(t.id).find((a) => a.payload.kind === 'message');
    assertEq(msg.payload.quiet, undefined, 'Nachricht hörbar');
    for (const a of to(t.id)) assertEq(a.payload.quiet, undefined, `${a.payload.kind} ohne quiet`);
  });
  await check('B5 ein gesperrter Absender verbraucht keinen Ton-Platz', async () => {
    const t = await makeIdentity();
    const banned = await makeIdentity();
    sockets.push(await online(TEST_PORT, t, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, banned, { fsk: 18 }));
    await register(t);
    const timestamp = Date.now();
    const signature = await sign(t, `contact-ban-set|${t.id}|${banned.id}|${timestamp}`);
    const ban = await post('/contact-ban', { target_id: banned.id, timestamp, signature, blocker_public_key_jwk: t.jwk }, { 'x-aregoland-id': t.id });
    assertEq(ban.status, 200, 'Sperre');
    for (let i = 0; i < 4; i++) assertEq((await wakeup(banned, t.id)).status, 200, 'gesperrter Weckruf');
    await stranger(t.id);
    assertEq(await waitFor(() => to(t.id).length === 1), true, 'nur der Fremde kam an');
    await new Promise((r) => setTimeout(r, 300));
    assertEq(to(t.id).length, 1, 'vom Gesperrten nichts');
    assertEq(to(t.id)[0].payload.quiet, undefined, 'Fremder hörbar');
  });
  await check('B6 Selbst-Test bleibt über der Grenze hörbar', async () => {
    const before = to(target.id).length;
    const r = await wakeup(target, target.id, 'message', { test: true });
    assertEq(r.status, 200, 'status');
    assertEq(await waitFor(() => to(target.id).length === before + 1), true, 'angekommen');
    const p = to(target.id)[before].payload;
    assertEq(p.test, true, 'test');
    assertEq(p.quiet, undefined, 'quiet');
  });
  await check('B7 ein lebhaftes Haus macht die Direktnachricht nicht stumm — und umgekehrt', async () => {
    const t = await makeIdentity();
    await register(t);
    for (let i = 0; i < 5; i++) await stranger(t.id, 'space');
    await stranger(t.id, 'message');
    assertEq(await waitFor(() => to(t.id).length === 6), true, 'angekommen');
    const spaceQuiet = to(t.id).filter((a) => a.payload.kind === 'space' && a.payload.quiet === true).length;
    assertEq(spaceQuiet, 2, 'Haus über seiner Grenze still');
    assertEq(to(t.id).find((a) => a.payload.kind === 'message').payload.quiet, undefined, 'Direktnachricht hörbar');
    // Und der volle Direkt-Topf aus B1 lässt das Haus beim selben Ziel hörbar.
    const before = to(target.id).length;
    await stranger(target.id, 'space');
    assertEq(await waitFor(() => to(target.id).length === before + 1), true, 'angekommen');
    assertEq(to(target.id)[before].payload.quiet, undefined, 'Haus hörbar trotz vollem Direkt-Topf');
  });
  await check('B8 Nachrichten-Flut lässt den Verwalter-Ruf hörbar, Anfrage-Flut die Nachricht, Geteiltes beide', async () => {
    const a = await makeIdentity();
    await register(a);
    for (let i = 0; i < 5; i++) await stranger(a.id, 'message');
    for (let i = 0; i < 5; i++) await stranger(a.id, 'calendar');
    await stranger(a.id, 'family');
    assertEq(await waitFor(() => to(a.id).length === 11), true, 'angekommen');
    assertEq(to(a.id).find((x) => x.payload.kind === 'family').payload.quiet, undefined, 'Verwalter-Ruf hörbar');
    const b = await makeIdentity();
    await register(b);
    for (let i = 0; i < 5; i++) await stranger(b.id, 'contact');
    for (let i = 0; i < 5; i++) await stranger(b.id, 'task');
    await stranger(b.id, 'message');
    assertEq(await waitFor(() => to(b.id).length === 11), true, 'angekommen');
    assertEq(to(b.id).find((x) => x.payload.kind === 'message').payload.quiet, undefined, 'Nachricht hörbar');
  });
  await check('B9 Obergrenze eines Fremden, der alle Arten flutet: zwölf Töne je Ziel, der Rest still und zugestellt', async () => {
    const t = await makeIdentity();
    await register(t);
    const kinds = ['message', 'file', 'contact', 'family', 'guardian', 'calendar', 'task', 'list', 'moment', 'space'];
    for (let round = 0; round < 4; round++) for (const kind of kinds) await stranger(t.id, kind);
    assertEq(await waitFor(() => to(t.id).length === 40), true, `angekommen (${to(t.id).length})`);
    assertEq(to(t.id).filter((x) => x.payload.quiet !== true).length, 12, 'hörbar');
  });
  // ── C: der Verwalter-Weg ─────────────────────────────────────────────────
  const guardian = await makeIdentity();
  const kid = await makeChildIdentity();
  sockets.push(await online(TEST_PORT, guardian, { fsk: 18 }));
  sockets.push(await online(TEST_PORT, kid, { fsk: 0 }));
  await check('C  Kind mit Verwalter verknüpft, beide für Weckrufe angemeldet', async () => {
    assertEq((await post('/child-link', await signChildLink(kid, guardian))).status, 200, 'child-link');
    assertEq((await register(guardian)).status, 200, 'Verwalter angemeldet');
    assertEq((await register(kid)).status, 200, 'Kind angemeldet');
  });
  await check('C1 Kontaktanfragen- und Nachrichten-Flut auf den Verwalter: der Ruf des Kindes klingelt', async () => {
    for (let i = 0; i < 4; i++) await stranger(guardian.id, 'contact');
    for (let i = 0; i < 4; i++) await stranger(guardian.id, 'message');
    assertEq(await waitFor(() => to(guardian.id).length === 8), true, 'Flut angekommen');
    assertEq(to(guardian.id).filter((a) => a.payload.quiet === true).length, 2, 'Flut ist über der Grenze (Gegenprobe)');
    assertEq((await wakeup(kid, guardian.id, 'family')).status, 200, 'status');
    assertEq((await wakeup(kid, guardian.id, 'message')).status, 200, 'status');
    assertEq(await waitFor(() => to(guardian.id).length === 10), true, 'angekommen');
    for (const a of to(guardian.id).slice(8)) assertEq(a.payload.quiet, undefined, `Kind ${a.payload.kind} hörbar`);
  });
  await check('C2 Gegenrichtung: Flut auf das Kind, der Ruf des Verwalters klingelt', async () => {
    for (let i = 0; i < 4; i++) await stranger(kid.id, 'contact');
    assertEq(await waitFor(() => to(kid.id).length === 4), true, 'Flut angekommen');
    assertEq(to(kid.id).filter((a) => a.payload.quiet === true).length, 1, 'Flut ist über der Grenze (Gegenprobe)');
    assertEq((await wakeup(guardian, kid.id, 'family')).status, 200, 'status');
    assertEq(await waitFor(() => to(kid.id).length === 5), true, 'angekommen');
    assertEq(to(kid.id)[4].payload.quiet, undefined, 'Verwalter hörbar');
  });
  await check('C3 kein Orakel: das Kind bekommt die Antwort eines Fremden, ebenso schnell', async () => {
    const fromKid = await wakeup(kid, guardian.id, 'family');
    const fromStranger = await stranger(guardian.id, 'family');
    assertEq(fromKid.text, fromStranger.text, 'Antwort');
    if (fromKid.ms >= MOCK_DELAY_MS / 2) throw new Error(`Kind: ${fromKid.ms} ms`);
    if (fromStranger.ms >= MOCK_DELAY_MS / 2) throw new Error(`Fremder: ${fromStranger.ms} ms`);
  });
  await check('C4 der Topf hängt an der Beziehung, nicht an kind: ein Fremder mit family bleibt still', async () => {
    const before = to(guardian.id).length;
    for (let i = 0; i < 4; i++) await stranger(guardian.id, 'family');
    assertEq(await waitFor(() => to(guardian.id).length === before + 4), true, 'angekommen');
    assertEq(to(guardian.id).slice(before).filter((a) => a.payload.quiet !== true).length, 0, 'Fremder hörbar');
  });
  await check('D1 die Antwort an einen Fremden steht im Handler vor jeder Frage an das Ziel', async () => {
    const src = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
    const start = src.indexOf("if (req.method === 'POST' && req.url === '/push/wakeup')");
    const end = src.indexOf("if (req.method === 'POST' && req.url === '/push/sync-wakeup')", start);
    if (!warnPoint(start >= 0 && end >= 0, 'D1 Handler nicht gefunden')) return;
    const block = src.slice(start, end);
    const at = (needle) => {
      const i = block.indexOf(needle);
      warnPoint(i >= 0, `D1 nicht im Handler: ${needle}`);
      return i;
    };
    const reply = at("if (!isSelf) {\n        res.writeHead(200, { 'Content-Type': 'application/json' });\n        res.end(JSON.stringify({ ok: true }));");
    if (reply < 0) return;
    for (const q of ['isContactBanned(', 'FROM push_tokens', 'isWakeupGuardianBond(', 'takeRateSlot(wakeupAudibleByTarget']) {
      const i = at(q);
      if (i >= 0) warnPoint(i >= reply, `D1 ${q} steht vor der Antwort`);
    }
  });
} catch (err) {
  crashed = true;
  console.error('\n' + (err?.message || err));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  mock.close();
  mock.closeAllConnections?.();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(!crashed && checksFail === 0 ? 0 : 1);
}
