// Aufgabe 1139 — EUDI-Riegel: der Anker verlässt den Server auf keinem Weg.
//
// Der Anker (`eudi_hash`) verbindet ALLE Geräte und ALLE Profile einer Person,
// über Konto-Löschungen und Profil-Abspaltungen hinweg. Er darf darum nirgends
// hinaus (S13) — und zwar unmöglich gemacht, nicht verboten (S12). Der Riegel
// sitzt an je einer Stelle pro Ausgangs-Kanal, durch die alles muss; dieser
// Test prüft genau diese Stellen, weil ein Riegel dort steht und nicht in einem
// Endpunkt.
//
// Geprüft:
//   1. Der Merk-Topf füllt sich von selbst — `db.js` sammelt jeden Anker ein,
//      den eine Abfrage zurückgibt. Ohne diesen Schritt hätte der Riegel nichts,
//      woran er den Wert wiedererkennt.
//   2. Auch beim SCHREIBEN gemerkt (ein frisch angemeldeter Anker ist sonst bis
//      zum ersten Lesen ungeschützt).
//   3. HTTP-Antwort: `guardHttpResponse` nimmt den Anker heraus, auch wenn der
//      Endpunkt ihn hineinschreibt.
//   4. WebSocket: `WebSocketConnection.send` ebenso — im gesendeten Rahmen
//      selbst nachgesehen, nicht am Aufrufer.
//   5. Ausgehendes HTTP (Forgejo): der Empfänger bekommt den Anker nicht. Und
//      auf diesem Kanal fällt schon die FORM raus — auch ein Anker, der nie in
//      der Datenbank stand, sondern direkt aus dem Anfrage-Körper kommt.
//   6. Log-Zeilen: `console.log` gibt den Anker nicht aus.
//   7. Keine Fehlalarme: ein fremder SHA-256 in einer API-Antwort bleibt stehen
//      (`bundleHash` in `/version` ist so einer). Ein Riegel, der Richtiges
//      zerschneidet, wird abgeschaltet.
//   8. Der echte Server gibt den Anker auf keinem seiner Anker-Endpunkte heraus.
//   9. Die beiden Einbau-Zeilen stehen noch in `server.js` (siehe Begründung
//      dort — die eine Zeile ist von außen nicht messbar, solange die zweite
//      Lage hält, und fiele sonst still weg).
//  10. Die eine benannte Ausnahme (Verwalter holt den Anker seines Kindes) ist
//      eng: nur diese Antwort, nur dieser Wert — und es gibt genau eine.
//
// Lauf: node signaling-server/eudi-outbound-guard.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { openDb } from './db.js';
import { WebSocketConnection } from './websocket-server.js';
import {
  installOutboundGuard, guardHttpResponse, allowAnchorRelease, scrubText, isKnownAnchor,
  guardStats, REDACTION,
} from './eudi-guard.js';
import { makeIdentity, signEudiRegister, signIdentityList } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('eudi-guard-smoke.db');
const GUARD_DB = smokeDbPath('eudi-guard-unit.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Echte Anker-Form: 64 Hex, wie `generateEudiHashCandidate` sie liefert.
const ANKER_AUS_DB = 'a1139' + 'beef1139c0de'.repeat(4) + '9'.repeat(11);
const ANKER_NUR_ANTRAG = 'b1139' + 'face1139dead'.repeat(4) + '7'.repeat(11);
const ANKER_PER_STATEMENT = 'f1139' + 'dec0de113911'.repeat(4) + '1'.repeat(11);
// Ein rechtmäßiger SHA-256 — muss stehen bleiben (Punkt 7).
const FREMDER_SHA = 'c0ffee' + '00112233445566778899aabbccddeeff'.repeat(1) + 'f'.repeat(26);

for (const wert of [ANKER_AUS_DB, ANKER_NUR_ANTRAG, FREMDER_SHA]) {
  if (!/^[0-9a-f]{64}$/.test(wert)) {
    console.error(`Testdaten kaputt: ${wert.length} Zeichen, keine Anker-Form`);
    process.exit(1);
  }
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
const aufräumen = (pfad) => {
  for (const p of [pfad, pfad + '-wal', pfad + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
};
aufräumen(TEST_DB);
aufräumen(GUARD_DB);

// ── Falsches Forgejo: nimmt Issues an und merkt sich, was wirklich ankam ─────
const empfangeneBodies = [];
const empfangeneUrls = [];
const fakeForgejo = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    empfangeneBodies.push(body);
    empfangeneUrls.push(req.url);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ number: 1, html_url: 'http://x/1' }));
  });
});
await new Promise((r) => fakeForgejo.listen(0, '127.0.0.1', r));
const FORGEJO_FAKE = `http://127.0.0.1:${fakeForgejo.address().port}`;

