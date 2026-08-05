// Korrektheits-Regression Aufgabe 607s (neu gebaut, 611f) — Die AL-ID ist
// kontoweit (eine pro eudi_hash) und überlebt den Wegfall ALLER App-Geräte.
//
// Vorgeschichte (611b): Die kontoweite AL-ID lief nur über Geschwister-Lookup
// (376a/607c) — der griff ins Leere, sobald kein App-Geschwister mit AL-ID mehr
// am Konto hing (z.B. nur noch ein Nest übrig oder alle Verknüpfungen per
// /identity/unlink entfernt; die al_id_registry-Zeile bleibt verwaist zurück,
// der JOIN auf eudi_identity_link findet sie nicht mehr). Folge: das nächste
// gekoppelte App-Gerät zog eine FRISCHE AL-ID statt der bisherigen Konto-AL-ID
// → AL-ID-Wildwuchs (607x/611b).
//
// Fix (607s): dediziertes Anker-Verzeichnis al_id_account_anchor(eudi_hash PK,
// al_id, seq) hält genau EINE AL-ID je Konto, unabhängig von den Geräte-Zeilen.
// resolveAccountAlId setzt ihn einmalig (älteste Konto-AL-ID, sonst frisch) und
// bindet danach jedes App-Gerät darauf. Der Anker überlebt den Wegfall aller
// App-Geräte → das nächste neben einem Nest gekoppelte Gerät erbt dieselbe AL-ID.
//
// 997a erweitert den Vertrag: die AL-ID ist nicht mehr unveränderlich, sie ist
// WECHSELBAR (POST /identity/change-al-id). Unverändert bleibt: es gibt zu jedem
// Zeitpunkt genau EINE Konto-AL-ID, niemand kann sie frei wählen, und die alte
// Nummer wird nie wieder vergeben (der Zähler läuft nur vorwärts) — sonst wären
// AL-IDs handelbar. Was der Wechsel NICHT anlegt: eine Zuordnung alt→neu.
//
// Geprüft:
//   1. Erstes Personen-Gerät → AL-ID + Anker-Zeile mit genau dieser AL-ID.
//   2. Zweites Personen-Gerät → erbt dieselbe AL-ID (kein frischer Zug).
//   3. ALLE App-Geräte entfernt (nur ein Nest bleibt als Speicher-Gerät übrig) →
//      ein NEUES Personen-Gerät koppelt → erbt via Anker die URSPRÜNGLICHE AL-ID,
//      NICHT eine frische. Das Nest selbst hat nie eine AL-ID.
//   5. Wechsel (997a): ohne/mit falscher Signatur abgelehnt; signiert → frische
//      AL-ID, Anker geschwenkt, ALLE verknüpften Geräte tragen sie, /whoami
//      liefert sie, die alte ID ist nirgends mehr hinterlegt.
//   6. Sperrfrist: sofortiger zweiter Wechsel → 429 mit next_change_at.
//   7. Nach künstlich zurückgedrehter Sperrfrist → Wechsel wieder erlaubt, und
//      die zuerst freigewordene AL-ID wird NICHT erneut vergeben.
//   8. Abgespaltenes Profil (is_separated=1, kein Anker) wechselt ebenfalls —
//      ohne die AL-ID des Hauptkontos anzufassen.
//   9. Speicher-Gerät (Nest) kann nicht wechseln (hat keine Personen-AL-ID).
//
// Lauf: node signaling-server/al-id-account-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signIdentityUnlink, signAlIdChange,
  signIdentitySeparate, signEudiRegister, signWhoamiQuery,
} from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-al-id-anchor-smoke.db';
const TEST_PORT = '30892';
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
async function whoamiAlId(identity) {
  const q = await signWhoamiQuery(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${q}`);
  const j = await r.json().catch(() => null);
  return j?.al_id ?? null;
}
// Liest den DB-Stand direkt — der Server hält die Datei in WAL offen, ein
// zweiter Leser/Schreiber ist genau der Fall, für den WAL da ist (db.js).
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI = 'eudi-hash-607s-anchor-test';

  // ── 1) Erstes Personen-Gerät → AL-ID + Anker. ───────────────────────────────
  const a = await makeIdentity();
  const r1 = await post('/identity/link', await signIdentityLink(a, EUDI, { device_name: 'Handy A' }));
  assertEq(r1.status, 200, '1 Personen-Gerät A akzeptiert');
  const accountAlId = r1.json?.al_id;
  assertEq(typeof accountAlId === 'string' && accountAlId.startsWith('AL-'), true, '1 A bekommt AL-ID');

  let sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const anchor1 = sdb.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  sdb.close();
  assertEq(anchor1?.al_id, accountAlId, '1 Anker-Zeile trägt genau die Konto-AL-ID');

  // ── 2) Zweites Personen-Gerät → erbt dieselbe AL-ID. ────────────────────────
  const b = await makeIdentity();
  const r2 = await post('/identity/link', await signIdentityLink(b, EUDI, { device_name: 'Tablet B' }));
  assertEq(r2.status, 200, '2 Personen-Gerät B akzeptiert');
  assertEq(r2.json?.al_id, accountAlId, '2 B erbt dieselbe Konto-AL-ID (kein frischer Zug)');

  // ── 3) Nest als Speicher-Gerät, dann ALLE App-Geräte entfernen. ─────────────
  const nest = await makeIdentity();
  const r3 = await post('/identity/link', await signIdentityLink(nest, EUDI, { role: 'storage', device_name: 'Nest (AregoCloud)' }));
  assertEq(r3.status, 200, '3 Nest als Speicher-Gerät akzeptiert');
  assertEq(r3.json?.al_id, null, '3 Nest bekommt KEINE AL-ID');

  // A und B abkoppeln → es bleibt nur das Nest. Deren al_id_registry-Zeilen
  // bleiben verwaist (kein eudi_identity_link mehr) — Geschwister-Lookup ginge
  // jetzt ins Leere, nur der Anker hält die Konto-AL-ID. Entlinken darf nur ein
  // EUDI-bestätigtes Gerät (593a) — A (primär) wirft erst B, dann sich selbst.
  const u2 = await post('/identity/unlink', await signIdentityUnlink(a, EUDI, b.id));
  assertEq(u2.status, 200, '3 Gerät B entfernt (durch A)');
  const u1 = await post('/identity/unlink', await signIdentityUnlink(a, EUDI, a.id));
  assertEq(u1.status, 200, '3 Gerät A entfernt (selbst)');

  // ── 4) Neues Personen-Gerät koppelt → erbt via Anker die URSPRÜNGLICHE AL-ID. ─
  // Voraussetzung: ein Nest darf sich nur an einen Hash mit primärem Personen-
  // Gerät hängen — also das neue Personen-Gerät vor einem etwaigen Nest. Hier
  // koppelt direkt das neue Gerät; das alte Nest bleibt liegen (kein Primär nötig
  // fürs Personen-Gerät).
  const c = await makeIdentity();
  const r4 = await post('/identity/link', await signIdentityLink(c, EUDI, { device_name: 'Neues Handy C' }));
  assertEq(r4.status, 200, '4 neues Personen-Gerät C akzeptiert');
  assertEq(r4.json?.al_id, accountAlId, '4 C erbt die URSPRÜNGLICHE Konto-AL-ID über den Anker');

  sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const anchorFinal = sdb.prepare(`SELECT al_id, seq FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  assertEq(anchorFinal?.al_id, accountAlId, '4 Anker unverändert (genau eine Konto-AL-ID)');
  const anchorCount = sdb.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  assertEq(anchorCount?.n, 1, '4 genau EINE Anker-Zeile je Konto');
  const nestReg = sdb.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id);
  assertEq(nestReg, undefined, '4 Nest hat nie eine AL-ID-Zeile');
  sdb.close();

  // ── 5) 997a: Wechsel. Ein zweites Gerät dazu, damit prüfbar ist, dass die neue
  //      AL-ID auf ALLEN verknüpften Geräten landet. ─────────────────────────
  const d = await makeIdentity();
  const r5 = await post('/identity/link', await signIdentityLink(d, EUDI, { device_name: 'Handy D' }));
  assertEq(r5.status, 200, '5 zweites Personen-Gerät D akzeptiert');
  assertEq(r5.json?.al_id, accountAlId, '5 D trägt zunächst die alte Konto-AL-ID');

  // Ohne Nachweis geht gar nichts — sonst könnte jeder, der eine Aregoland-ID
  // kennt, fremde Leute aus ihrer AL-ID werfen.
  const noSig = await post('/identity/change-al-id', { device_id: c.id });
  assertEq(noSig.status, 400, '5 Wechsel ohne Signatur abgelehnt');
  const foreign = await makeIdentity();
  const forged = await signAlIdChange(foreign);
  forged.device_id = c.id; // fremd signiert, auf C umgebogen
  const forgedRes = await post('/identity/change-al-id', forged);
  assertEq(forgedRes.status, 403, '5 Wechsel mit fremder Signatur abgelehnt');
  // Mitsignierter Zeitstempel: signiert wird ts A, gesendet ts B → ablehnen.
  const tampered = await signAlIdChange(c, { signedTimestamp: new Date(Date.now() - 1000).toISOString() });
  const tamperedRes = await post('/identity/change-al-id', tampered);
  assertEq(tamperedRes.status, 403, '5 Wechsel mit umgebogenem Zeitstempel abgelehnt');
  assertEq(await whoamiAlId(c), accountAlId, '5 AL-ID nach den abgelehnten Versuchen unverändert');

  const ch1 = await post('/identity/change-al-id', await signAlIdChange(c));
  assertEq(ch1.status, 200, '5 signierter Wechsel akzeptiert');
  const alId2 = ch1.json?.al_id;
  assertEq(typeof alId2 === 'string' && alId2.startsWith('AL-'), true, '5 frische AL-ID geliefert');
  assertEq(alId2 !== accountAlId, true, `5 neue AL-ID ist eine andere (${accountAlId} → ${alId2})`);
  assertEq(await whoamiAlId(c), alId2, '5 /whoami des wechselnden Geräts liefert die neue AL-ID');
  assertEq(await whoamiAlId(d), alId2, '5 Geschwister-Gerät D trägt dieselbe neue AL-ID');
  withDb((s) => {
    assertEq(s.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.al_id, alId2,
      '5 Anker auf die neue AL-ID geschwenkt');
    assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.n, 1,
      '5 weiterhin genau EINE Anker-Zeile (keine Historie)');
    // Die alte ID darf an keinem Gerät des Kontos mehr hängen. (Die verwaisten
    // Zeilen von A/B aus Schritt 3 gehören nicht mehr zum Konto und bleiben.)
    assertEq(s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_registry reg
         JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
        WHERE eil.eudi_hash = ? AND reg.al_id = ?`).get(EUDI, accountAlId)?.n, 0,
      '5 kein Konto-Gerät trägt noch die alte AL-ID');
  });

  // ── 6) Sperrfrist (Aras 960m): ein Wechsel je 24 h, server-seitig. ─────────
  const ch2 = await post('/identity/change-al-id', await signAlIdChange(d));
  assertEq(ch2.status, 429, '6 zweiter Wechsel innerhalb 24 h abgelehnt');
  assertEq(ch2.json?.error, 'change_too_soon', '6 klare Ablehnung');
  assertEq(typeof ch2.json?.next_change_at === 'string', true, `6 nennt den Zeitpunkt (${ch2.json?.next_change_at})`);
  assertEq(await whoamiAlId(c), alId2, '6 AL-ID nach dem abgelehnten Versuch unverändert');

  // ── 7) Sperrfrist abgelaufen → wieder erlaubt; freigewordene IDs bleiben tot. ─
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, EUDI));
  const ch3 = await post('/identity/change-al-id', await signAlIdChange(d));
  assertEq(ch3.status, 200, '7 Wechsel nach abgelaufener Sperrfrist erlaubt');
  const alId3 = ch3.json?.al_id;
  assertEq(alId3 !== alId2 && alId3 !== accountAlId, true, `7 wieder eine frische AL-ID (${alId3})`);
  withDb((s) => {
    // Kein Handel mit AL-IDs: eine freigewordene Nummer darf nirgends wieder
    // auftauchen — weder als Anker noch an einem Gerät.
    for (const [dead, label] of [[accountAlId, 'erste'], [alId2, 'zweite']]) {
      assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE al_id = ?`).get(dead)?.n, 0,
        `7 ${label} freigewordene AL-ID ist an keinem Anker`);
    }
    assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_registry WHERE al_id = ?`).get(alId2)?.n, 0,
      '7 zweite freigewordene AL-ID ist an keinem Gerät');
  });

  // ── 8) Abgespaltenes Profil (is_separated=1, KEIN Anker) wechselt ebenfalls. ─
  const SEP_EUDI = 'eudi-hash-997a-separated';
  const s1 = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(s1, SEP_EUDI))).status, 200, '8 Profil S registriert');
  const s2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(s2, SEP_EUDI, { device_name: 'Gerät S2' }))).status, 200,
    '8 zweites Gerät S2 verknüpft');
  const sMainAlId = await whoamiAlId(s1);
  assertEq((await post('/identity/separate', await signIdentitySeparate(s1, SEP_EUDI, 'mark', s2.id))).status, 200,
    '8 S2 abgespalten');
  const sepAlIdBefore = await whoamiAlId(s2);
  assertEq(sepAlIdBefore !== sMainAlId, true, `8 abgespaltenes Profil hat eine eigene AL-ID (${sepAlIdBefore})`);
  const ch4 = await post('/identity/change-al-id', await signAlIdChange(s2));
  assertEq(ch4.status, 200, '8 abgespaltenes Profil darf wechseln (ohne Anker)');
  assertEq(ch4.json?.al_id !== sepAlIdBefore, true, `8 frische AL-ID fürs abgespaltene Profil (${ch4.json?.al_id})`);
  assertEq(await whoamiAlId(s1), sMainAlId, '8 Hauptprofil-AL-ID vom Wechsel unberührt');
  assertEq((await post('/identity/change-al-id', await signAlIdChange(s2))).status, 429,
    '8 Sperrfrist greift auch ohne Anker');

  // ── 9) Speicher-Gerät (Nest) hat keine Personen-AL-ID → kann nicht wechseln. ─
  const nestRes = await post('/identity/change-al-id', await signAlIdChange(nest));
  assertEq(nestRes.status, 403, '9 Nest kann keine AL-ID wechseln');
  assertEq(nestRes.json?.error, 'storage_device_has_no_al_id', '9 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id), undefined,
    '9 Nest hat weiterhin keine AL-ID-Zeile'));

  // ── 10) Der Wechsel ist kein zweiter Vergabe-Weg: wer noch gar keine AL-ID
  //       hat, bekommt hier auch keine — sonst könnte man mit frisch erzeugten
  //       Schlüsseln beliebig viele Nummern aus dem Zähler ziehen. ───────────
  const stranger = await makeIdentity();
  const strangerRes = await post('/identity/change-al-id', await signAlIdChange(stranger));
  assertEq(strangerRes.status, 404, '10 Gerät ohne AL-ID kann nichts wechseln');
  assertEq(strangerRes.json?.error, 'no_al_id', '10 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(stranger.id), undefined,
    '10 und bekommt dabei auch keine angelegt'));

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
