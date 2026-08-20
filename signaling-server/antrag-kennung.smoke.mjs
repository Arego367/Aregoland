// Kennung in den beiden Anträgen (Deckblatt 1146a, Cards 6.49 / 6.66).
//
// Aras 1136f: „Wir speichern Geräte ID nicht, also uns bringt diese Infos auch
// nichts was wir nutzen können. Es reicht AL-H-ID und das im Hintergrund AL-ID
// vorerst." Beide Antrags-Wege schrieben die Geräte-ID des Gründers sichtbar in
// ihr Forgejo-Issue — beim URL-Antrag sogar in ein anonym lesbares Repo.
//
// Warum es diesen Test gibt: Der bestehende Smoke des Schutz-Antrags
// (`space-protection-request.smoke.mjs`) läuft BEWUSST ohne Forgejo-Token und
// endet damit beim 503 — er sieht den Issue-Text nie. Der Text ist aber genau
// das, was hier zugesichert wird. Ohne diesen Test könnte die Zeile jederzeit
// still zurückkommen, und auffallen würde es erst an einem veröffentlichten
// Issue. Deshalb läuft hier ein GEFÄLSCHTES Forgejo mit: der Server legt seine
// Issues wirklich an, und wir lesen mit, was er sendet.
//
// Geprüft wird für BEIDE Wege:
//   1. Die Geräte-ID des Gründers steht in nichts, was rausgeht — nicht im
//      Body, nicht im Titel.
//   2. Die AL-H-ID des Hauses steht sichtbar in der Tabelle.
//   3. Die Haus-ID steht weiter da (`MANUAL_FSK_APPROVALS` nimmt sie — ohne sie
//      ließe sich die Freigabe nicht setzen).
//   4. Die persönliche AL-ID läuft beim Schutz-Antrag weiter unsichtbar im
//      Footer mit (`<!-- al-id:… -->`, die KZ erkennt daran das Profil) — und
//      taucht beim URL-Antrag NICHT auf: dessen Repo ist öffentlich.
//   5. Ein Haus ohne Kennung bricht nichts (`—`) und lockt die Geräte-ID nicht
//      als Ersatz zurück.
//   6. Kein Endpunkt VERGIBT eine Kennung — eine Vergabe dort ließe Nummern aus
//      dem Zähler verbrennen und Zeilen für Häuser anlegen, die es nicht gibt
//      (S2). Nötig ist sie auch nicht: der Gründer-Anker vergibt sie bei jedem
//      Mount, hier steht nur der Nachschlag (`readSpaceAlId`). Beim URL-Antrag
//      (6.66) kommt dazu, dass er weiterhin ohne Gründer-Nachweis offen steht.
//   7. Die Tages-Bremse je Gründer greift unverändert (5 Schutz-Anträge,
//      10 URL-Anträge) — sie hängt an der Geräte-ID, und die darf beim Umbau
//      nicht mit ihr aus dem Code verschwinden. Gemessen wird sie mit je
//      frischer Absender-IP, sonst schlägt die IP-Bremse zuerst zu und der
//      Punkt wäre blind.
//
// Lauf: `node signaling-server/antrag-kennung.smoke.mjs`

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';

const TEST_DB = '/tmp/aregoland-antrag-kennung-smoke.db';
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Zwei eigene, mit keinem anderen Smoke geteilte Ports: der Signaling-Server
// selbst und das gefälschte Forgejo. Geteilte Ports fallen mit EADDRINUSE um,
// wenn der Vorgänger seinen noch hält (Wache in tests/core-flows-gate.sh,
// Phase 1b).
const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// ── Gefälschtes Forgejo ──────────────────────────────────────────────────────
// Nimmt Issues an und legt sie ab. `/labels` antwortet 404 — `resolveLabelIds`
// fängt das ab und legt das Issue ohne Label an; genau dieser Pfad soll hier
// laufen, sonst bräuchte der Test eine Label-Verwaltung, die nichts beweist.
const gesendet = [];
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/issues')) {
      let geparst = {};
      try { geparst = JSON.parse(roh || '{}'); } catch {}
      gesendet.push({ url: req.url, ...geparst });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        number: gesendet.length,
        html_url: `http://127.0.0.1:${FORGEJO_PORT}/issues/${gesendet.length}`,
      }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';

