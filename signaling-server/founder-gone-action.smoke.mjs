// Was passiert mit den Häusern, wenn der Gründer weg ist (Card 6.72/6.84).
//
// Früher entschied das der LÖSCHGRUND: nur bei `unpaid` blieben die Häuser
// stehen, bei `manual`/`auto_cleanup` gingen sie mit weg. Der `unpaid`-Pfad hatte
// keinen Aufrufer mehr — die Erben-Übergabe konnte also nie auslösen.
// Jetzt entscheidet die Einstellung AM HAUS, und der Grund spielt keine Rolle:
//   * `transfer` (Standard, auch für Bestands-Häuser) → das Haus bleibt die
//     zugesagten 60 Tage stehen und fällt dann.
//   * `dissolve` → das Haus geht mit dem Konto weg, wie bisher.
//
// 1617 Schritt E: IN DIESEN 60 TAGEN RÜCKT NIEMAND NACH. Bis dahin lief hier
// eine Erbfolge — Index, 14-Tage-Fenster pro Erbe, Annehmen und Ablehnen. Aras
// (1617c): „nieder damit komplett … Keine Automatisierung, keine Erbfolge,
// nichts der gleichen." Was in der Frist noch geschehen kann, ist die Annahme
// einer schon FREIGEGEBENEN Gründer-Übertragung ([[6.117]]); neu beantragen
// kann sie dort niemand, denn der Antrag verlangt die Unterschrift des
// eingetragenen Gründers — und dessen Konto ist gerade weggefallen.
//
// Die Frist ist damit keine Übergabe-Zeitachse mehr, sondern ein Zeitstempel an
// der Abo-Zeile (`founder_gone_at`). Sie hat keine eigene Tabelle mehr und
// braucht keine: sie fällt mit dem Haus über die Lösch-Kette.
// Der Server braucht dafür einen eigenen Spiegel der Einstellung: er entscheidet
// im Moment der Konto-Löschung und kennt die P2P-Haus-Daten nicht.
//
// GEMESSEN gegen `4c7d142` (main, 06.09.2026), Node v22.22.1: 5 von 5 Läufen
// grün, je 16 Prüfungen, kein Flackern. Mutanten im Server, jeder einzeln, mit
// seinem Sterbe-Halt:
//   * `heir-accept` wieder eingebaut ......... 2 rot, stirbt an „in der Frist: ein
//     Zugehöriger kann das Haus nicht an sich nehmen"
//   * die Frist wird beim Konto-Wegfall nie gesetzt ... 1 rot, stirbt an
//     „weitergeben: die 60-Tage-Frist steht an der Abo-Zeile"
//   * die Frist läuft nie ab (der stündliche Lauf feuert nicht) ... 1 rot,
//     stirbt an „in der Frist steht das Haus — nach der Frist fällt es"
//   * der Rückfall auf „auflösen" fehlt, wenn es keine Abo-Zeile gibt ... 1 rot,
//     stirbt an „ohne Abo-Zeile gibt es keine Frist"
//
// Und die Gegenprobe zum Anker der Messung: läuft der Konto-Abbau über gar kein
// Haus (`ownSpaceIds` leer), fallen 3 Halte — die Läufe messen also wirklich den
// Abbau und nicht bloß einen leeren Zustand.
//
// Lauf: `node signaling-server/founder-gone-action.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('founder-gone-action-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.S3_BUCKET = '';

const { runAutoCleanup1137c, runMaintenanceTick } = await import('./server.js');
const { openDb } = await import('./db.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) { ready = true; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server horcht nicht — Smoke abgebrochen.'); process.exit(1); }
}

const db = openDb(TEST_DB);

let ok = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { failed++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}
function rows(sql, params = []) {
  const res = db.exec(sql, params);
  return res.length ? res[0].values : [];
}
function exists(table, spaceId) {
  return rows(`SELECT space_id FROM ${table} WHERE space_id = ?`, [spaceId]).length > 0;
}

