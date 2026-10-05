// Smoke-Test 1133i — der Vor-Ort-QR eines Kinder-Hauses.
//
// Hintergrund: In ein Haus, dessen oberste Stufe unter FSK 16 liegt, kommt man
// nur über einen QR, den Gründer oder Admin in Person zeigt. Sechs Zeichen kann
// man vorlesen, abtippen und in einen Link legen — genau die freie Weiter-
// reichung, die bei einem Haus voller Kinder unter 16 nicht sein darf. An seine
// Stelle tritt ein langes Zufallswort (`QR` + 26 Zeichen), das kein Mensch
// abtippt, dazu eine erzwungene Einmal-Verwendung und ein Server-Deckel von zwei
// Minuten auf die Laufzeit.
//
// DIE ENTSCHEIDUNGEN, die dieser Test festnagelt (Card 6.14):
//
//   1. Maßgeblich ist die OBERSTE Stufe der Menge, nicht die unterste. `{0,6,12}`
//      ist ein reines Kinder-Haus (seit 1133h kommt dort kein Erwachsener hinein)
//      → QR-Pflicht. Steht 16 oder 18 in der Menge, hat das Haus erwachsene
//      Mitglieder und bleibt beim Kurzcode. Prüfung Q8 hält das fest — mit der
//      Untergrenze gebaut wäre `{12,16,18}` fälschlich QR-pflichtig und jedes
//      normale Haus mit Kindern verlöre seinen Kurzcode.
//
//   2. Der Riegel greift auch beim NACHSCHLAGEN, nicht nur beim Ausstellen.
//      Sonst wäre die Regel vom ersten Tag an löchrig: ein Haus, das erst später
//      eine Kinder-Freigabe bekommt, hätte noch abtippbare Kurzcodes von vorher
//      im Umlauf. Prüfung B1/B2.
//
//   3. Ein Fehlversuch verbraucht keinen gültigen Token — im Nachschlagen wird
//      VOR dem Einmal-Verbrauch abgebogen (Prüfung B2 misst, dass die Zeile
//      stehen bleibt).
//
// Prüft:
//   Q1. Kurzcode für ein Kinder-Haus → 400 qr_only, und NICHTS geschrieben.
//   Q2. QR-Token für dasselbe Haus → 200, Zeile mit single_use=1.
//   Q3. Der Server deckelt die Laufzeit auf 2 Minuten, auch wenn 30 Tage
//       gewünscht waren.
//   Q4. Eine selbst gewählte KÜRZERE Frist bleibt (der Deckel wirkt nur nach oben).
//   Q5. Einmal-Verwendung (2945): ein GET verbraucht nichts mehr (zweiter GET
//       → 200); verbraucht wird der Code von der Beitrittsanfrage, die ihn
//       trägt (`invite_code`) — eine Anfrage an einen anderen Adressaten
//       verbraucht ihn nicht, die passende schon; danach GET → 404.
//   Q6. Normales Haus: Kurzcode weiter erlaubt, Laufzeit und single_use
//       unverändert wie geschickt.
//   Q7. Auch ein normales Haus darf den langen Token nehmen — der Server ersetzt
//       ihn NICHT durch einen selbst gewürfelten Kurzcode (sonst wäre die vom
//       Client daraus abgeleitete Versiegelung der Namen nicht mehr zu öffnen).
//   Q8. Menge mit 16 darin (`{12,16,18}`) ist KEIN Kinder-Haus → Kurzcode geht.
//   B1. Bestand: ein Kurzcode, ausgestellt BEVOR das Haus zum Kinder-Haus wurde,
//       ist danach nicht mehr einlösbar → 404.
//   B2. …und der Fehlversuch hat die Zeile nicht verbraucht (sie steht noch).
//   B3. Der QR-Token desselben Hauses löst nach dem Umschalten weiter auf.
//   K1. 1133j — ein Zwölfjähriger bekommt auch für ein dem Server UNBEKANNTES
//       Haus keinen Kurzcode (sonst wäre der teilbar und die Beitrittsanfrage
//       liefe bei ihm auf: der offene Kontakt-Weg zu Fremden, wegen dem die
//       Stufe einmal 18 war).
//   K2. …den QR-Token bekommt er, mit erzwungener Einmal-Verwendung.
//   K3. Die Grenze liegt bei 16: ein Sechzehnjähriger behält den Kurzcode.
//   K4. Die Haus-Stufe wirkt unabhängig davon weiter — auch ein Aussteller über
//       16 bekommt am Kinder-Haus keinen Kurzcode.
//
// Lauf: node signaling-server/invite-qr-only.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, online, signInviteCreate } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { signiere } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-qr-only.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1130a: Einladungscodes stellt nur aus, wer ein Haus gründen dürfte. Die
// Identität braucht die Stufe, sonst schlüge der Alters-Riegel zu, bevor der
// hier geprüfte QR-Riegel überhaupt sichtbar wird.
const founderIdent = await makeIdentity();
// 1714et: `space:create` steht auf 16 — ein Zwölfjähriger lädt gar nicht mehr
// ein. Er bleibt hier als Fall, weil die ZUSICHERUNG dieselbe ist wie seit 1133j
// („nichts Weiterreichbares für ein Kind"); nur trägt sie jetzt der Alters-Riegel
// statt der zweiten Bedingung im Endpunkt (Block K).
const kindIdent = await makeIdentity();
const sechzehnIdent = await makeIdentity();

