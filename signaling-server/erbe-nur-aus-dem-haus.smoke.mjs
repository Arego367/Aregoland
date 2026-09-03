// ERBE ANNEHMEN OHNE ERBFOLGE (Deckblatt 1533) — die Haus-Grenze an den beiden
// Übergabe-Wegen.
//
// DER BEFUND: `POST /spaces/:id/heir-accept` verlangte genau eines — eine
// Signatur, die belegt, dass dem Anrufer die mitgeschickte `device_id` gehört.
// Das ist eine Aussage über IHN, keine über das HAUS. Dass er Mitglied ist, dass
// er Erbe ist, dass er mit dem Haus überhaupt etwas zu tun hat, fragte niemand.
// Dahinter schwenkt `swingFounderAnchor` ihn in beide Gründer-Zeilen. Ein
// Fremder mit einem eigenen, ganz normalen Konto brauchte also nur die
// Haus-Kennung — und die ist kein Geheimnis (**S12**, **S17**).
//
// DER ZWEITE SCHADEN, der bleibt, auch wenn man den ersten übersieht:
// `acceptHeirOnServer` LÖSCHT die Übergabe-Zeile. Ein Fehlversuch löschte sie
// also mit — danach bekam der ECHTE Erbe auf seinen eigenen Aufruf `not_found`,
// und einen zweiten Anlauf gibt es nicht. Ein einziger fremder Aufruf sperrte
// den Erben dauerhaft aus und nahm dem Haus seine Übergabe.
//
// UND DER DRITTE: `heir-decline` ist nicht der harmlose Zwilling. Es stuft
// `current_heir_index` hoch. Wer ihn über das Ende der Kandidatenliste
// hinausdreht, macht das Haus unerbbar — `getCurrentHeirAtIndex` liefert dann
// auf JEDEM Gerät `null`, niemand kann mehr übernehmen, und am Ende der
// 60-Tage-Frist wird das Haus gelöscht. Enterben per Fernbedienung.
//
// WARUM ES EIN NETZ BRAUCHT: Alle drei brechen LEISE. Ein zu weit offener Weg
// sieht von aussen aus wie ein enger — es kommt ja eine 200 zurück, nur eben für
// den Falschen. Und ein zu ENGER Riegel ist der teurere Fehler: dann kommt der
// echte Erbe nicht mehr durch, das Haus verfällt nach 60 Tagen still, und
// gemerkt hätte es niemand, weil der Verlust erst am Fristende sichtbar wird.
// Darum steht hier zu JEDER Verweigerung ihre Gegenrichtung.
//
// WAS DIESER LAUF MISST (Riegel = `idIsSpaceInsider`, Card 6.110 — Gründer oder
// in der vom Gründer publizierten Anwesenheits-Liste):
//   • Fremder nimmt an  → 403, und die Übergabe-Zeile STEHT NOCH.
//   • Fremder nimmt an  → er steht in KEINER der beiden Gründer-Zeilen.
//   • Fremder lehnt ab  → 403, und `current_heir_index` hat sich nicht bewegt.
//   • Der Fremde bekommt dieselbe 403, ob eine Übergabe läuft, keine läuft oder
//     das Haus gar nicht existiert — der Riegel steht VOR dem Laden der Zeile,
//     also verrät die Antwort nicht, welches Haus gerade übernehmbar ist.
//   • Der ECHTE Erbe nimmt an → 200, und er steht in BEIDEN Gründer-Zeilen.
//   • Der ECHTE Erbe lehnt ab → 200, und der Index rückt um genau eins.
//
// WAS ER NICHT MISST, ausdrücklich: den RANG in der Erbfolge. „Ist an der Reihe"
// ist server-seitig nicht belegbar — die Reihenfolge (`heirOrder`) ist nirgends
// signiert, auch client-seitig nicht, und eine Mitglieder- oder Erbenliste führt
// der Server nach **S2** bewusst nicht. Ein Zugehöriger, der nicht an der Reihe
// ist, kommt hier also durch; ihn hält die empfängerseitige Prüfung der Geräte
// auf (`getCurrentHeirAtIndex`, fail-closed). Offen als eigener Befund.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. In die
// kuratierte Liste von Phase 1 gehört er NICHT: er lädt keinen App-Code und
// braucht darum kein tsx.
//
// VERLÄSSLICHKEIT, gemessen statt geschätzt. Gegen den HEILEN Stand: 10 von 10
// Läufen grün, 0 falsch rot. Gegenprobe mit 5 Mutanten, jeder vor seinem Lauf
// über seinen Marker im Baum NACHGEWIESEN (16 Prüfungen gesamt):
//   • Riegel am Annehmen ganz raus              → 8 von 16 rot
//   • Riegel am Ablehnen ganz raus              → 2 von 16 rot
//   • Riegel am Annehmen HINTER die Änderung    → 9 von 16 rot
//   • `idIsSpaceInsider` sagt immer JA          → 8 von 16 rot
//   • `idIsSpaceInsider` sagt immer NEIN        → 6 von 16 rot
//
// Die letzten beiden sind das eigentliche Netz, und sie gehören zusammen
// gelesen: „immer JA" fängt den zu weiten Riegel, „immer NEIN" den zu engen.
// Ohne den zweiten wäre der ganze Lauf mit einer Zeile `return 403` bestehbar —
// und genau die wäre der teurere Fehler (das Haus verfällt still nach 60 Tagen).
//
// Der dritte Mutant ist der, den man beim Lesen übersieht: der Riegel ist da,
// steht nur eine Zeile zu spät. Die Antwort ist dann trotzdem 403 — die
// Übergabe-Zeile ist aber schon gelöscht, und der echte Erbe kommt nie mehr
// durch. Er wird nicht daran rot, dass der Fremde durchkommt (tut er nicht),
// sondern daran, dass hinterher nichts mehr da ist.
//
// Lauf: `node signaling-server/erbe-nur-aus-dem-haus.smoke.mjs`.