// ── Identität, die signieren kann (selbst-zertifizierend) ────────────────────
async function makeIdentity() {
  const pair = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKeyJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  const key = await globalThis.crypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const hex = (b) => Array.from(b).map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(hex(hash.slice(i, i + 2)));
  return { id: `AC-${groups.join('-')}`, privateKey: pair.privateKey, publicKeyJwk };
}
async function sign(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function setAction(spaceId, who, action, overrides = {}) {
  const timestamp = overrides.timestamp ?? Date.now();
  const deviceId = overrides.deviceId ?? who.id;
  const canonical = `space-founder-gone-action|${spaceId}|${deviceId}|${action}|${timestamp}`;
  const signature = overrides.signature ?? await sign(who.privateKey, canonical);
  return fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/founder-gone-action`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, action, signature, timestamp, public_key_jwk: who.publicKeyJwk }),
  });
}

const D = 24 * 60 * 60 * 1000;
const NOW_ISO = new Date().toISOString();
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

const gruender = await makeIdentity();
const fremd = await makeIdentity();

// ── Der Setz-Endpunkt ────────────────────────────────────────────────────────

const SETZ_HAUS = 'haus-setzen';
db.run(`INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`,
  [SETZ_HAUS, gruender.id, NOW_ISO, NOW_ISO]);

await check('Bestands-Haus steht auf „weitergeben" (Standard, rückwirkend für alle)', () => {
  assertEq(rows(`SELECT founder_gone_action FROM space_subscriptions WHERE space_id = ?`, [SETZ_HAUS])[0][0],
    'transfer', 'Standard');
});

await check('unsigniert → 401 signature_required', async () => {
  const res = await fetch(`${BASE}/spaces/${SETZ_HAUS}/founder-gone-action`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: gruender.id, action: 'dissolve' }),
  });
  assertEq(res.status, 401, 'status');
  assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
});

await check('unbekannte Wahl → 400 (keine stille Falsch-Übernahme)', async () => {
  const res = await setAction(SETZ_HAUS, gruender, 'vielleicht');
  assertEq(res.status, 400, 'status');
});

await check('Fremder darf die Wahl nicht stellen → 403', async () => {
  const res = await setAction(SETZ_HAUS, fremd, 'dissolve');
  assertEq(res.status, 403, 'status');
  assertEq((await res.json().catch(() => ({}))).error, 'nicht der Gründer', 'error');
});

await check('Haus ohne Abo-Zeile → 404 (legt keine an)', async () => {
  const res = await setAction('haus-unbekannt', gruender, 'dissolve');
  assertEq(res.status, 404, 'status');
  assertEq(exists('space_subscriptions', 'haus-unbekannt'), false, 'keine Zeile angelegt');
});

await check('der Gründer stellt auf „auflösen" um', async () => {
  const res = await setAction(SETZ_HAUS, gruender, 'dissolve');
  assertEq(res.status, 200, 'status');
  assertEq(rows(`SELECT founder_gone_action FROM space_subscriptions WHERE space_id = ?`, [SETZ_HAUS])[0][0],
    'dissolve', 'gespeichert');
});

await check('und wieder zurück auf „weitergeben"', async () => {
  const res = await setAction(SETZ_HAUS, gruender, 'transfer');
  assertEq(res.status, 200, 'status');
  assertEq(rows(`SELECT founder_gone_action FROM space_subscriptions WHERE space_id = ?`, [SETZ_HAUS])[0][0],
    'transfer', 'gespeichert');
});

// ── Die Entscheidung bei der Konto-Löschung ──────────────────────────────────
// Ein Konto, das der Auto-Cleanup wegräumt (400 Tage still, ohne EUDI), mit
// zwei Häusern: eines auf „weitergeben", eines auf „auflösen". Früher wären
// BEIDE mit weggegangen — der Grund `auto_cleanup` entschied das.

const TOT = 'AC-TOT-GRUENDER';
const H_TRANSFER = 'haus-weitergeben';
const H_DISSOLVE = 'haus-aufloesen';
// 1617 Schritt E: ein Haus, das der Server NUR aus dem Verzeichnis kennt —
// eingetragen, aber seither nie wieder verankert. Es steht damit auf dem
// Standard „weitergeben", hat aber keine Abo-Zeile, und die trägt seit 1617 die
// Frist.
const H_OHNE_ANKER = 'haus-ohne-ankerzeile';

db.run(`INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [TOT, iso(400 * D)]);
for (const [spaceId, action] of [[H_TRANSFER, 'transfer'], [H_DISSOLVE, 'dissolve']]) {
  db.run(`INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet) VALUES (?, ?, ?, ?, ?)`,
    [spaceId, spaceId, TOT, NOW_ISO, NOW_ISO]);
  db.run(`INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
          VALUES (?, ?, 'active', ?, ?, ?)`, [spaceId, TOT, action, NOW_ISO, NOW_ISO]);
}

db.run(`INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet) VALUES (?, ?, ?, ?, ?)`,
  [H_OHNE_ANKER, H_OHNE_ANKER, TOT, NOW_ISO, NOW_ISO]);

await check('Auto-Cleanup räumt das stille Konto weg', async () => {
  await runAutoCleanup1137c();
  assertEq(rows(`SELECT device_id FROM user_auth WHERE device_id = ?`, [TOT]).length, 0, 'Konto weg');
});

await check('„weitergeben": das Haus steht noch — Verzeichnis und Anker', () => {
  assertEq(exists('public_spaces', H_TRANSFER), true, 'Verzeichnis-Eintrag');
  assertEq(exists('space_subscriptions', H_TRANSFER), true, 'Abo-Zeile als Anker');
});

await check('„weitergeben": die 60-Tage-Frist steht an der Abo-Zeile', () => {
  // 1617 Schritt E: Sie stand bis dahin in einer eigenen Erben-Tabelle, mit
  // Erben-Index und 14-Tage-Fenster pro Erbe. Beides ist weg — es rückt niemand
  // mehr nach. Was bleibt, ist der Zeitstempel „ab hier laufen die 60 Tage".
  const r = rows(`SELECT founder_gone_at FROM space_subscriptions WHERE space_id = ?`, [H_TRANSFER]);
  assertEq(r.length, 1, 'Abo-Zeile');
  const gesetztAm = r[0][0];
  assertTrue(typeof gesetztAm === 'string' && !Number.isNaN(new Date(gesetztAm).getTime()),
    `Frist-Stempel erwartet, bekam ${JSON.stringify(gesetztAm)}`);
  const minutenHer = Math.abs(Date.now() - new Date(gesetztAm).getTime()) / 60_000;
  assertTrue(minutenHer < 5, `Stempel steht auf jetzt (war ${minutenHer.toFixed(1)} min her)`);
});

await check('„weitergeben": die Kennung des weggefallenen Gründers wird NICHT aufbewahrt', () => {
  // Die alte Übergabe-Zeile trug sie als `old_founder_id` — die Arego-ID eines
  // Kontos, das es nicht mehr gibt (**R6**). Gebraucht wurde sie für die
  // Erbfolge; die gibt es nicht mehr, also gibt es auch die Kennung nicht mehr.
  //
  // Der ANKER trägt sie weiter, und das ist etwas anderes: er sagt, wem das Haus
  // gehört, und daran misst sich, wer die Übertragung annehmen darf. Er ist
  // keine Aufbewahrung über den Zweck hinaus, sondern der Zweck selbst.
  assertEq(rows(`SELECT name FROM sqlite_master WHERE type='table' AND name='space_founder_deleted'`).length, 0,
    'die Erben-Tabelle gibt es nicht mehr');
});

await check('„auflösen": das Haus ist weg — Verzeichnis und Anker', () => {
  assertEq(exists('public_spaces', H_DISSOLVE), false, 'Verzeichnis-Eintrag');
  assertEq(exists('space_subscriptions', H_DISSOLVE), false, 'Abo-Zeile');
});

await check('ohne Abo-Zeile gibt es keine Frist — das Haus wird aufgelöst', () => {
  // Der Server kennt dieses Haus nur aus dem Verzeichnis. Die Frist hängt an der
  // Abo-Zeile; ohne sie hätte ein blankes UPDATE still nichts getroffen, und das
  // Haus stünde für immer — ohne Zeitstempel, ohne Endpunkt, ohne dass etwas rot
  // wird (**R6**). Aufgelöst statt stehengelassen ist die ehrlichere Wahl: ohne
  // Anker kann dieses Haus den Gründer ohnehin nie wechseln.
  //
  // Anker der Messung: die anderen beiden Häuser sind wie erwartet behandelt
  // worden. Ohne diesen Halt wäre die Zeile darunter auch dann grün, wenn der
  // Auto-Cleanup gar nicht gelaufen wäre.
  assertEq(exists('public_spaces', H_TRANSFER), true, 'Gegenprobe: das Haus MIT Anker steht noch');
  assertEq(exists('public_spaces', H_OHNE_ANKER), false, 'Verzeichnis-Eintrag weg');
  assertEq(exists('space_subscriptions', H_OHNE_ANKER), false, 'keine Abo-Zeile entstanden');
});

// ── 1617 Schritt E: In der Frist rückt NIEMAND nach ─────────────────────────
//
// Bis hierher konnte ein Erbe in diesem Fenster annehmen — mit seiner eigenen
// Unterschrift, ohne dass ein Mensch bei uns etwas davon wusste. Aras (1617c):
// „Wenn ein Gründer weg will, soll er dann das bei uns beantragen, nicht einfach
// selber machen." Der Weg ist weg; dass er weg BLEIBT, misst
// `founder-anchor.smoke.mjs` an der Wirkung.
//
// Hier wird die andere Hälfte gemessen: was in der Frist wirklich passiert.

const erbe = await makeIdentity();

await check('in der Frist: ein Zugehöriger kann das Haus nicht an sich nehmen', async () => {
  // Er gehört zum Haus (Anwesenheits-Liste) und unterschreibt korrekt — vor
  // 1617 wäre er damit durchgekommen. Der Server erkennt Zugehörigkeit an der
  // vom Gründer publizierten Liste; sie wird hier von Hand gesetzt, weil der
  // Gründer dieses Hauses eine blosse Kennung ohne Schlüssel ist (`AC-TOT-
  // GRUENDER`) und den echten Publikations-Weg gar nicht gehen könnte.
  db.run(
    `INSERT INTO space_channel_acl (space_id, channel_id, reader_ids, version, updated_at)
     VALUES (?, '__call__', ?, 1, ?)`,
    [H_TRANSFER, JSON.stringify([TOT, erbe.id]), NOW_ISO],
  );
  const timestamp = Date.now();
  const canonical = `space-heir-accept|${H_TRANSFER}|${erbe.id}|${timestamp}`;
  const signature = await sign(erbe.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(H_TRANSFER)}/heir-accept`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: erbe.id, signature, timestamp, public_key_jwk: erbe.publicKeyJwk }),
  });
  assertTrue(!res.ok, `erwartet: kein Erfolg, bekam ${res.status}`);
  // Die ZUSICHERUNG ist „der Anker springt nicht auf den Anrufer" — nicht „er
  // trägt weiter einen bestimmten Wert". Hier stand bis 1617 Schritt AF Punkt 5
  // `assertEq(anker, TOT)`, und das war ein Halt auf einen NAMEN: seit die
  // Kennung des gelöschten Gründers bei der Konto-Löschung herausgeht, wurde er
  // rot, obwohl der Angriff genauso scheitert wie vorher.
  const ankerJetzt = rows(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [H_TRANSFER])[0][0];
  assertTrue(String(ankerJetzt) !== erbe.id, 'der Anker ist NICHT auf den Anrufer gesprungen');
  // Und die neue Angabe daneben, als eigener Halt: in der Frist trägt der Anker
  // GAR KEINEN Gründer mehr (**R6** — die Arego-ID eines gelöschten Kontos wird
  // nicht 60 Tage weitergeführt, und das Verzeichnis lieferte sie sogar aus).
  assertEq(ankerJetzt, '', 'in der Frist steht dort kein Gründer mehr — auch nicht der weggefallene');
});

await check('in der Frist steht das Haus — nach der Frist fällt es', () => {
  // Die zugesagten 60 Tage sind keine Zierde: solange sie laufen, bleibt das
  // Haus. Erst danach baut der stündliche Lauf es ab.
  assertEq(exists('public_spaces', H_TRANSFER), true, 'vor Ablauf: Verzeichnis-Eintrag steht');
  runMaintenanceTick();
  assertEq(exists('public_spaces', H_TRANSFER), true, 'ein Lauf mitten in der Frist ändert nichts');

  db.run(`UPDATE space_subscriptions SET founder_gone_at = ? WHERE space_id = ?`,
    [new Date(Date.now() - 61 * D).toISOString(), H_TRANSFER]);
  runMaintenanceTick();
  assertEq(exists('public_spaces', H_TRANSFER), false, 'nach Ablauf: Verzeichnis-Eintrag weg');
  assertEq(exists('space_subscriptions', H_TRANSFER), false, 'nach Ablauf: Abo-Zeile weg');
});

await check('ein zweiter Annahme-Versuch wird abgewiesen', async () => {
  const timestamp = Date.now();
  const canonical = `space-heir-accept|${H_TRANSFER}|${erbe.id}|${timestamp}`;
  const signature = await sign(erbe.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(H_TRANSFER)}/heir-accept`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: erbe.id, signature, timestamp, public_key_jwk: erbe.publicKeyJwk }),
  });
  assertEq(res.status, 404, 'status');
});

console.log(`\n${ok} Prüfungen grün, ${failed} rot.`);
process.exit(failed === 0 ? 0 : 1);