// ── Antwort-Server: schreibt den Anker absichtlich in die Antwort ────────────
// Das ist der Endpunkt, den es hoffentlich nie gibt — genau gegen den steht der
// Riegel. Er belegt, dass der Filter greift, ohne dass der Endpunkt mitspielt.
const leckServer = createServer((req, res) => {
  guardHttpResponse(res);
  if (req.url === '/freigabe') {
    // Stellt die eine benannte Ausnahme nach (Verwalter holt den Anker seines
    // Kindes) — und schickt im selben Zug einen ZWEITEN, nicht freigegebenen
    // Anker mit. Der muss trotzdem herausfallen, sonst wäre die Freigabe ein
    // Freibrief für die ganze Antwort.
    allowAnchorRelease(res, 'Test: benannte Ausnahme', ANKER_AUS_DB);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ account_anchor: ANKER_AUS_DB, fremder_anker: ANKER_PER_STATEMENT }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/fremd') { res.end(JSON.stringify({ bundleHash: FREMDER_SHA })); return; }
  res.end(JSON.stringify({ eudi_hash: ANKER_AUS_DB, egal: 'text' }));
});
await new Promise((r) => leckServer.listen(0, '127.0.0.1', r));
const LECK = `http://127.0.0.1:${leckServer.address().port}`;

// ── Echter Server, für Punkt 8 ──────────────────────────────────────────────
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch { /* noch nicht da */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, text: await r.text() };
}