import { existsSync, unlinkSync } from 'fs';
import { webcrypto } from 'crypto';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { makeIdentity, online } from './test-child-identity.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('erbe-nur-aus-dem-haus.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// ── Die Beteiligten ────────────────────────────────────────────────────────
//
// VOR dem Server-Import erzeugt: die Hand-Freischaltung der FSK-Stufe
// (`AREGOLAND_ACCOUNT_FSK`) wird beim Start EINMAL gelesen, und ohne Stufe weist
// der Anker-Weg das Haus-Anlegen mit 403 ab. Wer die Reihenfolge dreht, sieht
// einen Riegel, der gar nicht der gemessene ist.
const gruender = await makeIdentity();  // Gründer; sein Konto gilt als gelöscht
const erbe     = await makeIdentity();  // steht in der Anwesenheits-Liste
const fremd    = await makeIdentity();  // echtes, gültiges Konto — in keinem Haus

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({
  [gruender.id]: 18, [erbe.id]: 18, [fremd.id]: 18,
});

await import('./server.js');
const { openDb } = await import('./db.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server horcht nicht — Smoke abgebrochen.'); process.exit(1); }
}

const db = openDb(TEST_DB);
const iso = (ms) => new Date(ms).toISOString();
const TAG = 24 * 60 * 60 * 1000;
const CALL_ACL_CHANNEL = '__call__';
const HAUS      = gebundeneHausKennung(gruender.id, '1533-uebergabe');   // Haus MIT laufender Übergabe
const HAUS_OHNE = gebundeneHausKennung(gruender.id, '1533-ruhig');       // dasselbe Haus-Gerüst, OHNE Übergabe
const HAUS_NIE  = 'space-1533-gibt-es-nie'; // nie angelegt

const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

// Der Gründer meldet sich EINMAL an — sonst gibt es sein Konto gar nicht, und
// `getAccountFsk` liest die Stufe aus `user_auth`. Ohne Zeile ist die Stufe 0
// und das Haus-Anlegen scheitert an `space:create` (403). Wer das übersieht,
// misst einen Riegel, der gar nicht der gemeinte ist.
//
// Erbe und Fremder bleiben ABSICHTLICH offline: `heir-accept`/`-decline` weisen
// den Besitz über den mitgelieferten Schlüssel nach (`verifyIdentityOwnership`,
// selbst-zertifizierend), brauchen also keine offene Leitung. So misst dieser
// Lauf den Zugehörigkeits-Riegel und nicht nebenbei die Anmeldung.
const offen = [];
offen.push(await online(TEST_PORT, gruender));

