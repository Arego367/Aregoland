// Aufgabe 1262 (Schritt C) — der Abo-Feed liefert nur, solange das Haus offen
// im Verzeichnis steht.
//
// DIE FRAGE AUS DEM DECKBLATT war: „ein Rauswurf entwertet das Abo-Token nicht,
// wer es hat, liest die Haus-Termine weiter". Nachgesehen: Mitgliedschaft ist
// hier gar nicht die Frage und darf es auch nicht werden. `POST
// /spaces/:id/subscribe` verlangt ein oeffentlich gelistetes Haus und (seit
// 2944r) eine belegte Sitzung mit ausreichender Stufe — das Token selbst bleibt
// ohne Geraet —, und ausgeliefert wird ausschliesslich, was Gruender
// oder Admin selbst als oeffentlich markiert haben (`is_public = 1`). Ein
// Rausgeworfener liest hier also nichts, was er nicht auch als voelliger
// Fremder laese — und ein Mitglieds-Check waere ein Server, der ueber den
// Zugang zu oeffentlichen Daten entscheidet, also genau der Hebel, den es bei
// uns nicht gibt (S11).
//
// DER ECHTE FEHLER lag daneben, in derselben Klasse „ein Widerruf kommt nicht
// an": die Verzeichnis-Bedingung wurde nur beim ABONNIEREN geprueft, nie beim
// ABHOLEN. Faellt ein Haus aus dem Verzeichnis — ruhende Seite, Inaktivitaets-
// Loeschung —, bleiben Abo-Token und Termin-Schnappschuss bis zum naechsten
// stuendlichen Wartungslauf stehen, und `GET /calendar-feed` lieferte in diesem
// Fenster weiter aus. Der ICS-Feed nebenan prueft dieselbe Bedingung seit jeher
// und antwortet sofort 404 — derselbe Datenbestand, zwei verschiedene
// Antworten. Entwertet wird das Token damit vom HAUS (es steht nicht mehr im
// Verzeichnis), nicht vom Server.
//
// Geprueft wird:
//   1. gelistetes Haus                 → 200, oeffentlicher Termin kommt.
//   2. nicht-oeffentlicher Termin      → kommt NIE mit (Bestandsschutz 366f).
//   3. falsches Token                  → 403 invalid token.
//   4. Haus auf `oeffentlich = 0`      → 404, obwohl Token und Feed noch stehen.
//   5. Haus ganz aus dem Verzeichnis   → 404, ebenfalls mit stehendem Token.
//   6. wieder gelistet                 → 200, dasselbe Token traegt wieder.
//
// Die Faelle 4 und 5 setzen den Zustand direkt in der Datenbank, weil ihn sonst
// nur ein zeitgesteuerter Wartungslauf herstellt (die Ruhe-Frist einer Seite).
// Genau dieser Zustand ist der Fehler; ihn ueber `DELETE /spaces/:id`
// nachzustellen ginge NICHT — der Abbau raeumt Token und Feed mit weg, die
// Antwort waere dann 403 statt 404 und der Lauf bliebe auch ohne den Riegel
// gruen. WAL erlaubt den zweiten Prozess auf derselben Datei (siehe db.js).
//
// Lauf: `node signaling-server/calendar-feed-listing.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('calendar-feed-listing-smoke.db');
const TEST_PORT = await smokePort();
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
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende Verify-Pfad greift.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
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
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId: await deriveDeviceId(publicKeyJwk) };
}