let failed = false;
try {
  // ── 1) Der Merk-Topf füllt sich beim LESEN, ohne Zutun des Endpunkts ───────
  // Das ist der Kern: kein Aufrufer meldet den Anker an. Er wird gemerkt, weil
  // jede Abfrage durch db.js läuft.
  //
  // Die Zeilen werden AN db.js VORBEI eingesetzt (roher better-sqlite3-Griff).
  // Sonst merkt schon das Schreiben den Anker, und dieser Punkt wäre blind für
  // einen Ausfall des Lese-Wegs — genau das ist er beim ersten Anlauf gewesen.
  const roh = new Database(GUARD_DB);
  roh.exec(`CREATE TABLE eudi_identity_link (eudi_hash TEXT, device_id TEXT)`);
  const einsetzen = roh.prepare(`INSERT INTO eudi_identity_link (eudi_hash, device_id) VALUES (?, ?)`);
  einsetzen.run(ANKER_AUS_DB, 'AC-1');
  einsetzen.run(ANKER_PER_STATEMENT, 'AC-3');
  roh.close();

  assertEq(isKnownAnchor(ANKER_AUS_DB), false, '1 vor dem Lesen unbekannt');
  const db = openDb(GUARD_DB);
  const gelesen = db.exec(`SELECT * FROM eudi_identity_link WHERE device_id = ?`, ['AC-1']);
  assertEq(gelesen[0].values[0][0], ANKER_AUS_DB, '1 Server liest den Anker weiterhin (er braucht ihn)');
  assertEq(isKnownAnchor(ANKER_AUS_DB), true, '1 nach db.exec als Anker gemerkt');

  // Der zweite Lese-Weg: prepare/step/getAsObject. Eigene Stelle in db.js,
  // also eigener Punkt — sonst fiele ihr Ausfall nicht auf.
  assertEq(isKnownAnchor(ANKER_PER_STATEMENT), false, '1 zweiter Lese-Weg vorher unbekannt');
  const stmt = db.prepare(`SELECT eudi_hash, device_id FROM eudi_identity_link WHERE device_id = ?`);
  stmt.bind(['AC-3']);
  assertEq(stmt.step(), true, '1 prepare/step liefert die Zeile');
  stmt.free();
  assertEq(isKnownAnchor(ANKER_PER_STATEMENT), true, '1 nach prepare/step als Anker gemerkt');

  // ── 2) Auch beim Schreiben gemerkt ────────────────────────────────────────
  const frisch = 'd1139' + 'cafe1139f00d'.repeat(4) + '3'.repeat(11);
  assertEq(isKnownAnchor(frisch), false, '2 vorher unbekannt');
  db.run(`INSERT INTO eudi_identity_link (eudi_hash, device_id) VALUES (?, ?)`, [frisch, 'AC-2']);
  assertEq(isKnownAnchor(frisch), true, '2 beim Schreiben gemerkt (vor dem ersten Lesen)');
  db.close();

  // ── 3) HTTP-Antwort ───────────────────────────────────────────────────────
  const leck = await (await fetch(`${LECK}/leck`)).text();
  assertEq(leck.includes(ANKER_AUS_DB), false, '3 Anker nicht in der HTTP-Antwort');
  assertEq(leck.includes(REDACTION), true, '3 an seiner Stelle steht die Markierung');

  // ── 4) WebSocket ──────────────────────────────────────────────────────────
  // Rahmen selbst nachsehen: der Riegel muss im gesendeten Byte-Strom wirken,
  // nicht beim Aufrufer.
  const rahmen = [];
  const stubSocket = {
    on() {}, removeAllListeners() {}, destroy() {}, end() {},
    write(f) { rahmen.push(f); }, writableLength: 0,
  };
  const conn = new WebSocketConnection(stubSocket, 1 << 20);
  conn.send(JSON.stringify({ type: 'irgendwas', eudi_hash: ANKER_AUS_DB }));
  const rahmenText = Buffer.concat(rahmen).toString('utf8');
  assertEq(rahmenText.includes(ANKER_AUS_DB), false, '4 Anker nicht im WS-Rahmen');
  assertEq(rahmenText.includes(REDACTION), true, '4 Markierung im WS-Rahmen');

  // ── 5) Ausgehendes HTTP (Forgejo) ─────────────────────────────────────────
  installOutboundGuard({ strictUrlPrefixes: [FORGEJO_FAKE] });
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/issues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Schutz-Antrag', body: `| **Gründer-ID** | \`${ANKER_AUS_DB}\` |` }),
  });
  assertEq(empfangeneBodies.at(-1).includes(ANKER_AUS_DB), false, '5 bekannter Anker kommt bei Forgejo nicht an');

  // Der Weg, den der Merk-Topf allein NICHT sieht: ein Anker, der nie aus der
  // Datenbank kam, sondern direkt aus dem Antrag in den Issue-Text wandert.
  // Auf dem Forgejo-Kanal reicht dafür die Form.
  assertEq(isKnownAnchor(ANKER_NUR_ANTRAG), false, '5 dieser Anker war nie in der Datenbank');
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/issues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'URL-Antrag', body: `| **Gründer-ID** | \`${ANKER_NUR_ANTRAG}\` |` }),
  });
  assertEq(empfangeneBodies.at(-1).includes(ANKER_NUR_ANTRAG), false, '5 auch die bloße Anker-FORM kommt nicht an');

  // 2912ab — the other body kinds and the URL itself.
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/issues?q=${ANKER_AUS_DB}`, {
    method: 'POST', body: new URLSearchParams({ body: `Gründer ${ANKER_NUR_ANTRAG}` }),
  });
  assertEq(empfangeneBodies.at(-1).includes(ANKER_NUR_ANTRAG), false, '5b URLSearchParams-Körper gesäubert');
  assertEq(empfangeneUrls.at(-1).includes(ANKER_AUS_DB), false, '5b bekannter Anker nicht in der URL-Query');
  const form = new FormData();
  form.append('body', `Gründer ${ANKER_AUS_DB}`);
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/issues`, { method: 'POST', body: form });
  assertEq(empfangeneBodies.at(-1).includes(ANKER_AUS_DB), false, '5b FormData-Textfeld gesäubert');
  await fetch(new Request(`${FORGEJO_FAKE}/api/v1/repos/x/issues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: ANKER_NUR_ANTRAG }),
  }));
  assertEq(empfangeneBodies.at(-1).includes(ANKER_NUR_ANTRAG), false, '5b Request-Körper gesäubert');
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/assets`, { method: 'POST', body: Buffer.from(`roh ${ANKER_AUS_DB} roh`) });
  assertEq(empfangeneBodies.at(-1).includes(ANKER_AUS_DB), false, '5b bekannter Anker in Bytes gesäubert');
  await fetch(`${FORGEJO_FAKE}/api/v1/repos/x/assets`, { method: 'POST', body: Buffer.from(`roh ${FREMDER_SHA} roh`) });
  assertEq(empfangeneBodies.at(-1).includes(FREMDER_SHA), true, '5b Bytes: die bloße Form bleibt (kein zerschnittener Anhang)');

  // ── 6) Logs ───────────────────────────────────────────────────────────────
  const geschrieben = [];
  const echtesWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => { geschrieben.push(String(chunk)); return echtesWrite(chunk, ...rest); };
  try {
    console.log('Anker im Log:', ANKER_AUS_DB);
    console.log('verschachtelt:', { konto: { eudi_hash: ANKER_AUS_DB } });
    // 2912ab — the ways past the old argument walk.
    console.log(new Map([['k', ANKER_AUS_DB]]));
    console.log(new Set([ANKER_AUS_DB]));
    console.log(Object.assign(new Error('kaputt'), { detail: ANKER_AUS_DB }));
    console.log(new Error('mit Ursache', { cause: ANKER_AUS_DB }));
    console.log(new (class Konto { constructor() { this.anker = ANKER_AUS_DB; } })());
    console.log('%s', ANKER_AUS_DB);
    console.dir({ konto: ANKER_AUS_DB });
    console.table([{ anker: ANKER_AUS_DB }]);
  } finally { process.stdout.write = echtesWrite; }
  const logText = geschrieben.join('');
  assertEq(logText.includes(ANKER_AUS_DB), false, '6 Anker in keiner Log-Zeile (auch Map/Set/Error-Feld/dir/table)');
  // A big Buffer costs its printed form, not one key per byte (2912ab).
  {
    const stumm = process.stdout.write;
    process.stdout.write = () => true;
    const t0 = Date.now();
    try { console.log(Buffer.alloc(2_000_000)); } finally { process.stdout.write = stumm; }
    assertEq(Date.now() - t0 < 200, true, '6 console.log(großer Buffer) blockiert nicht');
  }

  // ── 7) Keine Fehlalarme ───────────────────────────────────────────────────
  const fremd = await (await fetch(`${LECK}/fremd`)).text();
  assertEq(fremd.includes(FREMDER_SHA), true, '7 fremder SHA-256 bleibt in der API-Antwort stehen');
  assertEq(scrubText(`Text ohne alles`).hits, 0, '7 gewöhnlicher Text unverändert');
  assertEq(scrubText(`Geräte-ID aa49aa409b612a4fc8816004`).hits, 0, '7 Geräte-ID (24 Zeichen) bleibt');

  // ── 7b) Die Ränder des Suchlaufs ──────────────────────────────────────────
  // Der Riegel läuft in EINEM Durchgang über den Text und merkt sich den
  // laufenden Hex-Block. Genau an den Rändern (Anfang, Ende, mehrere Treffer)
  // geht so etwas kaputt, ohne dass der Normalfall es zeigt.
  assertEq(scrubText(ANKER_AUS_DB).text, REDACTION, '7b Anker allein');
  assertEq(scrubText(`vorn ${ANKER_AUS_DB}`).text, `vorn ${REDACTION}`, '7b Anker am Text-Ende');
  assertEq(scrubText(`${ANKER_AUS_DB} hinten`).text, `${REDACTION} hinten`, '7b Anker am Text-Anfang');
  assertEq(scrubText(`${ANKER_AUS_DB}|${ANKER_PER_STATEMENT}`).hits, 2, '7b zwei Anker, zwei Treffer');
  assertEq(scrubText(`Wert ${ANKER_AUS_DB.toUpperCase()}`).text, `Wert ${REDACTION}`, '7b groß geschrieben');
  // Ein Hex-Zeichen DAVOR gehört zum selben Lauf — dann fliegt der ganze Lauf,
  // samt dem Zeichen. Gewollt: ein Anker mit Hex-Rand ist kein anderer Anker.
  assertEq(scrubText(`a${ANKER_AUS_DB}`).text, REDACTION, '7b Hex-Zeichen davor gehört zum Lauf');
  assertEq(scrubText(`x${ANKER_AUS_DB}`, { allow: new Set([ANKER_AUS_DB]) }).hits, 0, '7b Freigabe schlägt Treffer');
  assertEq(scrubText(FREMDER_SHA, { strict: true, allow: new Set([FREMDER_SHA]) }).hits, 0,
    '7b Freigabe schlägt auch die Form-Regel');
  // Ein Anker in der Mitte eines längeren Hex-Blocks: der ganze Lauf fliegt.
  const eingebettet = scrubText(`00${ANKER_AUS_DB}ff`);
  assertEq(eingebettet.hits, 1, '7b eingebettet erkannt');
  assertEq(eingebettet.text.includes(ANKER_AUS_DB), false, '7b eingebettet entfernt');

  // ── 8) Der echte Server ───────────────────────────────────────────────────
  await waitForReady();
  const besitzer = await makeIdentity();
  const echterAnker = 'e1139' + 'aa5511390bb1'.repeat(4) + '5'.repeat(11);
  const reg = await post('/eudi/register', await signEudiRegister(besitzer, echterAnker));
  assertEq(reg.status, 200, '8 Anker beim echten Server angemeldet');
  assertEq(reg.text.includes(echterAnker), false, '8 /eudi/register gibt ihn nicht zurück');

  const list = await post('/identity/list', await signIdentityList(besitzer, echterAnker));
  assertEq(list.text.includes(echterAnker), false, '8 /identity/list gibt ihn nicht zurück');

  const recover = await post('/eudi/recover', { eudi_hash: echterAnker });
  assertEq(recover.text.includes(echterAnker), false, '8 /eudi/recover gibt ihn nicht zurück');

  const health = await (await fetch(`${BASE}/api/health`)).json();
  assertEq(health.status, 'ok', '8 Server gesund');
  assertEq(health.eudiGuardBlocked === undefined, true, '8 kein Treffer im Normalbetrieb (sonst wäre es ein Befund)');

  // ── 9) Die beiden Einbau-Zeilen in server.js ──────────────────────────────
  // Ausnahmsweise am Quelltext geprüft, und zwar aus einem Grund: der Riegel
  // wirkt an einer Stelle, die von außen nicht sichtbar ist, solange die
  // zweite Lage (der Export benennt die Kategorie selbst) noch hält. Fiele die
  // eine Zeile still weg, bliebe alles grün — bis der nächste Endpunkt kommt,
  // der den Anker hineinschreibt. Genau das soll nicht passieren können.
  const { readFileSync } = await import('fs');
  const quelle = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
  assertEq(/createServer\((guardHttpHandler\()?async \(req, res\) => \{\s*(\/\/[^\n]*\n\s*)*guardHttpResponse\(res\);/.test(quelle), true,
    '9 guardHttpResponse steht ganz oben im einen HTTP-Handler');
  assertEq(/installOutboundGuard\(\{\s*strictUrlPrefixes:\s*\[FORGEJO_BASE\]/.test(quelle), true,
    '9 installOutboundGuard scharf, Forgejo als strenger Kanal');
  const wsQuelle = readFileSync(resolve(__dirname, 'websocket-server.js'), 'utf8');
  assertEq(/send\(data\) \{[\s\S]{0,900}?scrubOutbound\(data/.test(wsQuelle), true, // 2943: the buffer check sits before it
    '9 scrubOutbound in WebSocketConnection.send');

  // ── 10) Die benannte Ausnahme ist eng ─────────────────────────────────────
  // Ein Verwalter darf den Anker SEINES Kindes holen (Begründung am Endpunkt
  // /child-settings/account-anchor). Die Freigabe gilt für diese eine Antwort
  // und diesen einen Wert — nicht für die Antwort als Ganzes. Wäre sie ein
  // Freibrief, könnte ein Fehler daneben jeden anderen Anker mit hinaustragen.
  const freigabe = await (await fetch(`${LECK}/freigabe`)).text();
  assertEq(freigabe.includes(ANKER_AUS_DB), true, '10 freigegebener Anker geht durch');
  assertEq(freigabe.includes(ANKER_PER_STATEMENT), false, '10 der zweite Anker fällt trotzdem raus');

  // Und sie hängt an DIESER Antwort: die nächste ist wieder zu.
  const danach = await (await fetch(`${LECK}/leck`)).text();
  assertEq(danach.includes(ANKER_AUS_DB), false, '10 die nächste Antwort ist wieder zu');

  // Vollständigkeit: es gibt genau diese eine Ausnahme im Server.
  const freigaben = (quelle.match(/allowAnchorRelease\(/g) || []).length;
  assertEq(freigaben, 1, '10 genau eine benannte Ausnahme in server.js');

  // Und die Freigabe zählt NICHT als Treffer: sonst sähe jeder Verwalter-Abruf
  // am Gesundheits-Endpunkt wie ein Leck aus und der echte Befund ginge darin
  // unter.
  const stats = guardStats();
  assertEq(stats.freigegeben >= 1, true, '10 Freigaben werden eigens gezählt');
  assertEq(stats.blockiert, (stats.http || 0) + (stats.websocket || 0) + (stats.fetch || 0) + (stats.log || 0),
    '10 blockiert zählt nur Treffer, keine Freigaben');

  console.log(`\n(Merk-Topf: ${guardStats().tracked} Anker)`);
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  fakeForgejo.close();
  leckServer.close();
  aufräumen(TEST_DB);
  aufräumen(GUARD_DB);
  process.exit(failed ? 1 : 0);
}
