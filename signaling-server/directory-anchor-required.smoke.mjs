// Sicherheits-Regression 1701e — das öffentliche Verzeichnis liest die Stufe am
// ANKER, nicht an der Anmelde-Reihenfolge des Aufrufers.
//
// Der Befund (Tester, 1701e): Der Riegel-Block in `POST /directory` stand ganz
// in einem `if (es gibt eine user_auth-Zeile)`. Wer sich eintrug, BEVOR er je
// über WebSocket angemeldet war, hatte keine Zeile und fiel an beiden Riegeln
// vorbei — am Kind-Ausschluss und an der 16er-Grenze. Der Eintrag stand danach
// wirklich im Verzeichnis, und weil die Band-Bedingung der Suche
// `COALESCE(ua.fsk_stufe, 0)` rechnet, im Band UNTER 18: auffindbar für jeden
// 16- und 17-Jährigen. Das ist S17 andersherum (die Stufe kam aus etwas, das
// der Aufrufer in der Hand hat), S10 (keine Antwort muss ein Nein sein) und
// R4 (Kind-Konten nie im öffentlichen Verzeichnis).
//
// Was hier abgesichert wird — jede Zeile mit ihrer Gegenprobe, damit ein
// GENERELL kaputter Endpunkt nicht grün bliebe:
//   1. Ohne Anker-Zeile → 403 under16_not_discoverable, und kein Eintrag entsteht.
//   2. DIESELBE Kennung, sobald sie eine Zeile mit FSK 18 hat → 200. Damit ist
//      bewiesen, dass die 403 aus der fehlenden Zeile kam und nicht aus der
//      Signatur, der Kennung oder einem anderen Riegel.
//   3. Die Grenze selbst hält: FSK 12 → 403, FSK 16 → 200.
//   4. Der Kind-Ausschluss läuft weiter und läuft ZUERST: ein Konto mit
//      Verwalter bekommt child_not_discoverable, nicht under16_not_discoverable.
//   5. Die Riegel stehen HINTER dem Inhaber-Nachweis: wer nichts nachweist,
//      bekommt 401 und erfährt nicht, ob die fremde Kennung ein Kind-Konto ist.
//   6. Die Lese-Tür: ein Eintrag, dessen Anker-Zeile fehlt (hier direkt in der
//      Datenbank hergestellt — den Weg dahin macht die Schreib-Tür oben ja
//      gerade zu), ist für einen 16-Jährigen NICHT auffindbar. Gegenprobe in
//      derselben Antwort: ein echter 16er-Eintrag ist es sehr wohl.
//
// Lauf: node signaling-server/directory-anchor-required.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeIdentity, signDirectory, signEudiRegister, signDirectorySearchQuery, signChildLink, online, signWhoamiQuery,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-anchor-required-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Identitäten VOR dem Server-Start: die Stufe kommt aus der hand-geprüften
// Freischalt-Liste, die der Server beim Start einliest. Die Liste legt KEINE
// Zeile an — sie wird erst beim WS-Login angewendet. Genau darum kann `spaet`
// hier schon mit 18 darin stehen und trotzdem ohne Zeile starten.
const spaet = await makeIdentity();      // Phase 1 ohne Zeile, Phase 2 mit 18
const teen = await makeIdentity();       // FSK 16 — Sucher und Positiv-Probe
const teenZwei = await makeIdentity();   // FSK 16 — Gegenprobe in derselben Antwort
const zwoelf = await makeIdentity();     // FSK 12 — unter der Grenze
const waise = await makeIdentity();      // FSK 18, verliert seine Zeile wieder
const verwalter = await makeIdentity();  // FSK 18 — Verwalter des Kind-Kontos
const kind = await makeIdentity();       // bekommt einen Verwalter

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [spaet.id]: 18, [teen.id]: 16, [teenZwei.id]: 16, [zwoelf.id]: 12,
      [waise.id]: 18, [verwalter.id]: 18,
    }),
  },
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
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function getSearchSigned(identity, query) {
  const r = await fetch(`${BASE}/directory${await signDirectorySearchQuery(identity, query)}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function ids(json) {
  return new Set((json?.profiles ?? []).map((p) => p.deviceId));
}
// Direkt an der Datenbank — nur zum MESSEN der Vorbedingungen und um den einen
// Alt-Bestands-Zustand herzustellen, den durch die Schreib-Tür niemand mehr
// bekommt. WAL erlaubt den zweiten Prozess.
function inDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
const authZeilen = (id) => inDb((d) => d.prepare(`SELECT COUNT(*) AS n FROM user_auth WHERE device_id = ?`).get(id).n);
const dirZeilen = (id) => inDb((d) => d.prepare(`SELECT COUNT(*) AS n FROM user_directory WHERE device_id = ?`).get(id).n);

// Persona einrichten: user_auth-Zeile via /eudi/register, Stufe per WS-Login aus
// der Hand-Freischaltung. Der WS-Login bleibt offen — /directory prüft die
// Signatur gegen den live gebundenen Schlüssel (374).
async function anmelden(identity, eudiHash, erwarteteStufe, label) {
  const reg = await post('/eudi/register', await signEudiRegister(identity, eudiHash));
  assert(reg.status === 200, `setup ${label}: /eudi/register 200 (got ${reg.status})`);
  sockets.push(await online(TEST_PORT, identity));
  const who = await (await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${await signWhoamiQuery(identity)}`)).json();
  assert(who?.fsk_stufe === erwarteteStufe,
    `setup ${label}: FSK ${erwarteteStufe} aus der Freischaltung (got ${who?.fsk_stufe})`);
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // ── 1) Ohne Anker-Zeile → abgewiesen, und es entsteht nichts. ──────────────
  assertEq(authZeilen(spaet.id), 0, '1 Vorbedingung: keine user_auth-Zeile');
  const ohne = await post('/directory', await signDirectory(spaet, { displayName: 'Sascha Ohnezeile' }));
  assertEq(ohne.status, 403, '1 ohne Zeile Status');
  assertEq(ohne.json?.error, 'under16_not_discoverable', '1 ohne Zeile Fehler');
  assertEq(dirZeilen(spaet.id), 0, '1 ohne Zeile: kein Verzeichnis-Eintrag entstanden');

  // ── 2) Gegenprobe: DIESELBE Kennung mit Zeile und FSK 18 → 200. ────────────
  //     Ohne diese Zeile wäre Punkt 1 auch bei einem rundheraus kaputten
  //     Endpunkt grün.
  await anmelden(spaet, 'eudi-anchor-spaet', 18, 'Sascha');
  assertEq(authZeilen(spaet.id), 1, '2 jetzt gibt es eine Anker-Zeile');
  const mit = await post('/directory', await signDirectory(spaet, { displayName: 'Sascha Ohnezeile' }));
  assertEq(mit.status, 200, '2 dieselbe Kennung mit Zeile Status');
  assertEq(dirZeilen(spaet.id), 1, '2 jetzt steht der Eintrag wirklich da');

  // ── 3) Die Grenze selbst: 12 abgewiesen, 16 zugelassen. ───────────────────
  await anmelden(zwoelf, 'eudi-anchor-zwoelf', 12, 'Zoe');
  const unter = await post('/directory', await signDirectory(zwoelf, { displayName: 'Zoe Zwoelf' }));
  assertEq(unter.status, 403, '3 FSK 12 Status');
  assertEq(unter.json?.error, 'under16_not_discoverable', '3 FSK 12 Fehler');
  assertEq(dirZeilen(zwoelf.id), 0, '3 FSK 12: kein Eintrag entstanden');

  await anmelden(teen, 'eudi-anchor-teen', 16, 'Tina');
  const genau = await post('/directory', await signDirectory(teen, { displayName: 'Tina Ankertest' }));
  assertEq(genau.status, 200, '3 FSK 16 Status');
  assertEq(dirZeilen(teen.id), 1, '3 FSK 16: Eintrag steht');

  // ── 4) Kind-Ausschluss läuft weiter — und läuft ZUERST. ───────────────────
  //     Der Riegel ist mit aus dem `if` gewandert; hier steht, dass er dabei
  //     nicht verloren ging. Das Kind steht nach dem Verknüpfen auf 0, würde
  //     also auch am 16er-Riegel scheitern — dass trotzdem
  //     `child_not_discoverable` kommt, ist die Aussage über die Reihenfolge.
  await anmelden(verwalter, 'eudi-anchor-verwalter', 18, 'Vera');
  const link = await post('/child-link', await signChildLink(kind, verwalter));
  assert(link.status === 200, `setup Kind: /child-link 200 (got ${link.status}, ${JSON.stringify(link.json)})`);
  const kindEintrag = await post('/directory', await signDirectory(kind, { displayName: 'Kim Kind' }));
  assertEq(kindEintrag.status, 403, '4 Kind-Konto Status');
  assertEq(kindEintrag.json?.error, 'child_not_discoverable', '4 Kind-Konto Fehler (Verwalter-Riegel zuerst)');
  assertEq(dirZeilen(kind.id), 0, '4 Kind-Konto: kein Eintrag entstanden');

  // ── 5) Ohne Nachweis gibt es keine Auskunft über einen Fremden. ─────────
  //     Die Riegel liefen früher VOR der Signatur-Prüfung. Wer eine fremde
  //     Kennung kannte, erfuhr damit ohne jeden Nachweis, ob sie zu einem
  //     Kind-Konto gehört — `child_not_discoverable` statt `401`.
  const ohneNachweis = await post('/directory', { deviceId: kind.id, displayName: 'Kim Kind', publicKeyJwk: kind.jwk });
  assertEq(ohneNachweis.status, 401, '5 ohne Nachweis Status');
  assertEq(ohneNachweis.json?.error, 'auth_required', '5 ohne Nachweis Fehler (keine Auskunft über das Kind-Konto)');

  // ── 6) Lese-Tür: ein Eintrag ohne Anker-Zeile ist nicht auffindbar. ───────
  //     Der Zustand wird direkt in der Datenbank hergestellt, weil ihn die
  //     Schreib-Tür seit Punkt 1 nicht mehr entstehen lässt — er kann aber aus
  //     dem Alt-Bestand liegen oder später entstehen (`/child-remove-device`
  //     löscht die user_auth-Zeile und räumt die Verzeichnis-Zeile nicht mit).
  await anmelden(waise, 'eudi-anchor-waise', 18, 'Willi');
  const waiseEintrag = await post('/directory', await signDirectory(waise, { displayName: 'Willi Ankertest' }));
  assertEq(waiseEintrag.status, 200, '6 Vorbereitung: Eintrag mit FSK 18 angelegt');
  await anmelden(teenZwei, 'eudi-anchor-teen2', 16, 'Timo');
  const teenZweiEintrag = await post('/directory', await signDirectory(teenZwei, { displayName: 'Timo Ankertest' }));
  assertEq(teenZweiEintrag.status, 200, '6 Vorbereitung: Gegenprobe-Eintrag mit FSK 16 angelegt');

  inDb((d) => d.prepare(`DELETE FROM user_auth WHERE device_id = ?`).run(waise.id));
  assertEq(authZeilen(waise.id), 0, '6 Anker-Zeile ist weg');
  assertEq(dirZeilen(waise.id), 1, '6 Verzeichnis-Zeile liegt noch da');

  // Der 16-Jährige sucht: ohne den Riegel an der Lese-Tür rechnete die
  // Band-Bedingung für Willi `COALESCE(...) = 0`, er läge also im Band unter 18
  // und stünde hier mit drin. Alle drei tragen denselben Nachnamen — sonst
  // fände die Tipp-Suche den Waisen-Eintrag schon deshalb nicht, weil der Name
  // nicht passt, und die Zeile bliebe auch bei offenem Riegel grün.
  const suche = await getSearchSigned(teen, 'Ankertest');
  assertEq(suche.status, 200, '6 Suche Status');
  const treffer = ids(suche.json);
  assert(!treffer.has(waise.id), '6 Eintrag ohne Anker-Zeile ist NICHT auffindbar');
  assert(treffer.has(teenZwei.id), '6 Gegenprobe: der echte 16er-Eintrag ist auffindbar');

  // Und im Blätter-Modus, der ohne Suchbegriff alles listet, was das Band hergibt.
  const blaettern = await getSearchSigned(teen, '');
  assertEq(blaettern.status, 200, '6 Blättern Status');
  const gelistet = ids(blaettern.json);
  assert(!gelistet.has(waise.id), '6 auch beim Blättern NICHT dabei');
  assert(gelistet.has(teenZwei.id), '6 Gegenprobe: der echte 16er-Eintrag ist beim Blättern dabei');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