// Spiegel von `canonicalAclsHash` in server.js — die Publikation wird gegen
// diesen Hash signiert.
async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Haus über seine echten Wege aufbauen: Anker + Anwesenheits-Liste.
async function hausBauen(spaceId) {
  const ts = Date.now();
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${spaceId}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (res.status !== 200) { console.error(`Anker ${spaceId} nicht angelegt: ${res.status}`); process.exit(1); }

  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, erbe.id] }];
  const version = Date.now();
  const ts2 = Date.now();
  const aclRes = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts2, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (aclRes.status !== 200) { console.error(`Liste ${spaceId} nicht publiziert: ${aclRes.status}`); process.exit(1); }

  // Zusätzlich in den Verzeichnis-Eintrag. Der Anker steht in ZWEI Tabellen —
  // `public_spaces` (Verzeichnis) und `space_subscriptions` (Abo-Zeile) —, und
  // `swingFounderAnchor` schwenkt BEIDE. Ein Haus, das nur eine davon hat (ein
  // privates), liesse die halbe Übernahme ungemessen: genau die Zeile, an der
  // hinterher `getSpaceFounderId` zuerst nachschaut.
  const ts3 = Date.now();
  const regRes = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name: `Haus ${spaceId}`, gruender_id: gruender.id,
      timestamp: ts3,
      signature: await sign(gruender.priv, `register-space|${spaceId}|${gruender.id}|${ts3}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (regRes.status !== 200) { console.error(`Verzeichnis ${spaceId} nicht angelegt: ${regRes.status}`); process.exit(1); }
}

await hausBauen(HAUS);
await hausBauen(HAUS_OHNE);

function uebergabeAnlegen(spaceId) {
  db.run(
    `INSERT INTO space_founder_deleted
       (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
        current_heir_index, current_heir_window_ends_at, status, reason)
     VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', 'manual')`,
    [spaceId, gruender.id, iso(Date.now() - TAG), iso(Date.now() + 59 * TAG),
     iso(Date.now() + 13 * TAG)],
  );
}

const uebergabe = (spaceId) => {
  const rows = db.exec(
    `SELECT status, current_heir_index FROM space_founder_deleted WHERE space_id = ?`, [spaceId],
  )[0]?.values ?? [];
  return rows.length ? { status: rows[0][0], index: rows[0][1] } : null;
};
const ankerVerzeichnis = (spaceId) =>
  (db.exec(`SELECT gruender_id FROM public_spaces WHERE space_id = ?`, [spaceId])[0]?.values ?? [[null]])[0][0];
const ankerAbo = (spaceId) =>
  (db.exec(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [spaceId])[0]?.values ?? [[null]])[0][0];