const KID_SPACE = 'space-qr-only-kind';       // {0,6,12} → Kinder-Haus
const MIXED_SPACE = 'space-qr-only-gemischt'; // {12,16,18} → normales Haus
const NORMAL_SPACE = 'space-qr-only-normal';  // keine Freigabe → [18]
const LATE_SPACE = 'space-qr-only-spaeter';   // wird erst beim Neustart zum Kinder-Haus

const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function shortCode() {
  let s = '';
  for (let i = 0; i < 6; i++) s += CHARSET[Math.floor(i * 5 + s.length) % CHARSET.length];
  // Eindeutig genug für einen Test-Lauf, ohne Zufall (der Server prüft nur die Gestalt).
  return (s + 'QZ').slice(0, 6);
}
let shortCounter = 0;
function nextShortCode() {
  shortCounter++;
  const n = shortCounter.toString(32).toUpperCase().replace(/[01]/g, '9');
  return (n + shortCode()).slice(0, 6);
}
function nextQrToken() {
  let s = 'QR';
  for (let i = 0; i < 26; i++) s += CHARSET[(i * 7 + shortCounter * 3 + 5) % CHARSET.length];
  shortCounter++;
  return s;
}

const childOutput = [];
let childExit = null;
// `kinderHaeuser` schaltet um, welche Häuser der Server beim Start als
// Kinder-Häuser kennt — so wird LATE_SPACE zwischen zwei Läufen eines (Block B).
function startServer(kinderHaeuser) {
  childExit = null;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founderIdent.id]: 18, [kindIdent.id]: 12, [sechzehnIdent.id]: 16 }),
      AREGOLAND_FSK_APPROVALS: JSON.stringify({
        [KID_SPACE]: [0, 6, 12],
        [MIXED_SPACE]: [12, 16, 18],
        ...kinderHaeuser,
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((res) => {
    child.once('exit', () => res());
    child.kill('SIGKILL');
  });
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assertTrue(v, label) {
  if (!v) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

const JSON_H = { 'Content-Type': 'application/json' };

/** Stellt einen Code aus — signiert wie die App (1137). */
async function mint(spaceId, code, extra = {}, ident = founderIdent) {
  const body = await signInviteCreate(ident, spaceId, {
    role: 'member', code, expiresAt: null, singleUse: false, sealed: '', joinIdentity: 'displayName', ...extra,
  });
  const r = await fetch(`${BASE}/invite`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// 2945t: the lookup needs a proven session (the FSK gate must know who asks).
// The looker-up is the twelve-year-old: he is who the QR rule is for, and his
// level stands in the kid house's set, so the entry door lets him through at
// every house this run looks up. A server restart kills the tokens — he signs
// in again after it (`lookupOnline`).
let lookupToken = null;
async function lookupOnline() {
  lookupToken = null;
  sockets.push(await online(TEST_PORT, kindIdent, { onAuthOk: (m) => { lookupToken = m.session_token ?? null; } }));
  if (!lookupToken) throw new Error('kein session_token aus auth_ok — Testaufbau kaputt');
}
async function getInvite(code) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, {
    headers: lookupToken ? { 'x-session-token': lookupToken } : {},
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** Liest die gespeicherte Zeile direkt — der Deckel ist nur dort sichtbar. */
function row(code) {
  const db = new Database(TEST_DB, { readonly: true });
  db.pragma('busy_timeout = 5000');
  try {
    return db.prepare('SELECT short_code, expires_at, single_use FROM invite_registry WHERE short_code = ?').get(code) ?? null;
  } finally { db.close(); }
}

let child = startServer({});
let socket = null;
const sockets = [];
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet');
  // Anmelden, damit die Hand-Stufe in die Konto-Zeile wandert (1130a).
  socket = await online(TEST_PORT, founderIdent);
  // 1133j: Auch die gestuften Konten einmal anmelden — ohne das läse
  // `getAccountFsk` eine 0 und der Alters-Riegel schlüge zu, bevor der hier
  // geprüfte QR-Riegel überhaupt sichtbar wird.
  sockets.push(await online(TEST_PORT, sechzehnIdent));
  await lookupOnline();

  // ── Block Q: Ausstellen ───────────────────────────────────────────────────
  console.log('\n[Q] Ausstellen');

  const kidShort = nextShortCode();
  const q1 = await mint(KID_SPACE, kidShort);
  assertEq(q1.status, 400, 'Q1 Kurzcode für Kinder-Haus abgelehnt');
  assertEq(q1.json?.error, 'qr_only', 'Q1 Grund genannt');
  assertEq(row(kidShort), null, 'Q1 nichts geschrieben');

  const kidToken = nextQrToken();
  const q2 = await mint(KID_SPACE, kidToken);
  assertEq(q2.status, 200, 'Q2 QR-Token angenommen');
  assertEq(q2.json?.code, kidToken, 'Q2 Token unverändert zurück');
  assertEq(row(kidToken)?.single_use, 1, 'Q2 Einmal-Verwendung erzwungen');

  // Q3: 30 Tage gewünscht → der Server deckelt auf 2 Minuten.
  const langToken = nextQrToken();
  const weit = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  assertEq((await mint(KID_SPACE, langToken, { expiresAt: weit })).status, 200, 'Q3 angenommen');
  const q3Rest = new Date(row(langToken).expires_at).getTime() - Date.now();
  assertTrue(q3Rest > 0 && q3Rest <= 2 * 60 * 1000 + 2000, `Q3 Laufzeit gedeckelt (${Math.round(q3Rest / 1000)}s statt 30 Tage)`);

  // Q4: eine kürzere eigene Frist bleibt — der Deckel wirkt nur nach oben.
  const kurzToken = nextQrToken();
  const kurz = new Date(Date.now() + 30 * 1000).toISOString();
  assertEq((await mint(KID_SPACE, kurzToken, { expiresAt: kurz })).status, 200, 'Q4 angenommen');
  assertEq(row(kurzToken).expires_at, kurz, 'Q4 kürzere Frist unverändert');

  // Q5: Einmal-Verwendung — verbraucht von der Anfrage, nicht vom Lesen (2945).
  assertEq((await getInvite(kidToken)).status, 200, 'Q5 erster Scan löst auf');
  assertEq((await getInvite(kidToken)).status, 200, 'Q5 zweiter Scan verbraucht nichts (Lesen ist kein Verbrauch)');
  const anfrage = async (gruenderId) => {
    const ts = Date.now();
    const r = await fetch(`${BASE}/join-request`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        user_id: kindIdent.id, space_id: KID_SPACE, gruender_id: gruenderId, timestamp: ts, invite_code: kidToken,
        signature: await signiere(kindIdent.priv, `join-request|${kindIdent.id}|${KID_SPACE}|${gruenderId}|${ts}`),
        user_public_key_jwk: kindIdent.jwk,
      }),
    });
    return r.status;
  };
  assertEq(await anfrage(sechzehnIdent.id), 200, 'Q5 Anfrage an einen anderen Adressaten steht');
  assertTrue(row(kidToken) !== null, 'Q5 …und verbraucht den Code NICHT (Adressat passt nicht)');
  assertEq(await anfrage(founderIdent.id), 200, 'Q5 Anfrage mit dem Code an den Aussteller steht');
  assertEq(row(kidToken), null, 'Q5 …und verbraucht den Code');
  assertEq((await getInvite(kidToken)).status, 404, 'Q5 danach läuft der Scan ins Leere');

  // Q6: normales Haus bleibt, wie es war.
  const normShort = nextShortCode();
  const normFrist = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  assertEq((await mint(NORMAL_SPACE, normShort, { expiresAt: normFrist })).status, 200, 'Q6 Kurzcode weiter erlaubt');
  assertEq(row(normShort).expires_at, normFrist, 'Q6 gewählte Laufzeit unangetastet');
  assertEq(row(normShort).single_use, 0, 'Q6 keine Einmal-Verwendung aufgezwungen');

  // Q7: langer Token auch am normalen Haus — nicht stillschweigend ersetzt.
  const normToken = nextQrToken();
  const q7 = await mint(NORMAL_SPACE, normToken);
  assertEq(q7.status, 200, 'Q7 langer Token am normalen Haus angenommen');
  assertEq(q7.json?.code, normToken, 'Q7 nicht durch Server-Kurzcode ersetzt');

  // Q8: Menge mit 16 darin ist KEIN Kinder-Haus.
  const mixedShort = nextShortCode();
  assertEq((await mint(MIXED_SPACE, mixedShort)).status, 200, 'Q8 {12,16,18} behält den Kurzcode');

  // ── Block B: Bestand — der Riegel greift auch beim Nachschlagen ────────────
  console.log('\n[B] Bestand: Haus wird erst später zum Kinder-Haus');

  const bestandShort = nextShortCode();
  const bestandToken = nextQrToken();
  assertEq((await mint(LATE_SPACE, bestandShort)).status, 200, 'B0 Kurzcode ausgestellt, solange das Haus normal ist');
  assertEq((await mint(LATE_SPACE, bestandToken)).status, 200, 'B0 QR-Token daneben ausgestellt');
  assertEq((await getInvite(bestandShort)).status, 200, 'B0 Kurzcode löst auf (noch normal)');

  await stopServer(child);
  child = startServer({ [LATE_SPACE]: [0, 6, 12] });
  await waitForReady();
  console.log('server mit Kinder-Freigabe für das Haus neu gestartet');
  await lookupOnline();

  assertEq((await getInvite(bestandShort)).status, 404, 'B1 Alt-Kurzcode nicht mehr einlösbar');
  assertTrue(row(bestandShort) !== null, 'B2 Fehlversuch hat die Zeile nicht verbraucht');
  assertEq((await getInvite(bestandToken)).status, 200, 'B3 QR-Token löst weiter auf');

  // ── Block K: der Aussteller selbst ist ein Kind (1133j, umgestellt 1714et) ──
  //
  // **Die Zusicherung ist dieselbe geblieben, der Riegel dahinter ist ein
  // anderer.** Bis 1714et stand `space:create` auf 12: ein Zwölfjähriger durfte
  // einladen und wurde erst von der zweiten Bedingung im Endpunkt gestoppt
  // (`getAccountFsk(founderId) < 16`) — sonst hätte er für eine ausgedachte
  // Haus-Kennung einen abtippbaren Kurzcode bekommen (der Server kennt das Haus
  // nicht → Rückfall auf `[18]`), und die Beitrittsanfrage des Einlösers wäre bei
  // ihm gelandet.
  //
  // Seit 1714et steht `space:create` auf 16. Derselbe Mensch kommt damit GAR
  // NICHT MEHR bis zu dieser Bedingung — der Alters-Riegel eine Zeile höher
  // weist ihn ab, und zwar strenger: nicht „nur der QR", sondern gar nichts. Das
  // wird hier gemessen, weil die alte Erwartung (400 `qr_only`) heute genau dann
  // grün wäre, wenn jemand die Schwelle wieder senkt und dabei den unteren
  // Riegel mit ausbaut.
  //
  // Die zweite Bedingung im Endpunkt bleibt trotzdem stehen und ist damit von
  // außen NICHT mehr messbar — sie trägt in dem Augenblick wieder, in dem die
  // Schwelle sinkt (Begründung dort, **S12**). Ein Lauf, der sie messen wollte,
  // müsste `space:create` selbst verstellen; das misst dann die Bau-Umgebung und
  // nicht den Server.
  console.log('\n[K] Aussteller unter 16 kommt gar nicht erst bis zum QR-Riegel');

  const UNBEKANNT = 'space-qr-only-gibt-es-nicht';
  const k1 = await mint(UNBEKANNT, nextShortCode(), {}, kindIdent);
  assertEq(k1.status, 403, 'K1 Zwölfjähriger wird schon am Alters-Riegel abgewiesen');
  assertEq(k1.json?.error, 'fsk_zu_niedrig', 'K1 Grund genannt');
  assertEq(k1.json?.feature, 'space:create', 'K1 und zwar am Merkmal space:create');

  const kindToken = nextQrToken();
  assertEq((await mint(UNBEKANNT, kindToken, {}, kindIdent)).status, 403,
    'K2 auch den QR-Token bekommt er nicht mehr');
  assertEq(row(kindToken) ?? undefined, undefined, 'K2 und es entsteht keine Zeile');

  // K3: die Grenze liegt bei 16, nicht bei 18 — ein Sechzehnjähriger ist kein Kind
  // mehr im Sinne dieser Regel und behält den Kurzcode am normalen Haus.
  assertEq((await mint(NORMAL_SPACE, nextShortCode(), {}, sechzehnIdent)).status, 200,
    'K3 Sechzehnjähriger behält den Kurzcode');

  // K4: Am Kinder-Haus hilft auch dem Erwachsenen nichts — die Haus-Stufe wirkt
  // unabhängig von der des Ausstellers (sonst wäre Block Q von K überdeckt).
  assertEq((await mint(KID_SPACE, nextShortCode(), {}, sechzehnIdent)).status, 400,
    'K4 Haus-Stufe wirkt auch für einen Aussteller über 16');

  console.log('\nALLE PRÜFUNGEN BESTANDEN');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || String(e)));
  if (childOutput.length) {
    console.error('\n--- Server-Ausgabe ---');
    for (const [k, v] of childOutput.slice(-30)) console.error(`[${k}] ${v.trim()}`);
  }
} finally {
  try { socket?.close?.(); } catch {}
  for (const s of sockets) { try { s?.close?.(); } catch {} }
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
process.exit(failed ? 1 : 0);
