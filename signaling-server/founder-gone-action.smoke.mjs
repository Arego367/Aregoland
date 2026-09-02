// Was passiert mit den Häusern, wenn der Gründer weg ist (Card 6.72/6.84).
//
// Früher entschied das der LÖSCHGRUND: nur bei `unpaid` blieben die Häuser
// stehen, bei `manual`/`auto_cleanup` gingen sie mit weg. Der `unpaid`-Pfad hatte
// keinen Aufrufer mehr — die Erben-Übergabe konnte also nie auslösen.
// Jetzt entscheidet die Einstellung AM HAUS, und der Grund spielt keine Rolle:
//   * `transfer` (Standard, auch für Bestands-Häuser) → das Haus bleibt stehen
//     und geht in die 60-Tage-Erben-Übergabe.
//   * `dissolve` → das Haus geht mit dem Konto weg, wie bisher.
// Der Server braucht dafür einen eigenen Spiegel der Einstellung: er entscheidet
// im Moment der Konto-Löschung und kennt die P2P-Haus-Daten nicht.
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

const { runAutoCleanup1137c } = await import('./server.js');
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

db.run(`INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, 18, ?)`, [TOT, iso(400 * D)]);
for (const [spaceId, action] of [[H_TRANSFER, 'transfer'], [H_DISSOLVE, 'dissolve']]) {
  db.run(`INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet) VALUES (?, ?, ?, ?, ?)`,
    [spaceId, spaceId, TOT, NOW_ISO, NOW_ISO]);
  db.run(`INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, founder_gone_action, created_at, updated_at)
          VALUES (?, ?, 'active', ?, ?, ?)`, [spaceId, TOT, action, NOW_ISO, NOW_ISO]);
}

await check('Auto-Cleanup räumt das stille Konto weg', async () => {
  await runAutoCleanup1137c();
  assertEq(rows(`SELECT device_id FROM user_auth WHERE device_id = ?`, [TOT]).length, 0, 'Konto weg');
});

await check('„weitergeben": das Haus steht noch — Verzeichnis und Anker', () => {
  assertEq(exists('public_spaces', H_TRANSFER), true, 'Verzeichnis-Eintrag');
  assertEq(exists('space_subscriptions', H_TRANSFER), true, 'Abo-Zeile als Anker');
});

await check('„weitergeben": die 60-Tage-Übergabe läuft, Frist und Fenster stehen', () => {
  const r = rows(`SELECT old_founder_id, status, current_heir_index, grace_ends_at, current_heir_window_ends_at
                  FROM space_founder_deleted WHERE space_id = ?`, [H_TRANSFER]);
  assertEq(r.length, 1, 'Übergabe-Zeile');
  const [oldFounder, status, heirIndex, graceEnds, windowEnds] = r[0];
  assertEq(oldFounder, TOT, 'alter Gründer');
  assertEq(status, 'awaiting_heir', 'Status');
  assertEq(heirIndex, 0, 'erster Erbe ist dran');
  const tage = (iso) => Math.round((new Date(iso).getTime() - Date.now()) / D);
  assertEq(tage(graceEnds), 60, 'Frist in Tagen');
  assertEq(tage(windowEnds), 14, 'Fenster des ersten Erben in Tagen');
});

await check('„auflösen": das Haus ist weg — Verzeichnis und Anker', () => {
  assertEq(exists('public_spaces', H_DISSOLVE), false, 'Verzeichnis-Eintrag');
  assertEq(exists('space_subscriptions', H_DISSOLVE), false, 'Abo-Zeile');
});

await check('„auflösen": keine Übergabe-Zeile (nichts wartet auf einen Erben)', () => {
  assertEq(exists('space_founder_deleted', H_DISSOLVE), false, 'keine Übergabe-Zeile');
});

// ── 1183: Nimmt ein Erbe an, geht die Zeile mit ──────────────────────────────
//
// Vorher blieb sie als `heir_accepted` stehen — dauerhaft, ohne Frist und ohne
// Leser: `GET /spaces/founder-deletion-status` gibt ausdrücklich nur
// `awaiting_heir` heraus. Sie trug damit für immer die Arego-ID eines
// GELÖSCHTEN Kontos (`old_founder_id`) weiter (**R6**). Der Zweck endet mit der
// Annahme, also endet auch die Zeile dort.

const erbe = await makeIdentity();

// 1533: Der Erbe muss zum Haus GEHÖREN, sonst weist ihn `heir-accept` mit 403
// ab — die Übernahme hängt seither nicht mehr allein an seiner Signatur (die
// belegt nur, dass ihm SEINE eigene Kennung gehört, nicht dass er mit diesem
// Haus etwas zu tun hat). Der Server erkennt Zugehörigkeit an der vom Gründer
// publizierten Anwesenheits-Liste; die wird hier von Hand gesetzt, weil der
// Gründer dieses Hauses eine blosse Kennung ohne Schlüssel ist (`AC-TOT-
// GRUENDER`) und den echten Publikations-Weg gar nicht gehen könnte.
//
// Das ist kein Aufweichen der Prüfung, sondern das Nachziehen einer Annahme:
// dieser Lauf misst „was passiert mit den Häusern, wenn der Gründer weg ist" —
// dass ein Haus eine Anwesenheits-Liste hat, ist dabei der Normalfall, nicht
// die Ausnahme. Den Riegel selbst misst
// `signaling-server/erbe-nur-aus-dem-haus.smoke.mjs`, in beide Richtungen.
db.run(
  `INSERT INTO space_channel_acl (space_id, channel_id, reader_ids, version, updated_at)
   VALUES (?, '__call__', ?, 1, ?)`,
  [H_TRANSFER, JSON.stringify([TOT, erbe.id]), NOW_ISO],
);

await check('der Erbe nimmt an (echter signierter Aufruf) → 200', async () => {
  const timestamp = Date.now();
  const canonical = `space-heir-accept|${H_TRANSFER}|${erbe.id}|${timestamp}`;
  const signature = await sign(erbe.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(H_TRANSFER)}/heir-accept`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: erbe.id, signature, timestamp, public_key_jwk: erbe.publicKeyJwk }),
  });
  assertEq(res.status, 200, 'status');
});

await check('nach der Annahme: die Übergabe-Zeile ist weg (kein `heir_accepted`-Rest)', () => {
  assertEq(exists('space_founder_deleted', H_TRANSFER), false, 'Übergabe-Zeile');
  // Die Gegenprobe zur Wurzel: nirgends auf dem Server steht danach noch die
  // Arego-ID des gelöschten Gründers als alter Gründer eines Hauses.
  assertEq(rows(`SELECT space_id FROM space_founder_deleted WHERE old_founder_id = ?`, [TOT]).length, 0,
    'keine Zeile mehr mit dem gelöschten Gründer');
});

await check('die Annahme wirkt trotzdem: der Anker steht auf dem Erben', () => {
  assertEq(rows(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [H_TRANSFER])[0][0], erbe.id, 'Verzeichnis');
  assertEq(rows(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [H_TRANSFER])[0][0], erbe.id, 'Abo-Zeile');
});

await check('die Statusabfrage sagt danach nichts mehr (wie vorher schon)', async () => {
  const res = await fetch(`${BASE}/spaces/founder-deletion-status?space_ids=${encodeURIComponent(H_TRANSFER)}`);
  assertEq(res.status, 200, 'status');
  assertEq((await res.json()).deletions, {}, 'kein Eintrag');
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