// Ein Aufruf, immer mit echter Signatur des angegebenen Kontos — die Identität
// ist also in JEDEM Fall sauber nachgewiesen. Gemessen wird ausschliesslich der
// Zugehörigkeits-Riegel dahinter, nie das Signatur-Tor davor.
async function ruf(weg, who, spaceId) {
  const ts = Date.now();
  const canonical = `space-heir-${weg}|${spaceId}|${who.id}|${ts}`;
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-${weg}`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      device_id: who.id, signature: await sign(who.priv, canonical),
      timestamp: ts, public_key_jwk: who.jwk,
    }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

uebergabeAnlegen(HAUS);

// ══ Gegenprobe VOR den Schweige-Prüfungen ═════════════════════════════════
//
// „Die Zeile steht noch" und „der Anker hat sich nicht bewegt" wären wertlos,
// wenn es gar nichts zu zerstören gäbe. Also erst belegen, dass die Übergabe
// wirklich läuft und der Anker wirklich auf dem alten Gründer steht.
expect(uebergabe(HAUS)?.status === 'awaiting_heir',
  'Vorbedingung: die Übergabe läuft wirklich (es gibt etwas zu zerstören)');
expect(ankerVerzeichnis(HAUS) === gruender.id && ankerAbo(HAUS) === gruender.id,
  'Vorbedingung: beide Gründer-Zeilen stehen wirklich auf dem alten Gründer');

// ══ Fall 1 — Der Fremde nimmt an ══════════════════════════════════════════
{
  const r = await ruf('accept', fremd, HAUS);
  expect(r.status === 403 && r.body.error === 'not_space_member',
    `Annehmen: der Fremde wird abgewiesen (war ${r.status} ${r.body.error ?? ''})`);
  expect(uebergabe(HAUS)?.status === 'awaiting_heir',
    'Annehmen: die Übergabe-Zeile STEHT NOCH — der Fehlversuch hat sie nicht mitgenommen');
  expect(ankerVerzeichnis(HAUS) === gruender.id,
    'Annehmen: der Fremde steht NICHT im Verzeichnis-Eintrag');
  expect(ankerAbo(HAUS) === gruender.id,
    'Annehmen: der Fremde steht NICHT in der Abo-Zeile');
}

// ══ Fall 2 — Der Fremde lehnt ab ══════════════════════════════════════════
{
  const vorher = uebergabe(HAUS)?.index;
  const r = await ruf('decline', fremd, HAUS);
  expect(r.status === 403 && r.body.error === 'not_space_member',
    `Ablehnen: der Fremde wird abgewiesen (war ${r.status} ${r.body.error ?? ''})`);
  expect(uebergabe(HAUS)?.index === vorher,
    `Ablehnen: der Erben-Index hat sich nicht bewegt (war ${vorher}, ist ${uebergabe(HAUS)?.index})`);
}

// ══ Fall 3 — Kein Anzeiger, welches Haus übernehmbar ist ══════════════════
//
// Der Riegel steht VOR dem Laden der Übergabe-Zeile. Für den Fremden fällt die
// Antwort darum Zeichen für Zeichen gleich aus — egal ob hier eine Übergabe
// läuft, keine läuft oder das Haus nie existiert hat. Wer den Riegel hinter
// `loadFounderDeletion` schöbe, machte 403-gegen-404 zur Landkarte der gerade
// übernehmbaren Häuser.
{
  const a = await ruf('accept', fremd, HAUS);       // Übergabe läuft
  const b = await ruf('accept', fremd, HAUS_OHNE);  // Haus da, keine Übergabe
  const c = await ruf('accept', fremd, HAUS_NIE);   // Haus gibt es nicht
  const gleich = JSON.stringify([a.status, a.body]) === JSON.stringify([b.status, b.body])
              && JSON.stringify([b.status, b.body]) === JSON.stringify([c.status, c.body]);
  expect(gleich,
    `Kein Anzeiger: laufende Übergabe, ruhiges Haus und unbekanntes Haus antworten identisch `
    + `(${a.status}/${a.body.error} · ${b.status}/${b.body.error} · ${c.status}/${c.body.error})`);
}

// ══ Fall 4 — Der ECHTE Erbe nimmt an (die andere Hälfte) ══════════════════
//
// Ohne diesen Fall wäre der ganze Lauf mit einem Riegel bestehbar, der JEDEN
// abweist — und der wäre der teurere Fehler: das Haus verfiele still.
{
  const r = await ruf('accept', erbe, HAUS);
  expect(r.status === 200,
    `Annehmen: der Zugehörige kommt durch (war ${r.status} ${r.body.error ?? ''})`);
  expect(ankerVerzeichnis(HAUS) === erbe.id,
    'Annehmen: der neue Gründer steht im Verzeichnis-Eintrag');
  expect(ankerAbo(HAUS) === erbe.id,
    'Annehmen: der neue Gründer steht in der Abo-Zeile');
  expect(uebergabe(HAUS) === null,
    'Annehmen: die Übergabe ist aufgelöst — die Zeile geht mit der Annahme');
}

// ══ Fall 5 — Der ECHTE Erbe lehnt ab (die andere Hälfte) ══════════════════
{
  uebergabeAnlegen(HAUS_OHNE);
  expect(uebergabe(HAUS_OHNE)?.index === 0,
    'Vorbedingung: frische Übergabe steht auf Index 0');
  const r = await ruf('decline', erbe, HAUS_OHNE);
  expect(r.status === 200,
    `Ablehnen: der Zugehörige kommt durch (war ${r.status} ${r.body.error ?? ''})`);
  expect(uebergabe(HAUS_OHNE)?.index === 1,
    `Ablehnen: der Erben-Index rückt um genau eins (ist ${uebergabe(HAUS_OHNE)?.index})`);
}

for (const ws of offen) { try { ws.close(); } catch {} }

console.log(`\n${ok} Prüfungen ok, ${fail} rot.`);
process.exit(fail === 0 ? 0 : 1);