await import('./server.js');
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); }
  else { bad++; console.error(`✗ ${msg}`); }
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

// Jede Anfrage mit eigener Absender-IP: die Pro-IP-Bremse (20/Minute) darf der
// Messung der Gründer-Bremse nicht in die Quere kommen.
let ipZaehler = 0;
async function post(pfad, body) {
  ipZaehler++;
  const r = await fetch(`${BASE}${pfad}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `203.0.113.${ipZaehler % 250}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const letztes = () => {
  const g = gesendet.at(-1) || {};
  return `${g.title || ''}\n${g.body || ''}`;
};

// Die Geräte-ID ist eine ECHTE — der Fingerabdruck eines frisch erzeugten
// Schlüssels. An einer erfundenen Zeichenkette wie „AL-SMOKE" ließe sich nicht
// zeigen, dass wirklich die Geräte-ID gemeint ist; und seit 1206 muss sie
// ohnehin echt sein: der Schutz-Antrag ist gründer-signiert, eine ausgedachte
// Kennung käme gar nicht mehr am Nachweis vorbei.
const gruender = await makeIdentity();
const zweitGruender = await makeIdentity();
const GRUENDER = gruender.id;
const HAUS = 'space-smoke-1146';
const HAUS_ALHID = 'AL-H-1146SMOKE';
const HAUS_OHNE = 'space-smoke-1146-ohne';
// 1206: Der zweite Antrag (Stufen-MENGE) läuft über ein eigenes Haus mit eigenem
// Gründer — die Tages-Bremse hängt am Gründer, und der ist jetzt ans Haus
// gebunden. Vorher genügte dafür eine zweite frei erfundene Kennung.
const HAUS_ZWEI = 'space-smoke-1206-zwei';
const HAUS_ZWEI_ALHID = 'AL-H-1206ZWEI';
const ANTRAGSTELLER_ALID = 'AL-1146ANTRAG';

// 1206: Der kanonische Signier-String des Schutz-Antrags — Spiegel von
// `submitSpaceProtectionRequest` (`spaces-api.ts`) und des Endpunkts.
async function schutzSigniert(body, identity) {
  const timestamp = Date.now();
  const canonical = `space-protection-request|${body.space_id}|${body.gruender_id}|${timestamp}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  return {
    ...body,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    gruender_public_key_jwk: identity.jwk,
  };
}
// Der Server erfährt erst über den Gründer-Anker, wem ein Haus gehört. Im
// Betrieb legt ihn der Gründer bei jedem Mount an; hier wird die Zeile geseedet
// — der Anker selbst ist in `space-protection-request.smoke.mjs` end-to-end
// geprüft, und ein direkter Seed hält diesen Test bei seiner Frage (was steht
// im Issue) statt bei der Anmeldemechanik.
function seedeAnker(spaceId, gruenderId) {
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO space_subscriptions
       (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
     VALUES (?, ?, NULL, 0, 'active', ?, ?)`,
    [spaceId, gruenderId, jetzt, jetzt],
  );
}

let failed = false;
try {
  await waitForReady();

  // Das Haus hat seine Kennung längst — im Betrieb vergibt sie der Gründer-Anker
  // bei jedem Mount, hier wird sie geseedet.
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 11460, ?)`,
    [HAUS, HAUS_ALHID, new Date().toISOString()],
  );
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 12060, ?)`,
    [HAUS_ZWEI, HAUS_ZWEI_ALHID, new Date().toISOString()],
  );
  // 1206: … und seinen Gründer. `HAUS_OHNE` bekommt bewusst nur den Anker und
  // KEINE Kennung — das ist der Fall „Haus ohne AL-H-ID" aus Punkt 5.
  seedeAnker(HAUS, GRUENDER);
  seedeAnker(HAUS_OHNE, GRUENDER);
  seedeAnker(HAUS_ZWEI, zweitGruender.id);

  const schutzAntrag = (extra = {}) => ({
    space_id: HAUS,
    gruender_id: GRUENDER,
    field: 'fsk',
    target_value: '6',
    institution: 'Beispiel-Träger e.V.',
    email: 'kontakt@beispiel-traeger.de',
    justification: 'Betreute Gruppe, Kinder ab 6.',
    space_name: 'Smoke-Haus',
    al_id: ANTRAGSTELLER_ALID,
    ...extra,
  });
  const urlAntrag = (slug, extra = {}) => ({
    space_id: HAUS,
    gruender_id: GRUENDER,
    slug_wish: slug,
    impressum_name: 'Beispiel-Träger e.V.',
    impressum_address: 'Musterweg 1\n12345 Musterstadt\nDeutschland',
    impressum_contact: 'kontakt@beispiel-traeger.de',
    ...extra,
  });

  // ── 1./2./3./4. Schutz-Antrag ─────────────────────────────────────────────
  const schutz = await post('/space-protection-request',
    await schutzSigniert(schutzAntrag(), gruender));
  check(schutz.status === 200, `1 Schutz-Antrag angenommen (${schutz.status})`);
  const schutzText = letztes();
  check(!schutzText.includes(GRUENDER), '1 Schutz-Antrag: Geräte-ID des Gründers steht nirgends');
  check(schutzText.includes(HAUS_ALHID), '2 Schutz-Antrag: AL-H-ID des Hauses steht drin');
  check(schutzText.includes(`| **AL-H-ID des Hauses** | \`${HAUS_ALHID}\` |`),
    '2b Schutz-Antrag: sichtbar als eigene Tabellenzeile');
  check(schutzText.includes(`| **Haus-ID** | \`${HAUS}\` |`),
    '3 Schutz-Antrag: Haus-ID bleibt sichtbar (MANUAL_FSK_APPROVALS nimmt sie)');
  check(schutzText.includes(`<!-- al-id:${ANTRAGSTELLER_ALID} -->`),
    '4 Schutz-Antrag: AL-ID des Antragstellers läuft unsichtbar im Footer mit');

  // ── 4b. 1156: Die Stufen-MENGE, und was der Reviewer daraus eintragen soll ─
  //
  // In `MANUAL_FSK_APPROVALS` bedeutet eine blanke Zahl „diese Stufe UND alles
  // darüber" (`12` = {12,16,18}). Wer sie aus einem Zielwert „FSK 0, 6, 12"
  // abschreibt, trüge damit etwas anderes ein, als beantragt wurde — und zwar
  // in die Richtung, die den Schutz senkt. Darum steht die Eintrag-Zeile fertig
  // im Issue, in der Listen-Form. Eigenes Haus mit eigenem Gründer, damit die
  // Tages-Bremse unten weiter bei ihrem gewohnten Stand misst (sie hängt am
  // Gründer, und der ist seit 1206 ans Haus gebunden).
  const menge = await post('/space-protection-request', await schutzSigniert(schutzAntrag({
    space_id: HAUS_ZWEI, gruender_id: zweitGruender.id, target_value: '0,6,12',
  }), zweitGruender));
  check(menge.status === 200, `4b Antrag mit Stufen-MENGE angenommen (${menge.status})`);
  const mengeText = letztes();
  check(mengeText.includes('| **Zielwert** | FSK 0, 6, 12 |'),
    '4c die Menge steht ausgeschrieben in der Tabelle');
  check(mengeText.includes(`'${HAUS_ZWEI}': [0, 6, 12],`),
    '4d und die Eintrag-Zeile in der LISTEN-Form');
  check(!mengeText.includes(zweitGruender.id),
    '4e auch beim zweiten Haus steht die Geräte-ID des Gründers nirgends');

  // ── 1./2./3./4. URL-Antrag ────────────────────────────────────────────────
  const url = await post('/space-url-request', urlAntrag('smoke-haus'));
  check(url.status === 200, `1 URL-Antrag angenommen (${url.status})`);
  const urlText = letztes();
  check(!urlText.includes(GRUENDER), '1 URL-Antrag: Geräte-ID des Gründers steht nirgends');
  check(urlText.includes(`| **AL-H-ID des Hauses** | \`${HAUS_ALHID}\` |`),
    '2 URL-Antrag: AL-H-ID des Hauses steht sichtbar drin');
  check(urlText.includes(`| **Haus-ID** | \`${HAUS}\` |`),
    '3 URL-Antrag: Haus-ID bleibt sichtbar');
  // Der Footer-Marker gehört NICHT hierher: dieses Repo ist anonym lesbar, ein
  // AL-ID-Marker wäre dort dieselbe Veröffentlichung wie die Geräte-ID vorher.
  check(!urlText.includes('al-id:'), '4 URL-Antrag: kein AL-ID-Marker im öffentlichen Repo');

  // ── 5. Haus ohne Kennung ──────────────────────────────────────────────────
  const ohne = await post('/space-protection-request',
    await schutzSigniert(schutzAntrag({ space_id: HAUS_OHNE }), gruender));
  check(ohne.status === 200, `5 Antrag für Haus ohne Kennung geht durch (${ohne.status})`);
  const ohneText = letztes();
  check(ohneText.includes('| **AL-H-ID des Hauses** | — |'),
    '5b ohne Kennung steht ein Strich in der Zeile');
  check(!ohneText.includes(GRUENDER), '5c und die Geräte-ID rutscht nicht als Ersatz zurück');

  // ── 6. Kein Endpunkt vergibt eine Kennung ─────────────────────────────────
  const zeilen = db.exec(
    `SELECT device_id FROM al_id_registry WHERE kind = 'space' AND device_id = ?`, [HAUS_OHNE]);
  check(!zeilen.length || !zeilen[0].values.length,
    '6 der Antrag hat dem unbekannten Haus KEINE Kennung vergeben');

  // ── 7. Tages-Bremse je Gründer ────────────────────────────────────────────
  // Schutz-Antrag: 5 pro Tag. Zwei sind oben schon verbraucht.
  let schutzBremse = null;
  for (let i = 0; i < 6 && schutzBremse === null; i++) {
    const r = await post('/space-protection-request',
      await schutzSigniert(schutzAntrag(), gruender));
    if (r.status === 429) schutzBremse = { nach: i, json: r.json };
  }
  check(schutzBremse !== null, '7 Schutz-Antrag: Tages-Bremse je Gründer greift weiter');
  check(schutzBremse?.json?.error === 'rate_limited', '7b sie meldet rate_limited');
  check(schutzBremse?.nach === 3, `7c und zwar beim 6. Antrag des Tages (hier nach ${schutzBremse?.nach})`);

  // URL-Antrag: 10 pro Tag, einer ist verbraucht. Jeder Slug nur einmal —
  // ein zweites Mal derselbe wäre 409 und würde die Bremse nie erreichen.
  let urlBremse = null;
  for (let i = 0; i < 12 && urlBremse === null; i++) {
    const r = await post('/space-url-request', urlAntrag(`smoke-haus-${i}`));
    if (r.status === 429) urlBremse = { nach: i, json: r.json };
  }
  check(urlBremse !== null, '7d URL-Antrag: Tages-Bremse je Gründer greift weiter');
  check(urlBremse?.nach === 9, `7e und zwar beim 11. Antrag des Tages (hier nach ${urlBremse?.nach})`);

  console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
  failed = bad > 0;
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.stack || err?.message || err));
} finally {
  try { forgejo.close(); } catch {}
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  if (!failed) console.log('ALLE CHECKS BESTANDEN ✓');
  process.exit(failed ? 1 : 0);
}
