// Deckblatt 1177 — der signierte Kind-GET lässt seinen Zeitstempel ablaufen.
//
// Befund (aufgefallen bei 1142d): Nachdem die beiden Export-Endpunkte eine Frist
// bekommen hatten, blieben zwei signierte GETs übrig, die das ALTER ihres
// Zeitstempels nie prüften:
//   * GET /child-settings/audit/:child_id — der ganze Verwalter-Verlauf eines Kindes.
//   * GET /child-settings/:child_id       — FSK-Stufe, Verwalter-Beziehung, Kind-Schalter.
//
// 1375j: Den ERSTEN gibt es nicht mehr — der Verwalter-Verlauf liegt auf den
// Geräten, der Endpunkt ist mit `guardian_audit_log` entfallen (Aras 1375g).
// Geprüft wird darum nur noch der zweite; die Bauform der Prüfung bleibt, weil
// sie für jeden künftigen signierten GET dieselbe ist.
//
// Beide verlangten requester_id + signature + timestamp und binden die Zeit in die
// Signatur ein — aber gegen die Uhr hielt sie niemand. Beim GET stehen Kennung,
// Zeit und Signatur komplett in der ADRESSE: eine einmal erzeugte Adresse war
// damit ein unbegrenzt gültiger Schlüssel zu diesen Daten. Wer sie irgendwo
// aufschnappt (Verlauf, Protokoll, geteilter Bildschirm), liest Jahre später noch
// mit — genau der Bereich, in den nach R2 nicht einmal ein Verwalter mehr
// hineinsehen darf, wenn die Stufe des Kindes ihn ausgesperrt hat.
//
// Geprüft, für JEDEN der beiden Endpunkte dasselbe Trio:
//   1. Frisch und echt signiert → 200. Die Frist sperrt den normalen Weg nicht aus
//      (die App signiert einen ISO-String, `new Date().toISOString()`).
//   2. Ein Jahr alt, aber ECHT über genau diesen alten Zeitstempel signiert
//      → 400 timestamp_expired. Die Signatur stimmt also; was hier abweist, ist
//      allein die Frist.
//   3. Frisch, dafür erfundene Signatur → 403 invalid_signature. Der Unterschied
//      zu Fall 2 ist der eigentliche Beleg: alt gibt 400, falsch gibt 403 — die
//      Frist läuft VOR der Signaturprüfung.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): den `isTimestampFresh`-Block in
// einem der beiden Handler in server.js herausnehmen → der 2er-Fall dieses
// Endpunkts wird rot (der alte Zettel kommt dann bis zur Antwort durch).
//
// Lauf: node signaling-server/child-get-frist.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, makeChildIdentity, signChildLink, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-get-frist-smoke.db');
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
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
async function get(path, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { headers });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// Spiegelbild des Clients (FamilyTab): Signatur über `<zielId><zweck><ts>`;
// requester_id als Query-Parameter, Signatur + Zeit in den x-aregoland-*-Headern
// (2955cq; die Query-Form ist seit 2955br keine mehr). `timestamp` ist
// absichtlich frei wählbar — nur so lässt sich ein ALTER Zettel ECHT unterschreiben.
async function signedRequest(identity, zielId, zweck, timestamp) {
  const bytes = new TextEncoder().encode(zielId + zweck + timestamp);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, bytes);
  return {
    query: new URLSearchParams({ requester_id: identity.id }).toString(),
    headers: { 'x-aregoland-signature': Buffer.from(sig).toString('base64'), 'x-aregoland-timestamp': timestamp },
  };
}

const guardian = await makeIdentity();
const childIdent = await makeChildIdentity();
const childId = childIdent.id;

// Die beiden Endpunkte, Seite an Seite geprüft: Adresse + der Zweck-String, den
// die Signatur deckt.
const ENDPUNKTE = [
  { name: 'Kind-Einstellungen', pfad: (id) => `/child-settings/${encodeURIComponent(id)}`, zweck: 'child_settings' },
];

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Signaturen werden gegen den live im WS-Login bewiesenen Schlüssel geprüft
  // (374) — wer unterschreibt, muss online sein und bleiben.
  sockets = [await online(TEST_PORT, guardian), await online(TEST_PORT, childIdent)];
  assertEq((await get('/child-settings/' + encodeURIComponent(childId))).status, 400,
    '0a ohne Parameter gar nichts (Vorbedingung)');
  // 1375j: Und der weggefallene Endpunkt ist wirklich weg — nicht bloß
  // unbenutzt. Sonst stünde er still offen und niemand merkte es.
  assertEq((await get('/child-settings/audit/' + encodeURIComponent(childId))).status, 404,
    '0a2 GET /child-settings/audit/:child_id gibt es nicht mehr');
  const { status: linkStatus } = await (async () => {
    const r = await fetch(`${BASE}/child-link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await signChildLink(childIdent, guardian)),
    });
    return { status: r.status };
  })();
  assertEq(linkStatus, 200, '0b Kind verknüpft');

  const jahrAlt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();

  for (const [i, ep] of ENDPUNKTE.entries()) {
    const n = i + 1;
    const adresse = ep.pfad(childId);

    // 1) Der normale Weg bleibt offen. Wichtig, weil die Frist beide
    //    Zeit-Schreibweisen des Hauses lesen muss — die App signiert hier einen
    //    ISO-String, /whoami dagegen Millisekunden.
    const s1 = await signedRequest(guardian, childId, ep.zweck, new Date().toISOString());
    const frisch = await get(`${adresse}?${s1.query}`, s1.headers);
    assertEq(frisch.status, 200, `${n}a ${ep.name}: frisch + echt signiert → 200`);

    // 2) Der Befund selbst: ein Jahr alter Zettel, ECHT über diesen alten
    //    Zeitstempel unterschrieben. Die Signatur stimmt — es ist die Frist,
    //    die abweist.
    const s2 = await signedRequest(guardian, childId, ep.zweck, jahrAlt);
    const alt = await get(`${adresse}?${s2.query}`, s2.headers);
    assertEq(alt.status, 400, `${n}b ${ep.name}: ein Jahr alt → 400`);
    assertEq(alt.json?.error, 'timestamp_expired', `${n}b ${ep.name}: Grund`);

    // 3) Reihenfolge: frisch, aber erfundene Signatur kommt bis zur
    //    Signaturprüfung durch → 403. Alt gibt 400, falsch gibt 403; genau
    //    dieser Unterschied zeigt, dass die Frist zuerst greift und nicht
    //    irgendwo hinter der Zugriffsprüfung mitläuft.
    const falsch = new URLSearchParams({ requester_id: guardian.id });
    const r3 = await get(`${adresse}?${falsch}`, { 'x-aregoland-signature': 'AAAA', 'x-aregoland-timestamp': new Date().toISOString() });
    assertEq(r3.status, 403, `${n}c ${ep.name}: frisch + falsch signiert → 403`);
    assertEq(r3.json?.error, 'invalid_signature', `${n}c ${ep.name}: und scheitert erst dort`);
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGKILL'); } catch {}
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
