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
//      Mount, hier steht nur der Nachschlag (`readSpaceAlId`).
//   7. Die Tages-Bremse je Gründer greift unverändert (5 Schutz-Anträge,
//      10 URL-Anträge) — sie hängt an der Geräte-ID, und die darf beim Umbau
//      nicht mit ihr aus dem Code verschwinden. Gemessen wird sie mit je
//      frischer Absender-IP, sonst schlägt die IP-Bremse zuerst zu und der
//      Punkt wäre blind.
//
// Seit 1422 kommen zwei Punkte dazu, die den GRÜNDER-NACHWEIS am URL-Antrag
// festnageln. Sie stehen hier und nicht in einem zweiten Smoke daneben, weil
// dieser hier beide Antrags-Wege ohnehin schon fährt und das gefälschte Forgejo
// mitbringt — ohne angelegtes Issue gibt es keine Antrags-Zeile, und ohne Zeile
// nichts freizuschalten:
//
//   8. Der Antrag verlangt den Nachweis: ohne Unterschrift 401 und KEINE Zeile
//      (also auch keine Kürzel-Sperre auf Vorrat), fremde Unterschrift auf echte
//      Kennungen 401, alte Unterschrift 401, gültig unterschriebener
//      Nicht-Gründer 403, der Gründer kommt durch und seine Zeile trägt
//      `founder_verified_at`. Dazu die REIHENFOLGE: der Nachweis steht vor den
//      Kürzel-Prüfungen (belegtes und reserviertes Kürzel geben 401 statt 409),
//      während die offene Auskunft `GET /space-url-slug-available` unverändert
//      antwortet.
//   9. Die Freischaltung hält ihn ein zweites Mal: Alt-Antrag ohne Marke →
//      409 `founder_unverified` (und er bleibt liegen), Gründer inzwischen
//      gewechselt → 409 `founder_mismatch`, der nachgewiesene Antrag des
//      heutigen Gründers → 200 mit Adresse.
//
// Mit 1434 kommt ein zehnter Punkt dazu — die UMBENENNUNG einer laufenden
// Adresse. Sie steht hier, weil dieser Smoke die Freischaltung schon fährt und
// eine echte, aktive Adresse hinterlässt; ohne die gäbe es nichts umzubenennen:
//
//  10. Ohne anderen `finalSlug` bleibt der Aufruf idempotent (Wiederhol-
//      Sicherheit). Mit anderem zieht die Adresse wirklich um — und NUR die
//      Adresse: Ausstellungsdatum, Laufzeit und Impressum-Schnappschuss bleiben
//      stehen, der Antrag zieht mit (die App zeigt das neue Kürzel). Dazu die
//      Trennlinie der beiden Sperrlisten: ein reservierter NAME (`aregoland`,
//      `welt`) geht am Weg von Hand durch — das ist Aras' Freibrief 1099b —,
//      ein echter Pfad der Hauptseite (`konto-loeschen`, `public-root`) nie,
//      weder beim Umbenennen noch beim Freischalten. Die Selbstbedienung bleibt
//      dabei zu: `aregoland` ist weder abfragbar noch beantragbar, auch voll
//      unterschrieben nicht. Belegte Kürzel geben 409, und nach einem
//      Gründer-Wechsel ist nicht mehr umbenennbar.
//
// GEMESSEN (nicht geschätzt), Stand 1422: gegen den heilen Stand 10 von 10
// Läufen grün, jedes Mal alle 45 Checks. Gegen den kaputten Stand je 5 von 5
// rot, in beiden Richtungen einzeln mutiert — Nachweis am Antrag entfernt: 10
// gefallene Checks (der Angriff aus Punkt 8d geht dann mit 200 durch); Nachweis
// beim Freischalten entfernt: 5 gefallene Checks. Kein Flackern beobachtet.
//
// GEMESSEN, Stand 1434: 5 von 5 Läufen grün, jedes Mal alle 66 Checks. Sieben
// einzeln eingebaute Rückfälle, je 3 von 3 Läufen rot, kein Flackern —
// Umbenennung ganz weg (der alte Kurzschluss, 9 gefallene Checks) · Freibrief
// weg, also die ganze Reserviert-Liste auch am Weg von Hand (7) ·
// Beschattungs-Riegel ganz weg (4) · Umbenennen stellt Laufzeit und Datum neu
// aus (2) · der Antrag zieht nicht mit (1) · Belegt-Prüfung weg (1) ·
// Gründer-Nachweis beim Umbenennen weg (2).
//
// Lauf: `node signaling-server/antrag-kennung.smoke.mjs`
// Im Deploy-Gate: ja — Phase 1b sammelt `signaling-server/*.smoke.mjs` per GLOB,
// dieser Punkt läuft also ohne eigenen Eintrag mit.

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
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
const ADMIN_TOKEN = 'smoke-admin-1422';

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
// 1422: Punkt 8/9 fahren die Freischaltung mit — sie hängt am Admin-Token.
process.env.AREGOLAND_ADMIN_TOKEN = ADMIN_TOKEN;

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
async function post(pfad, body, kopf = {}) {
  ipZaehler++;
  const r = await fetch(`${BASE}${pfad}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `203.0.113.${ipZaehler % 250}`,
      ...kopf,
    },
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
// 1422: Der Gründer-Nachweis am URL-Antrag (Punkt 8/9) bekommt eigene
// Identitäten und eigene Häuser. Grund: die Tages-Bremse oben hängt am Gründer,
// und ein erfolgreicher Antrag verbraucht einen Slot — mit `gruender` gemessen
// würde Punkt 7 mit-verschoben, sobald hier einer durchgeht.
//   `nachweis` — Gründer der Nachweis-Häuser.
//   `fremd`    — hat einen gültigen Schlüssel, aber keines dieser Häuser. Er
//                ist der Angreifer aus dem Befund.
//   `erbe`     — übernimmt eines der Häuser zwischen Antrag und Freischaltung.
const nachweis = await makeIdentity();
const fremd = await makeIdentity();
const erbe = await makeIdentity();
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
// 1422: die Häuser des Nachweis-Blocks.
const HAUS_NACHWEIS = 'space-smoke-1422';
const HAUS_ERBE = 'space-smoke-1422-erbe';

// 1206/1422: Die kanonischen Signier-Strings der beiden Anträge — Spiegel von
// `submitSpaceProtectionRequest` / `submitSpaceUrlRequest` (`spaces-api.ts`)
// und der Endpunkte. Beide Wege tragen seit 1422 denselben Nachweis; nur der
// Präfix unterscheidet sie, damit eine Unterschrift nicht auf den jeweils
// anderen Antrag passt.
async function antragSigniert(praefix, body, identity, { alter = 0 } = {}) {
  const timestamp = Date.now() - alter;
  const canonical = `${praefix}|${body.space_id}|${body.gruender_id}|${timestamp}`;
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
const schutzSigniert = (body, identity) => antragSigniert('space-protection-request', body, identity);
const urlSigniert = (body, identity, opt) => antragSigniert('space-url-request', body, identity, opt);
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
  // 1422 (Punkt 8/9): zwei Häuser des Nachweis-Gründers.
  seedeAnker(HAUS_NACHWEIS, nachweis.id);
  seedeAnker(HAUS_ERBE, nachweis.id);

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
  const url = await post('/space-url-request', await urlSigniert(urlAntrag('smoke-haus'), gruender));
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
    const r = await post('/space-url-request', await urlSigniert(urlAntrag(`smoke-haus-${i}`), gruender));
    if (r.status === 429) urlBremse = { nach: i, json: r.json };
  }
  check(urlBremse !== null, '7d URL-Antrag: Tages-Bremse je Gründer greift weiter');
  check(urlBremse?.nach === 9, `7e und zwar beim 11. Antrag des Tages (hier nach ${urlBremse?.nach})`);

  // ── 8. Gründer-Nachweis am URL-Antrag (1422) ──────────────────────────────
  //
  // Der Fall: `gruender_id` war eine blanke Behauptung — kein Nachweis, kein
  // Sitzungs-Token, nicht einmal die Frage, ob es das Haus gibt. `GET /spaces`
  // gibt ohne jedes Konto `space_id` UND `gruender_id` jedes Hauses heraus; ein
  // Fremder konnte damit einen Antrag stellen, in dem alle Kennungen echt sind
  // und nur das Impressum ihm gehört (**S17**).
  //
  // Zwei Zähne hatte das, und beide fallen mit dem Nachweis:
  //   * Veröffentlichung im Namen eines anderen — nach der Freischaltung stünde
  //     das Haus eines Fremden unter einer Adresse, die er nie beantragt hat.
  //   * Namens-Blockade auf Vorrat — ein Wunsch-Kürzel ist ab dem Antrag für
  //     alle gesperrt (`slug_wish`, `status IN ('pending','approved')`), und die
  //     Tages-Bremse hing an der frei wählbaren Kennung: wer sie rotierte,
  //     blockierte Kürzel, ohne je Gründer zu sein. Punkt 8c misst genau das —
  //     ohne Nachweis entsteht KEINE Zeile, also auch keine Sperre.
  const nachweisAntrag = (slug, extra = {}) => ({
    space_id: HAUS_NACHWEIS,
    gruender_id: nachweis.id,
    slug_wish: slug,
    impressum_name: 'Nachweis-Träger e.V.',
    impressum_address: 'Musterweg 1\n12345 Musterstadt\nDeutschland',
    impressum_contact: 'kontakt@nachweis-traeger.de',
    ...extra,
  });

  const ohneSig = await post('/space-url-request', nachweisAntrag('smoke-ohne-sig'));
  check(ohneSig.status === 401, `8 URL-Antrag ohne Unterschrift abgewiesen (${ohneSig.status})`);
  check(ohneSig.json?.error === 'signature_required', '8b mit signature_required');
  const keineZeile = db.exec(
    `SELECT id FROM space_url_requests WHERE slug_wish = 'smoke-ohne-sig'`);
  check(!keineZeile.length || !keineZeile[0].values.length,
    '8c und es entsteht keine Zeile — also auch keine Kürzel-Sperre auf Vorrat');

  // Der Angriff aus dem Befund: echte Haus-ID, echte Gründer-Kennung, fremd
  // unterschrieben. Die Unterschrift trägt die fremde Kennung nicht.
  const uebernahme = await post('/space-url-request',
    await urlSigniert(nachweisAntrag('smoke-uebernahme'), fremd));
  check(uebernahme.status === 401, `8d fremde Unterschrift auf echte Kennungen abgewiesen (${uebernahme.status})`);
  check(uebernahme.json?.error === 'invalid_signature', '8e mit invalid_signature');

  const altSig = await post('/space-url-request',
    await urlSigniert(nachweisAntrag('smoke-alt-sig'), nachweis, { alter: 6 * 60 * 1000 }));
  check(altSig.status === 401 && altSig.json?.error === 'timestamp_skew',
    `8f Unterschrift älter als 5 Minuten abgewiesen (${altSig.status}/${altSig.json?.error})`);

  // Gültig unterschrieben, aber nicht Gründer DIESES Hauses.
  const nichtGruender = await post('/space-url-request',
    await urlSigniert(nachweisAntrag('smoke-nicht-gruender', { gruender_id: fremd.id }), fremd));
  check(nichtGruender.status === 403, `8g Nicht-Gründer abgewiesen (${nichtGruender.status})`);
  check(nichtGruender.json?.error === 'not_space_founder', '8h mit not_space_founder');

  // Der Nachweis steht VOR den Kürzel-Prüfungen: sonst bliebe aus der
  // 409-Antwort ablesbar, welche Kürzel belegt sind, ohne dass je ein Antrag
  // entsteht. `smoke-haus` ist oben (Punkt 1) vergeben, `aregoland` reserviert.
  const belegt = await post('/space-url-request', nachweisAntrag('smoke-haus'));
  check(belegt.status === 401 && belegt.json?.error === 'signature_required',
    `8i belegtes Kürzel ohne Nachweis: 401 statt 409 (${belegt.status}/${belegt.json?.error})`);
  const reserviert = await post('/space-url-request', nachweisAntrag('aregoland'));
  check(reserviert.status === 401 && reserviert.json?.error === 'signature_required',
    `8j reserviertes Kürzel ohne Nachweis: 401 statt 409 (${reserviert.status}/${reserviert.json?.error})`);
  // Die offene Auskunft bleibt offen — sie soll es sein (die Adresse ist
  // öffentlich, ob sie frei ist auch).
  const auskunft = await fetch(`${BASE}/space-url-slug-available?slug=smoke-haus`);
  const auskunftJson = await auskunft.json().catch(() => null);
  check(auskunft.status === 200 && auskunftJson?.available === false,
    '8k die offene Kürzel-Auskunft antwortet unverändert');

  // Und der Gründer kommt durch.
  const echt = await post('/space-url-request',
    await urlSigniert(nachweisAntrag('smoke-nachweis'), nachweis));
  check(echt.status === 200, `8l der Gründer kommt durch (${echt.status})`);
  const zeile = db.exec(
    `SELECT founder_verified_at FROM space_url_requests WHERE id = ?`, [echt.json?.request_id]);
  check(zeile.length && zeile[0].values.length && !!zeile[0].values[0][0],
    '8m und seine Zeile trägt die Nachweis-Marke');

  // ── 9. Der Nachweis wird beim Freischalten noch einmal gehalten (1422) ─────
  //
  // Sonst liefen genau die Anträge ungeprüft durch, die VOR dem Nachweis
  // gestellt wurden — ein Fremder bräuchte nur einen, der lange genug liegt.
  // Und ein Haus kann zwischen Antrag und Freischaltung den Gründer wechseln.
  const status = (id) => {
    const r = db.exec(`SELECT status FROM space_url_requests WHERE id = ?`, [id]);
    return r.length && r[0].values.length ? r[0].values[0][0] : null;
  };
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT INTO space_url_requests
       (space_id, gruender_id, slug_wish, impressum_name, impressum_address,
        impressum_contact, anmerkung, disclaimer_accepted_at, status,
        created_at, updated_at, founder_verified_at)
     VALUES (?, ?, 'smoke-alt-antrag', 'Fremd GmbH', 'Fremdweg 2', 'fremd@example.org',
             '', ?, 'pending', ?, ?, NULL)`,
    [HAUS_NACHWEIS, nachweis.id, jetzt, jetzt, jetzt],
  );
  const altId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
  const altAktiv = await post('/admin/space-url-activate', { requestId: altId },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(altAktiv.status === 409, `9 Alt-Antrag ohne Nachweis-Marke nicht freischaltbar (${altAktiv.status})`);
  check(altAktiv.json?.error === 'founder_unverified', '9b mit founder_unverified');
  check(status(altId) === 'pending', '9c und er bleibt liegen statt genehmigt zu werden');

  const erbAntrag = await post('/space-url-request',
    await urlSigniert(nachweisAntrag('smoke-erbe', { space_id: HAUS_ERBE }), nachweis));
  check(erbAntrag.status === 200, `9d Antrag am Erb-Haus gestellt (${erbAntrag.status})`);
  seedeAnker(HAUS_ERBE, erbe.id); // Erbfolge: das Haus hat einen neuen Gründer
  const erbAktiv = await post('/admin/space-url-activate', { requestId: erbAntrag.json?.request_id },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(erbAktiv.status === 409, `9e nach Gründer-Wechsel nicht freischaltbar (${erbAktiv.status})`);
  check(erbAktiv.json?.error === 'founder_mismatch', '9f mit founder_mismatch');

  const aktiv = await post('/admin/space-url-activate', { requestId: echt.json?.request_id },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(aktiv.status === 200, `9g der nachgewiesene Antrag wird freigeschaltet (${aktiv.status})`);
  const adresse = db.exec(
    `SELECT space_id FROM public_space_urls WHERE slug = 'smoke-nachweis'`);
  check(adresse.length && adresse[0].values.length && adresse[0].values[0][0] === HAUS_NACHWEIS,
    '9h und die Adresse zeigt auf sein Haus');

  // ── 10. Umbenennen einer laufenden Adresse (1434) ──────────────────────────
  //
  // Der Fall, an dem es aufgefallen ist: Aras wollte unser eigenes Haus von
  // `manoland` auf `aregoland` umziehen. Bis dahin las der Endpunkt `finalSlug`
  // auf dem `approved`-Zweig gar nicht — er antwortete 200 mit dem ALTEN Kürzel
  // und änderte nichts. Ein „Ja", das nicht wahr war (**P16**).
  //
  // Zugesichert werden hier drei Dinge, die zusammengehören:
  //   * ohne anderen Wunsch bleibt der Aufruf idempotent (Wiederhol-Sicherheit),
  //   * mit anderem Wunsch zieht die Adresse wirklich um — und NUR die Adresse:
  //     Laufzeit, Ausstellungsdatum und Impressum bleiben stehen,
  //   * der Weg von Hand darf einen reservierten NAMEN überstimmen, aber nie
  //     einen echten Pfad der Hauptseite (der gäbe eine tote Adresse).
  const antragId = echt.json?.request_id;
  const adressZeile = () => {
    const r = db.exec(
      `SELECT slug, granted_at, laeuft_bis, impressum_name FROM public_space_urls WHERE space_id = ?`,
      [HAUS_NACHWEIS]);
    return r.length && r[0].values.length ? r[0].values[0] : null;
  };
  const vorher = adressZeile();
  const aktivieren = (extra) => post('/admin/space-url-activate', { requestId: antragId, ...extra },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });

  const nochmal = await aktivieren({});
  check(nochmal.status === 200 && nochmal.json?.already_active === true,
    `10 ohne finalSlug bleibt der Aufruf idempotent (${nochmal.status})`);
  check(nochmal.json?.slug === 'smoke-nachweis', '10b und gibt das bestehende Kürzel zurück');

  const gleich = await aktivieren({ finalSlug: 'smoke-nachweis' });
  check(gleich.status === 200 && gleich.json?.already_active === true,
    '10c derselbe finalSlug ist keine Umbenennung');
  check(String(adressZeile()?.[0]) === 'smoke-nachweis', '10d und die Zeile ist unangetastet');

  // Ein echter Pfad der Hauptseite bleibt hart — auch für Aras (**S11**). Ein
  // Haus mit diesem Kürzel bekäme eine Adresse, die seine Seite nie ausliefert.
  const beschattet = await aktivieren({ finalSlug: 'konto-loeschen' });
  check(beschattet.status === 409 && beschattet.json?.reason === 'reserved',
    `10e ein beschatteter Pfad geht auch von Hand nicht (${beschattet.status}/${beschattet.json?.reason})`);
  check(String(adressZeile()?.[0]) === 'smoke-nachweis', '10f und nichts wurde geschrieben');

  // Ein fremdes Kürzel ist belegt, auch wenn es zu keinem Antrag gehört.
  db.run(
    `INSERT INTO public_space_urls
       (slug, space_id, request_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
     VALUES ('smoke-belegt', 'space-smoke-1434-fremd', NULL, ?, 'admin', 'Fremd', 'Weg 1', 'f@example.org')`,
    [new Date().toISOString()],
  );
  const schonVergeben = await aktivieren({ finalSlug: 'smoke-belegt' });
  check(schonVergeben.status === 409 && schonVergeben.json?.reason === 'taken',
    `10g ein belegtes Kürzel wird abgewiesen (${schonVergeben.status}/${schonVergeben.json?.reason})`);

  // Der Freibrief (1099b): ein reservierter NAME ist eine Entscheidung, und die
  // darf der Weg von Hand überstimmen. `aregoland` ist genau dieser Fall.
  const umbenannt = await aktivieren({ finalSlug: 'aregoland' });
  check(umbenannt.status === 200 && umbenannt.json?.renamed === true,
    `10h ein reservierter Name geht am Weg von Hand durch (${umbenannt.status})`);
  check(umbenannt.json?.previous_slug === 'smoke-nachweis' && umbenannt.json?.slug === 'aregoland',
    '10i und die Antwort nennt beide Kürzel');
  const nachher = adressZeile();
  check(String(nachher?.[0]) === 'aregoland', '10j die Adress-Zeile trägt das neue Kürzel');
  check(db.exec(`SELECT 1 FROM public_space_urls WHERE slug = 'smoke-nachweis'`)[0] === undefined,
    '10k und das alte ist frei');
  // Umziehen ist kein neues Ausstellen: sonst verlängerte ein Schreibfehler im
  // Namen nebenbei die Laufzeit der Seite ([[6.104]]).
  check(String(nachher?.[1]) === String(vorher?.[1]), '10l das Ausstellungsdatum bleibt stehen');
  check(String(nachher?.[2]) === String(vorher?.[2]), '10m die Laufzeit bleibt stehen');
  check(String(nachher?.[3]) === String(vorher?.[3]), '10n der Impressum-Schnappschuss bleibt stehen');

  // Der Gründer sieht die neue Adresse dort, wo er sie bestellt hat.
  //
  // 1273 Schritt D: „dort, wo er sie bestellt hat" heißt seitdem wörtlich NUR
  // er. Der Lese-Weg verlangt den Sitzungs-Nachweis aus dem signierten WS-Login
  // und antwortet sonst mit einem leeren Antrag — er verband vorher die interne
  // Haus-Kennung mit der öffentlichen Adresse für jeden, der eine der beiden
  // Hälften hatte.
  let nachweisToken = null;
  const nachweisSocket = await online(TEST_PORT, nachweis,
    { onAuthOk: (m) => { nachweisToken = m.session_token ?? null; } });
  const sicht = await fetch(`${BASE}/space-url-request?space_id=${encodeURIComponent(HAUS_NACHWEIS)}`,
    { headers: { 'x-session-token': nachweisToken ?? '' } })
    .then((r) => r.json()).catch(() => null);
  check(sicht?.request?.slug_wish === 'aregoland', '10o der Antrag zieht mit — die App zeigt das neue Kürzel');

  // Gegenprobe zum Riegel: derselbe Aufruf OHNE Nachweis darf nichts mehr
  // hergeben — sonst wäre 10o oben grün, ohne dass der Riegel etwas hält.
  const sichtOhne = await fetch(`${BASE}/space-url-request?space_id=${encodeURIComponent(HAUS_NACHWEIS)}`)
    .then((r) => r.json()).catch(() => null);
  check(sichtOhne?.request === null, '10o2 ohne Nachweis gibt der Weg keinen Antrag mehr heraus');
  try { nachweisSocket.close(); } catch {}

  // Und die Selbstbedienung bleibt trotzdem zu: einen fremden Antrag auf
  // `aregoland` fängt weiter die Wortliste, an BEIDEN Stellen.
  const auskunftAregoland = await fetch(`${BASE}/space-url-slug-available?slug=aregoland`)
    .then((r) => r.json()).catch(() => null);
  check(auskunftAregoland?.available === false,
    '10p von außen ist „aregoland" weiter nicht zu haben');
  // Voll unterschrieben, echter Gründer eines echten Hauses — und trotzdem zu.
  // Sonst bliebe unbewiesen, dass die Sperre die Selbstbedienung noch hält: der
  // Nachweis steht davor, und ohne ihn käme ohnehin nur ein 401 zurück (8j).
  const fremdAntrag = await post('/space-url-request', await urlSigniert(
    nachweisAntrag('aregoland', { space_id: HAUS_ERBE, gruender_id: erbe.id }), erbe));
  check(fremdAntrag.status === 409 && fremdAntrag.json?.reason === 'reserved',
    `10q und beantragen lässt es sich auch nicht (${fremdAntrag.status}/${fremdAntrag.json?.reason})`);

  // Dieselbe Linie beim FREISCHALTEN, nicht nur beim Umbenennen.
  const jetzt10 = new Date().toISOString();
  db.run(
    `INSERT INTO space_url_requests
       (space_id, gruender_id, slug_wish, impressum_name, impressum_address,
        impressum_contact, anmerkung, disclaimer_accepted_at, status,
        created_at, updated_at, founder_verified_at)
     VALUES ('space-smoke-1434-neu', ?, 'smoke-frisch', 'Neu GmbH', 'Neuweg 3', 'neu@example.org',
             '', ?, 'pending', ?, ?, ?)`,
    [erbe.id, jetzt10, jetzt10, jetzt10, jetzt10],
  );
  const frischId = db.exec(`SELECT last_insert_rowid()`)[0].values[0][0];
  seedeAnker('space-smoke-1434-neu', erbe.id);
  const frischBeschattet = await post('/admin/space-url-activate',
    { requestId: frischId, finalSlug: 'public-root' }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(frischBeschattet.status === 409 && frischBeschattet.json?.reason === 'reserved',
    `10r auch beim Freischalten bleibt ein echter Pfad hart (${frischBeschattet.status})`);
  const frischName = await post('/admin/space-url-activate',
    { requestId: frischId, finalSlug: 'welt' }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(frischName.status === 200 && frischName.json?.slug === 'welt',
    `10s und ein reservierter Name geht auch dort von Hand durch (${frischName.status})`);

  // Zuletzt, weil es den Anker verstellt: Umbenennen ist ein Schreibvorgang am
  // Haus und hält denselben Nachweis wie das Freischalten (Punkt 9). Ohne ihn
  // ließe sich ein alter, vor 1422 gestellter Antrag nachträglich auf ein
  // besseres Kürzel schieben, ohne je durch das Tor gegangen zu sein.
  seedeAnker(HAUS_NACHWEIS, erbe.id); // Erbfolge nach der Freischaltung
  const nachErbe = await aktivieren({ finalSlug: 'smoke-nach-erbe' });
  check(nachErbe.status === 409 && nachErbe.json?.error === 'founder_mismatch',
    `10t nach Gründer-Wechsel nicht umbenennbar (${nachErbe.status}/${nachErbe.json?.error})`);
  check(String(adressZeile()?.[0]) === 'aregoland', '10u und die Adresse bleibt, wie sie war');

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