// Ein oeffentliches Haus veroeffentlicht nur, wer FSK 16+ hat (1057c) — die ID
// muss vor dem Server-Start in der Hand-Freischalt-Liste stehen.
const founder = await generateIdentity();
// 2944r: ein Konto ohne Stufe (0) — darf ein Haus über 0 nicht abonnieren.
const kind = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  let db = null;
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-1262c');
    const sessions = {};
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey },
      { fsk: 18, onAuthOk: (m) => { sessions.founder = m.session_token ?? ''; } }));
    sockets.push(await online(TEST_PORT, { id: kind.deviceId, jwk: kind.publicKeyJwk, priv: kind.privateKey },
      { fsk: 0, onAuthOk: (m) => { sessions.kind = m.session_token ?? ''; } }));
    const subscribe = (who) => fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscribe`, {
      method: 'POST', headers: who ? { 'x-session-token': sessions[who] } : {},
    });

    await check('setup: oeffentliches Haus registrieren', async () => {
      const ts = Date.now();
      const sig = await signCanonical(founder.privateKey, `register-space|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space_id: spaceId, name: 'Smoke-Haus', gruender_id: founder.deviceId, signature: sig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    // Ein oeffentlicher und ein nicht-oeffentlicher Termin — der zweite darf den
    // anonymen Abholweg nie erreichen (Bestandsschutz aus 366f).
    const events = [
      { post_id: 'post-mufa0101', title: 'Sommerfest', event_date: '2026-07-01', public: true },
      { post_id: 'post-mufa0102', title: 'Vorstandssitzung', event_date: '2026-07-02', public: false },
    ];
    await check('setup: Termin-Schnappschuss pushen (gruender-signiert)', async () => {
      const ts = Date.now();
      const eventsJson = JSON.stringify(events);
      const sig = await signCanonical(founder.privateKey, `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${eventsJson}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: eventsJson, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    let subToken = null;
    await check('2944r: abonnieren ohne belegte Sitzung → 401', async () => {
      const res = await subscribe(null);
      assertEq(res.status, 401, 'status');
    });

    await check('2944r: Konto unter der Hausstufe → 403, keine Termine', async () => {
      const res = await subscribe('kind');
      assertEq(res.status, 403, 'status');
      const body = await res.json();
      assertEq(body.error, 'fsk_zu_niedrig', 'error');
      assertTrue(!('events' in body), 'Termine mitgekommen');
    });

    await check('setup: abonnieren (keine Mitgliedschaft, das Token bleibt ohne Geraet)', async () => {
      const res = await subscribe('founder');
      assertEq(res.status, 200, 'status');
      const body = await res.json();
      assertTrue(typeof body.sub_token === 'string' && body.sub_token.length > 0, 'sub_token fehlt');
      subToken = body.sub_token;
    });

    const feed = (token) => fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-feed?token=${encodeURIComponent(token)}`);

    await check('1. gelistetes Haus: der oeffentliche Termin kommt', async () => {
      const res = await feed(subToken);
      assertEq(res.status, 200, 'status');
      const body = await res.json();
      assertTrue(body.events.some((e) => e.post_id === 'post-mufa0101'), 'oeffentlicher Termin fehlt');
    });

    await check('2. der nicht-oeffentliche Termin kommt NIE mit', async () => {
      const res = await feed(subToken);
      const body = await res.json();
      assertTrue(!body.events.some((e) => e.post_id === 'post-mufa0102'), 'interner Termin ist mitgekommen');
    });

    await check('3. falsches Token → 403', async () => {
      const res = await feed('deadbeef');
      assertEq(res.status, 403, 'status');
    });

    db = new Database(TEST_DB);
    const tokenSteht = () =>
      db.prepare('SELECT COUNT(*) AS n FROM calendar_subscriptions WHERE sub_token = ?').get(subToken).n === 1;
    const feedSteht = () =>
      db.prepare('SELECT COUNT(*) AS n FROM calendar_feed WHERE space_id = ?').get(spaceId).n > 0;

    await check('2944r: gespeichert wird die Stufe, keine Geraete-ID', async () => {
      const row = db.prepare('SELECT * FROM calendar_subscriptions WHERE sub_token = ?').get(subToken);
      assertEq(row.fsk_level, 18, 'fsk_level');
      assertTrue(!Object.values(row).some((v) => v === founder.deviceId), 'Geraete-ID im Abo');
    });

    await check('2944r: Abo mit Stufe unter dem Haus → 403 beim Abholen', async () => {
      db.prepare('UPDATE calendar_subscriptions SET fsk_level = 0 WHERE sub_token = ?').run(subToken);
      const res = await feed(subToken);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json()).error, 'fsk_zu_niedrig', 'error');
      // 2944ab: Alt-Abo ohne Stufe = unbekannt, nicht 0 — es wird weiter
      // beliefert, bis die neue App es mit Stufe neu abonniert.
      db.prepare('UPDATE calendar_subscriptions SET fsk_level = NULL WHERE sub_token = ?').run(subToken);
      assertEq((await feed(subToken)).status, 200, 'Alt-Abo ohne Stufe bleibt');
      db.prepare('UPDATE calendar_subscriptions SET fsk_level = 18 WHERE sub_token = ?').run(subToken);
      assertEq((await feed(subToken)).status, 200, 'Gegenprobe mit Stufe 18');
    });

    await check('4. Haus auf `oeffentlich = 0` → 404, obwohl Token und Feed noch stehen', async () => {
      db.prepare('UPDATE public_spaces SET oeffentlich = 0 WHERE space_id = ?').run(spaceId);
      // Die Gegenprobe zum Fall: waere hier schon aufgeraeumt, pruefte der Lauf
      // das Aufraeumen statt den Riegel — und bliebe auch ohne ihn gruen.
      assertTrue(tokenSteht(), 'Vorbedingung: das Abo-Token muss noch stehen');
      assertTrue(feedSteht(), 'Vorbedingung: der Termin-Schnappschuss muss noch stehen');
      const res = await feed(subToken);
      assertEq(res.status, 404, 'status');
    });

    await check('5. Haus ganz aus dem Verzeichnis → 404, Token steht weiter', async () => {
      db.prepare('DELETE FROM public_spaces WHERE space_id = ?').run(spaceId);
      assertTrue(tokenSteht(), 'Vorbedingung: das Abo-Token muss noch stehen');
      assertTrue(feedSteht(), 'Vorbedingung: der Termin-Schnappschuss muss noch stehen');
      const res = await feed(subToken);
      assertEq(res.status, 404, 'status');
    });

    await check('6. wieder gelistet → dasselbe Token traegt wieder', async () => {
      const ts = Date.now();
      const sig = await signCanonical(founder.privateKey, `register-space|${spaceId}|${founder.deviceId}|${ts}`);
      const reg = await fetch(`${BASE}/spaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space_id: spaceId, name: 'Smoke-Haus', gruender_id: founder.deviceId, signature: sig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(reg.status, 200, 'register status');
      const res = await feed(subToken);
      assertEq(res.status, 200, 'status');
      const body = await res.json();
      assertTrue(body.events.some((e) => e.post_id === 'post-mufa0101'), 'oeffentlicher Termin fehlt');
    });
  } finally {
    try { db?.close(); } catch {}
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 150));
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
    if (checksFail > 0) {
      console.error('\n--- Server-Ausgabe ---');
      for (const [k, v] of childOutput) console.error(`[${k}] ${v.trimEnd()}`);
    }
  }
}

await run();
console.log(`\n${checksOk} gruen, ${checksFail} rot.`);
process.exit(checksFail === 0 ? 0 : 1);
