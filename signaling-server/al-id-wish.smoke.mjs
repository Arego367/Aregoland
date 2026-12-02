// Korrektheits-Regression Aufgabe 1001b — Ein Erwachsener sucht sich seine AL-ID
// selbst aus, statt die nächste Nummer vom Zähler zu bekommen.
//
// Aras' Regeln: erst ab FSK 18 (Kinder und Jugendliche können sich nichts
// wünschen), mindestens fünf Zeichen (alles darunter ist Vorrat, den nur wir
// vergeben), alle Buchstaben erlaubt — dagegen halten die beiden Sperrlisten
// (verboten/reserviert, 1001a), geprüft in vereinheitlichter Form.
//
// Der Wunsch läuft durch dieselbe Funktion wie der Wechsel (changeAlIdForAccount):
// Sperrfrist, Anker-Schwenk und das Nachziehen aller Konto-Geräte sind dasselbe,
// nur die Herkunft der Nummer ist verschieden.
//
// Geprüft:
//   1. Ohne/mit fremder Signatur, mit umgebogenem Zeitstempel und mit umgebogener
//      AL-ID abgelehnt — die gewünschte ID ist mitsigniert.
//   2. FSK 18 wird server-autoritativ aus user_auth geprüft: ein Konto unter 18
//      wird abgelehnt, und der Aufruf kann seine Stufe nicht mitbringen.
//   3. Zu kurz (< 5), zu lang, unmögliche Zeichen → je ein eigener Grund.
//   4. Beide Sperrlisten greifen und melden nach außen dasselbe: `blocked`.
//      Auch `Areg0` mit der Null prallt ab, genau wie `AREGO`.
//   5. Schon vergeben → 409, auch quer über die Schreibweise (AL-LOL/AL-101).
//   6. Erfolg: alle Geräte des Kontos tragen die neue ID, /whoami liefert sie,
//      der Anker ist geschwenkt, die alte ID hängt nirgends mehr.
//   7. Sperrfrist: zweiter Wunsch innerhalb 24 h → 429. Sie ist mit dem Wechsel
//      GETEILT — sonst käme man über Wunsch/Wechsel im Wechselschritt beliebig
//      oft an eine neue AL-ID.
//   8. Ein ABGELEHNTER Wunsch verbraucht die Sperrfrist nicht.
//   9. Der Zähler vergibt eine ausgesuchte AL-ID später nicht ein zweites Mal.
//  10. Speicher-Gerät (Nest) und Gerät ohne AL-ID können nichts wünschen — der
//      Wunsch ist kein zweiter Vergabe-Weg.
//  11. Die Sofort-Auskunft (/identity/al-id-available): ohne Session-Token dicht,
//      unter FSK 18 dicht, sonst mit demselben Urteil wie beim Setzen — und
//      gebremst (60 je Minute je Konto-Gerät, 2941h).
//
// Lauf: node signaling-server/al-id-wish.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signStorageLink, signAlIdWish, signAlIdChange, signWsAuth, whoamiOwnerRequest,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-wish-smoke.db');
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
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoamiAlId(identity) {
  const init = await whoamiOwnerRequest(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, init);
  return (await r.json().catch(() => null))?.al_id ?? null;
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
// Setzt die FSK-Stufe so, wie der Server sie kennt — direkt in user_auth. Genau
// dort liest getAccountFsk, und genau darum kann ein Aufruf sie nicht mitbringen.
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET fsk_stufe = excluded.fsk_stufe`
  ).run(deviceId, stufe, new Date().toISOString()));
}
// Sperrfrist zurückdrehen, damit der nächste Wunsch/Wechsel wieder darf.
function sperrfristAufheben(eudiHash, deviceId) {
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => {
    s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, eudiHash);
    s.prepare(`UPDATE al_id_registry SET changed_at = ? WHERE device_id = ?`).run(longAgo, deviceId);
  });
}
// Meldet ein Gerät per WS an (signiert) und liefert das Session-Token aus dem
// auth_ok — der Ausweis für die Sofort-Auskunft.
async function sessionToken(identity, fsk = 18) {
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden — darum erst nach dem
  // Öffnen und auf demselben Socket gebaut (vorher: vorab signiert im Cache).
  const proof = await signWsAuth(identity, ws);
  const authOk = await new Promise((done) => {
    const timer = setTimeout(() => done(null), 2500);
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.type === 'auth_ok') { clearTimeout(timer); done(m); }
    });
    ws.send(JSON.stringify({ type: 'auth', deviceId: identity.id, fsk_stufe: fsk, publicKeyJwk: identity.jwk, ...proof }));
  });
  try { ws.close(); } catch {}
  return authOk?.session_token ?? null;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI = 'eudi-hash-1001b-wunsch';

  // Zwei Geräte an EINEM Konto — damit prüfbar ist, dass die gewünschte AL-ID auf
  // ALLEN Geräten des Menschen landet.
  const a = await makeIdentity();
  const b = await makeIdentity();
  const startAlId = (await post('/identity/link', await signIdentityLink(a, EUDI, { device_name: 'Handy A' }))).json?.al_id;
  assertEq(typeof startAlId === 'string' && startAlId.startsWith('AL-'), true, `0 Konto hat eine AL-ID (${startAlId})`);
  assertEq((await post('/identity/link', await signIdentityLink(b, EUDI, { device_name: 'Tablet B' }))).json?.al_id,
    startAlId, '0 zweites Gerät trägt dieselbe');
  setFsk(a.id, 18);
  setFsk(b.id, 18);

  // ── 1) Ohne Nachweis geht nichts, und die gewünschte ID ist mitsigniert. ───
  assertEq((await post('/identity/wish-al-id', { device_id: a.id, al_id: 'BANANE' })).status, 400,
    '1 Wunsch ohne Signatur abgelehnt');
  const fremd = await makeIdentity();
  const gefaelscht = await signAlIdWish(fremd, 'BANANE');
  gefaelscht.device_id = a.id; // fremd signiert, auf A umgebogen
  assertEq((await post('/identity/wish-al-id', gefaelscht)).status, 403, '1 fremde Signatur abgelehnt');
  assertEq((await post('/identity/wish-al-id',
    await signAlIdWish(a, 'BANANE', { signedTimestamp: new Date(Date.now() - 1000).toISOString() }))).status, 403,
    '1 umgebogener Zeitstempel abgelehnt');
  // Der entscheidende Fall: signiert wurde ein harmloser Wunsch, gesendet ein
  // anderer. Ohne mitsignierte AL-ID käme das durch.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ANDERE', { signedAlId: 'BANANE' }))).status, 403,
    '1 umgebogene AL-ID abgelehnt (ID ist mitsigniert)');
  assertEq(await whoamiAlId(a), startAlId, '1 AL-ID nach den abgelehnten Versuchen unverändert');

  // ── 2) FSK 18 — server-autoritativ. ───────────────────────────────────────
  // Das Konto steht auf 16; der Aufruf selbst kann daran nichts ändern, er trägt
  // gar kein FSK-Feld. Das ist die einzige Stelle, die Kinder fernhält.
  setFsk(a.id, 16);
  setFsk(b.id, 16);
  const zuJung = await post('/identity/wish-al-id', await signAlIdWish(a, 'BANANE'));
  assertEq(zuJung.status, 403, '2 unter FSK 18 abgelehnt');
  assertEq(zuJung.json?.error, 'not_adult', '2 mit klarem Grund');
  // Gegenprobe: dasselbe Konto auf 18 → derselbe Aufruf geht durch (Schritt 6).
  setFsk(a.id, 18);
  setFsk(b.id, 18);

  // ── 3) Länge und Zeichen. ─────────────────────────────────────────────────
  for (const [wunsch, grund] of [
    ['ABCD', 'too_short'],          // vier Zeichen — Vorrat, nur von uns vergeben
    ['AL-ABCD', 'too_short'],       // mitgetipptes Präfix zählt nicht mit
    ['ABCDEFGHJKMNPQRSTVWXYZ0123456789A', 'too_long'],  // 33 — eins über AL_ID_WISH_MAX_LEN (1100e)
    ['MEIN-ID', 'invalid'],         // Bindestrich
    ['MEIN ID', 'invalid'],         // Leerzeichen
    ['MÜNCHEN', 'invalid'],         // Umlaut
  ]) {
    const r = await post('/identity/wish-al-id', await signAlIdWish(a, wunsch));
    assertEq(r.status, 400, `3 „${wunsch}" abgelehnt`);
    assertEq(r.json?.error, grund, `3 „${wunsch}" mit Grund`);
  }

  // ── 4) Beide Sperrlisten — nach außen derselbe Grund. ─────────────────────
  for (const wunsch of [
    'ARSCHLOCH',  // Liste 1, verboten
    'FUCKYOU',    // Liste 1, englisch
    'AREGOX',     // Liste 2, reserviert
    'Areg0X',     // dieselbe in vereinheitlichter Form — muss genauso abprallen
    'SUPPORT',    // Liste 2, unser eigener Name
  ]) {
    const r = await post('/identity/wish-al-id', await signAlIdWish(a, wunsch));
    assertEq(r.status, 400, `4 „${wunsch}" abgelehnt`);
    assertEq(r.json?.error, 'blocked', `4 „${wunsch}" mit Grund (welche Liste, sagt der Server nicht)`);
  }

  // ── 5) Schon vergeben — auch quer über die Schreibweise. ──────────────────
  // Eine von Hand vergebene Nummer besetzen und beide Schreibweisen versuchen.
  withDb((s) => s.prepare(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'person', 0, ?)`
  ).run('fremder-besitzer', 'AL-KL01A', new Date().toISOString()));
  for (const wunsch of ['KL01A', 'KLOIA', 'kl01a']) {
    const r = await post('/identity/wish-al-id', await signAlIdWish(a, wunsch));
    assertEq(r.status, 409, `5 „${wunsch}" ist vergeben`);
    assertEq(r.json?.error, 'taken', `5 „${wunsch}" mit Grund`);
  }
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, startAlId))).json?.error, 'taken',
    '5 auch die eigene aktuelle AL-ID gilt als vergeben');

  // ── 6) Erfolg. ────────────────────────────────────────────────────────────
  const wunsch = await post('/identity/wish-al-id', await signAlIdWish(a, 'Bananenbr'));
  assertEq(wunsch.status, 200, '6 zulässiger Wunsch angenommen');
  assertEq(wunsch.json?.al_id, 'AL-BANANENBR', '6 gespeichert in Großbuchstaben, ohne doppeltes Präfix');
  assertEq(await whoamiAlId(a), 'AL-BANANENBR', '6 /whoami des wünschenden Geräts liefert sie');
  assertEq(await whoamiAlId(b), 'AL-BANANENBR', '6 Geschwister-Gerät B trägt dieselbe');
  withDb((s) => {
    assertEq(s.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.al_id, 'AL-BANANENBR',
      '6 Anker auf die gewünschte AL-ID geschwenkt');
    assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.n, 1,
      '6 weiterhin genau EINE Anker-Zeile (keine Historie)');
    assertEq(s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_registry reg
         JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
        WHERE eil.eudi_hash = ? AND reg.al_id = ?`).get(EUDI, startAlId)?.n, 0,
      '6 die alte AL-ID hängt an keinem Konto-Gerät mehr');
  });

  // ── 7) Sperrfrist — geteilt mit dem Wechsel. ──────────────────────────────
  const zuFrueh = await post('/identity/wish-al-id', await signAlIdWish(b, 'ZWEITER'));
  assertEq(zuFrueh.status, 429, '7 zweiter Wunsch innerhalb 24 h abgelehnt');
  assertEq(zuFrueh.json?.error, 'change_too_soon', '7 mit klarem Grund');
  assertEq((await post('/identity/change-al-id', await signAlIdChange(b))).status, 429,
    '7 auch der Wechsel ist gesperrt — eine Frist für beide Wege');
  assertEq(await whoamiAlId(a), 'AL-BANANENBR', '7 AL-ID nach den abgelehnten Versuchen unverändert');

  // ── 8) Ein abgelehnter Wunsch verbraucht die Sperrfrist nicht. ────────────
  sperrfristAufheben(EUDI, a.id);
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ARSCHLOCH'))).json?.error, 'blocked',
    '8 gesperrter Wunsch abgelehnt');
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ABC'))).json?.error, 'too_short',
    '8 zu kurzer Wunsch abgelehnt');
  const nachAblehnung = await post('/identity/wish-al-id', await signAlIdWish(a, 'ZWEITER'));
  assertEq(nachAblehnung.status, 200, '8 danach geht ein zulässiger Wunsch sofort — Frist unverbraucht');
  assertEq(nachAblehnung.json?.al_id, 'AL-ZWEITER', '8 mit der gewünschten ID');

  // ── 9) Der Zähler vergibt eine ausgesuchte AL-ID nicht ein zweites Mal. ───
  // Der Zähler wird genau vor die gewünschte Nummer gestellt und muss darüber
  // hinweggehen — sonst trügen zwei Menschen dieselbe AL-ID.
  const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const crockfordSeq = (s) => [...s].reduce((n, c) => n * 32 + CROCKFORD.indexOf(c), 0);
  const crockford = (n) => { let out = ''; while (n > 0) { out = CROCKFORD[n % 32] + out; n = Math.floor(n / 32); } return out || '0'; };
  sperrfristAufheben(EUDI, a.id);
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'HKPQR'))).status, 200, '9 Wunsch AL-HKPQR gesetzt');
  withDb((s) => s.prepare(
    `INSERT INTO al_id_counters (kind, next_seq) VALUES ('person', ?)
       ON CONFLICT(kind) DO UPDATE SET next_seq = excluded.next_seq`).run(crockfordSeq('HKPQR')));
  const naechster = await makeIdentity();
  const gezogen = (await post('/identity/link',
    await signIdentityLink(naechster, 'eudi-hash-1001b-zaehler', { device_name: 'Handy Z' }))).json?.al_id;
  assertEq(gezogen, 'AL-' + crockford(crockfordSeq('HKPQR') + 1), '9 der Zähler überspringt die ausgesuchte AL-ID');

  // ── 10) Kein zweiter Vergabe-Weg. ────────────────────────────────────────
  const fremdling = await makeIdentity();
  setFsk(fremdling.id, 18);
  const ohneAlId = await post('/identity/wish-al-id', await signAlIdWish(fremdling, 'NIEMAND'));
  assertEq(ohneAlId.status, 404, '10 Gerät ohne AL-ID kann sich nichts wünschen');
  assertEq(ohneAlId.json?.error, 'no_al_id', '10 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(fremdling.id), undefined,
    '10 und bekommt dabei auch keine angelegt'));
  const nest = await makeIdentity();
  await post('/identity/link', await signStorageLink(nest, EUDI, a, { device_name: 'Nest' }));
  setFsk(nest.id, 18);
  const nestRes = await post('/identity/wish-al-id', await signAlIdWish(nest, 'NESTLEIN'));
  assertEq(nestRes.status, 403, '10 Speicher-Gerät kann sich nichts wünschen');
  assertEq(nestRes.json?.error, 'storage_device', '10 mit klarem Grund');

  // ── 11) Sofort-Auskunft. ─────────────────────────────────────────────────
  assertEq((await post('/identity/al-id-available', { al_id: 'IRGENDWAS' })).status, 401,
    '11 ohne Session-Token dicht (kein Durchprobieren von außen)');
  assertEq((await post('/identity/al-id-available', { al_id: 'IRGENDWAS' }, { 'x-session-token': 'erfunden' })).status, 401,
    '11 mit erfundenem Token dicht');
  const tokenA = await sessionToken(a);
  assertEq(typeof tokenA === 'string' && tokenA.length > 0, true, '11 Session-Token aus dem signierten WS-Login');
  const frage = async (wunschId) =>
    (await post('/identity/al-id-available', { al_id: wunschId }, { 'x-session-token': tokenA })).json;
  assertEq((await frage('FREIESWORT'))?.available, true, '11 freie ID ist zu haben');
  assertEq((await frage('FREIESWORT'))?.al_id, 'AL-FREIESWORT', '11 mit der Schreibweise, die gespeichert würde');
  assertEq((await frage('ABC'))?.reason, 'too_short', '11 zu kurz');
  // 1100e: die Obergrenze in BEIDE Richtungen. Nur die Ablehnung zu prüfen
  // genügt nicht — eine versehentlich wieder gesenkte Grenze wäre dann grün,
  // und Firmennamen wie `AL-KINDERSCHUTZBUND` gingen still nicht mehr.
  const genau32 = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789';
  assertEq(genau32.length, 32, '11 die Probe ist wirklich 32 Zeichen lang');
  assertEq((await frage(genau32))?.available, true, '11 volle 32 Zeichen sind zu haben');
  assertEq((await frage(genau32 + 'A'))?.reason, 'too_long', '11 dreiunddreißig sind zu viel');
  assertEq((await frage('MEIN-ID'))?.reason, 'invalid', '11 unmögliche Zeichen');
  assertEq((await frage('Areg0X'))?.reason, 'blocked', '11 gesperrt, auch mit der Null');
  assertEq((await frage('KLOIA'))?.reason, 'taken', '11 vergeben, auch in anderer Schreibweise');
  // 2941h: Die Auskunft ist gebremst — sonst liest man ungebremst ab, welche
  // AL-IDs es gibt. 60 je Minute je Konto-Gerät; bis hier waren es acht.
  let bisBremse = 0;
  let gebremst = null;
  for (let i = 0; i < 70 && !gebremst; i++) {
    const r = await post('/identity/al-id-available', { al_id: `PROBE${i}X` }, { 'x-session-token': tokenA });
    if (r.status === 429) gebremst = r; else bisBremse++;
  }
  assertEq(gebremst?.status, 429, '11 nach 60 Fragen in der Minute gebremst');
  assertEq(gebremst?.json?.error, 'rate_limited', '11 mit klarem Grund');
  assertEq(bisBremse, 60 - 8, '11 und nicht früher');
  // Auch die Auskunft ist ab 18 — sonst wäre der Wunsch-Bereich für Kinder halb
  // offen. Das Konto wird kurz heruntergestuft; das Token bleibt dasselbe.
  // ALLE Geräte des Kontos, auch das Nest: die Konto-FSK ist das Maximum über
  // alle nicht-abgespaltenen Geräte (getAccountFsk), ein einziges auf 18 hielte
  // das ganze Konto oben.
  setFsk(a.id, 16);
  setFsk(b.id, 16);
  setFsk(nest.id, 16);
  assertEq((await post('/identity/al-id-available', { al_id: 'FREIESWORT' }, { 'x-session-token': tokenA })).status, 403,
    '11 unter FSK 18 keine Auskunft');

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
