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
// GEMESSEN, Stand 1554: Der Punkt 15 kam mit 1545t herein und war im Gate von
// Anfang an rot (Fehler #104) — 144 ok, 3 gefallen (15k/15l/15m). Nicht der
// Nachzug war kaputt, sondern der Weg zum zweiten Server: er wurde als
// `'server.js'` relativ zum Arbeitsverzeichnis gestartet. Aus `signaling-server/`
// heraus grün, aus dem Repo-Wurzelordner — und genau von dort ruft das Gate —
// „Cannot find module", der Prozess starb vor dem ersten Byte. 15k maß das mit,
// deshalb sagte kein Lauf, ob der Nachzug selbst trägt.
// Nach der Reparatur: aus dem Wurzelordner 3 von 3 Läufen grün mit je 147
// Checks, aus `signaling-server/` ebenfalls grün — der Test hängt jetzt an
// keinem Arbeitsverzeichnis mehr. Gegenprobe, dass Punkt 15 auch wirklich etwas
// misst und nicht bloß einen Serverstart: `backfillAlHAdressen()` beim Start
// auskommentiert (Mutant im Baum nachgesehen) -> 15l und 15m rot, 15k bleibt
// grün. Die Gegenprobe sitzt damit auf der Ebene des Nachzugs, nicht auf der des
// Starts.
//
// Lauf: `node signaling-server/antrag-kennung.smoke.mjs`
// Im Deploy-Gate: ja — Phase 1b sammelt `signaling-server/*.smoke.mjs` per GLOB,
// dieser Punkt läuft also ohne eigenen Eintrag mit.

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { spawn } from 'child_process';
import { createSocket } from 'dgram';
import { smokePort } from './test-port.mjs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokeDbPath } from './test-db.mjs';

// Der zweite Server (15k) wird als eigener Prozess gestartet, und sein Pfad hängt
// am TESTFILE, nicht am Arbeitsverzeichnis des Aufrufers. Das Gate ruft
// `node signaling-server/antrag-kennung.smoke.mjs` aus dem Repo-Wurzelordner auf —
// dort gibt es kein `server.js`, der Prozess starb sofort, und 15k/15l/15m fielen.
// Aus `signaling-server/` heraus lief derselbe Test grün, die Lücke war also nur
// im Gate zu sehen. Alle übrigen Server-Smokes lösen den Pfad genauso auf.
const __dirname = dirname(fileURLToPath(import.meta.url));

const TEST_DB = smokeDbPath('antrag-kennung-smoke.db');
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

// ── 1545j: ein winziger DNS-Antworter, damit sich der ERFOLGS-Pfad des
// Domain-Nachweises messen lässt ────────────────────────────────────────────
//
// Ohne ihn ließe sich nur zeigen, dass ein fehlender Beleg abgewiesen wird —
// und ausgerechnet der Erfolgs-Pfad ist der, hinter dem ein Zertifikat für eine
// FREMDE Adresse steht. Der Server fragt hier statt beim System, weil
// `AREGOLAND_DNS_SERVER` gesetzt ist; WAS als Beleg gilt, entscheidet weiter er.
const dnsAntworten = new Map(); // voller Name -> TXT-Zeichenkette
const dnsSock = createSocket('udp4');
function nameLesen(buf, start) {
  const teile = []; let i = start;
  while (i < buf.length && buf[i] !== 0) {
    const len = buf[i];
    if (len & 0xc0) break;
    teile.push(buf.subarray(i + 1, i + 1 + len).toString('ascii'));
    i += 1 + len;
  }
  return { name: teile.join('.'), ende: i + 1 };
}
dnsSock.on('message', (msg, rinfo) => {
  if (msg.length < 12) return;
  const id = msg.readUInt16BE(0);
  const { name, ende } = nameLesen(msg, 12);
  const frage = msg.subarray(12, ende + 4);
  const wert = dnsAntworten.get(name);
  const kopf = Buffer.alloc(12);
  kopf.writeUInt16BE(id, 0);
  kopf.writeUInt16BE(wert ? 0x8180 : 0x8183, 2); // 0x…83 = NXDOMAIN
  kopf.writeUInt16BE(1, 4);
  kopf.writeUInt16BE(wert ? 1 : 0, 6);
  if (!wert) { dnsSock.send(Buffer.concat([kopf, frage]), rinfo.port, rinfo.address); return; }
  const txt = Buffer.from(wert, 'ascii');
  const rdata = Buffer.concat([Buffer.from([txt.length]), txt]);
  const antwort = Buffer.alloc(12 + rdata.length);
  antwort.writeUInt16BE(0xc00c, 0);          // Zeiger auf den Namen der Frage
  antwort.writeUInt16BE(16, 2);              // TYPE = TXT
  antwort.writeUInt16BE(1, 4);               // CLASS = IN
  antwort.writeUInt32BE(30, 6);              // TTL
  antwort.writeUInt16BE(rdata.length, 10);
  rdata.copy(antwort, 12);
  dnsSock.send(Buffer.concat([kopf, frage, antwort]), rinfo.port, rinfo.address);
});
await new Promise((r) => dnsSock.bind(0, '127.0.0.1', r));
process.env.AREGOLAND_DNS_SERVER = `127.0.0.1:${dnsSock.address().port}`;

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';
// 1422: Punkt 8/9 fahren die Freischaltung mit — sie hängt am Admin-Token.
process.env.AREGOLAND_ADMIN_TOKEN = ADMIN_TOKEN;

const serverMod = await import('./server.js');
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

  // ── 11. Mehrere Adressen je Haus, und die automatische (Deckblatt 1545) ────
  //
  // Aras: „es soll dann so sein aregoland.eu/AL-H-ID also das jedem haus
  // zuweisen automatisch, wenn er einen Online auftritt haben will. Nebenbei
  // dann die Möglichkeit mehrere eigene Adressen."
  //
  // Der Punkt steht hier und nicht in einem eigenen Smoke daneben, weil dieser
  // die Freischaltung ohnehin fährt: erst dadurch gibt es ein Haus mit einer
  // ECHTEN beantragten Adresse, und nur daran lässt sich messen, dass die
  // automatische danebentritt statt sie zu verdrängen.
  //
  // Eigenes Haus mit eigenem Gründer — die Tages-Bremsen der Punkte davor
  // hängen an der Gründer-Kennung und wanderten sonst mit.
  const autoG = await makeIdentity();
  const HAUS_AUTO = 'space-smoke-1545-auto';
  const HAUS_AUTO_ALHID = 'AL-H-1545AUTO';
  const jetzt11 = new Date().toISOString();
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 15450, ?)`,
    [HAUS_AUTO, HAUS_AUTO_ALHID, jetzt11],
  );
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich)
     VALUES (?, 'Auto-Haus', ?, ?, ?, 1)`,
    [HAUS_AUTO, autoG.id, jetzt11, jetzt11],
  );
  seedeAnker(HAUS_AUTO, autoG.id);

  const AUTO_SLUG = HAUS_AUTO_ALHID.toLowerCase();

  async function aktiviereAuftritt(spaceId, identity, { alter = 0 } = {}) {
    // Die Namen hier sind funktions-lokal — der Schlüssel im Rumpf muss aber
    // `timestamp` heissen, sonst liest der Server ihn nicht und jede Aktivierung
    // scheiterte an der Unterschrift statt an dem, was gemessen werden soll.
    const zeit = Date.now() - alter;
    const kanon = `site-activate|${spaceId}|${identity.id}|${zeit}`;
    const unterschrift = await webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(kanon),
    );
    return post(`/spaces/${spaceId}/site-activate`, {
      sender_id: identity.id,
      signature: Buffer.from(unterschrift).toString('base64'),
      timestamp: zeit,
      public_key_jwk: identity.jwk,
    });
  }
  const adressenVon = (spaceId) => {
    const zeilen = db.exec(`SELECT slug, art FROM public_space_urls WHERE space_id = ? ORDER BY slug`, [spaceId]);
    return zeilen.length && zeilen[0].values.length
      ? zeilen[0].values.map(([slug, art]) => `${slug}:${art}`) : [];
  };

  // 11a — die FORM ist gesperrt, nicht die einzelne Kennung. Gefragt wird nach
  // einer Kennung, die es gar nicht gibt: gesperrt sein muss trotzdem, sonst
  // stünde die Adresse jemandem, bevor der Zähler sie ausgibt.
  const autoAuskunft = await fetch(`${BASE}/space-url-slug-available?slug=al-h-9999z`)
    .then((r11) => r11.json()).catch(() => null);
  check(autoAuskunft?.available === false && autoAuskunft?.reason === 'reserved',
    `11a die AL-H-Form ist nicht zu haben, auch ungenutzt (${JSON.stringify(autoAuskunft)})`);
  // Gegenprobe auf derselben Ebene: ein Nachbar-Wort, das die Form NICHT trifft,
  // muss frei sein — sonst misst 11a nur, dass der Endpunkt überhaupt „nein" sagt.
  const nachbarAuskunft = await fetch(`${BASE}/space-url-slug-available?slug=alh-9999z`)
    .then((r11) => r11.json()).catch(() => null);
  check(nachbarAuskunft?.available === true,
    `11b und ein Nachbar-Wort ohne die Form bleibt frei (${JSON.stringify(nachbarAuskunft)})`);
  const autoAntrag = await post('/space-url-request', await urlSigniert(
    nachweisAntrag(AUTO_SLUG, { space_id: HAUS_AUTO, gruender_id: autoG.id }), autoG));
  check(autoAntrag.status === 409 && autoAntrag.json?.reason === 'reserved',
    `11c beantragen lässt sich die Form auch nicht (${autoAntrag.status}/${autoAntrag.json?.reason})`);

  // 11d — ohne Unterschrift passiert nichts, und zwar wirklich nichts.
  const autoOhneSig = await post(`/spaces/${HAUS_AUTO}/site-activate`, { sender_id: autoG.id });
  check(autoOhneSig.status === 401 && autoOhneSig.json?.error === 'signature_required',
    `11d einschalten ohne Unterschrift ist zu (${autoOhneSig.status})`);
  check(adressenVon(HAUS_AUTO).length === 0, '11e und es entsteht keine Zeile');

  // 11f — ein Fremder mit gültiger eigener Unterschrift bleibt draußen.
  const fremdSchalten = await aktiviereAuftritt(HAUS_AUTO, fremd);
  check(fremdSchalten.status === 403 && fremdSchalten.json?.error === 'not_space_founder',
    `11f ein Fremder schaltet nicht ein (${fremdSchalten.status}/${fremdSchalten.json?.error})`);

  // 11g — alte Unterschrift zählt nicht (Replay).
  const autoAltSig = await aktiviereAuftritt(HAUS_AUTO, autoG, { alter: 10 * 60 * 1000 });
  check(autoAltSig.status === 401 && autoAltSig.json?.error === 'timestamp_skew',
    `11g eine alte Unterschrift zählt nicht (${autoAltSig.status})`);

  // 11h — § 5 DDG: OHNE Impressum geht die Adresse nicht auf. Der Gründer ist
  // hier echt und unterschrieben; es scheitert allein am Verantwortlichen.
  const ohneImpressum = await aktiviereAuftritt(HAUS_AUTO, autoG);
  check(ohneImpressum.status === 409 && ohneImpressum.json?.error === 'impressum_required',
    `11h ohne Impressum keine Adresse (${ohneImpressum.status}/${ohneImpressum.json?.error})`);
  check(adressenVon(HAUS_AUTO).length === 0, '11i und auch hier entsteht keine Zeile');

  // Impressum eintragen — der Baustein ist die Quelle, wenn es keinen Antrag gibt.
  db.run(
    `INSERT OR REPLACE INTO public_space_site (space_id, block_id, enabled, payload_json, updated_at)
     VALUES (?, 'impressum', 1, ?, ?)`,
    [HAUS_AUTO, JSON.stringify({
      name: 'Auto Verein e.V.', address: 'Autoweg 1\n12345 Autostadt', contact: 'auto@example.org',
    }), jetzt11],
  );

  // 11j — jetzt geht sie auf, ohne Antrag und ohne Freigabe von Hand.
  const anMachen = await aktiviereAuftritt(HAUS_AUTO, autoG);
  check(anMachen.status === 200 && anMachen.json?.slug === AUTO_SLUG,
    `11j mit Impressum entsteht die Adresse (${anMachen.status}/${anMachen.json?.slug})`);
  check(adressenVon(HAUS_AUTO).join(',') === `${AUTO_SLUG}:al_h_id`,
    `11k und sie ist als automatische geführt (${adressenVon(HAUS_AUTO).join(',')})`);
  check(String(anMachen.json?.url || '').endsWith(`/${AUTO_SLUG}`),
    '11l die Adresse steht in der Antwort');

  // 11m — der zweite Druck macht nichts kaputt.
  const a11Nochmal = await aktiviereAuftritt(HAUS_AUTO, autoG);
  check(a11Nochmal.status === 200 && a11Nochmal.json?.already_active === true,
    `11m ein zweiter Druck ist folgenlos (${a11Nochmal.status})`);
  check(adressenVon(HAUS_AUTO).length === 1, '11n und es bleibt bei einer Zeile');

  // 11o — die Seite ist unter der automatischen Adresse wirklich da, und zwar
  // auch GROSS geschrieben: so steht die Kennung überall in der App.
  const autoSeite = await fetch(`${BASE}/public-space/${AUTO_SLUG}`)
    .then((r11) => r11.json()).catch(() => null);
  check(!!autoSeite?.space, `11o die Seite trägt unter der automatischen Adresse`);
  const autoGross = await fetch(`${BASE}/public-space/${HAUS_AUTO_ALHID}`)
    .then((r11) => r11.json()).catch(() => null);
  check(!!autoGross?.space, '11p und ebenso gross geschrieben');
  check(autoSeite?.impressum?.name === 'Auto Verein e.V.',
    `11q mit dem Impressum aus dem Baustein (${autoSeite?.impressum?.name})`);

  // 11r — MEHRERE Adressen an einem Haus. Das Haus bekommt zusätzlich ein
  // beantragtes Kürzel; beide müssen nebeneinander stehen und beide tragen.
  const kuerzelAntrag = await post('/space-url-request', await urlSigniert(
    nachweisAntrag('auto-verein', { space_id: HAUS_AUTO, gruender_id: autoG.id }), autoG));
  check(kuerzelAntrag.status === 200, `11r ein Kürzel lässt sich daneben beantragen (${kuerzelAntrag.status})`);
  const kuerzelId = kuerzelAntrag.json?.request_id;
  const kuerzelFrei = await post('/admin/space-url-activate',
    { requestId: kuerzelId }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(kuerzelFrei.status === 200 && kuerzelFrei.json?.slug === 'auto-verein',
    `11s und freischalten (${kuerzelFrei.status}/${kuerzelFrei.json?.slug})`);
  check(adressenVon(HAUS_AUTO).join(',') === `${AUTO_SLUG}:al_h_id,auto-verein:kuerzel`,
    `11t das Haus hat jetzt ZWEI Adressen (${adressenVon(HAUS_AUTO).join(',')})`);
  const beide = await Promise.all([AUTO_SLUG, 'auto-verein'].map((sl) =>
    fetch(`${BASE}/public-space/${sl}`).then((r11) => r11.json()).catch(() => null)));
  check(beide.every((b) => b?.space?.id === HAUS_AUTO),
    '11u und beide zeigen dasselbe Haus, keine leitet auf die andere um');

  // 11v — Umbenennen trifft NUR die beantragte Adresse. Vor 1545 lief das über
  // `WHERE space_id` und hätte hier beide Zeilen erwischt (und wäre am
  // Schlüssel gescheitert oder hätte die automatische a11Umbenannt).
  const a11Umbenannt = await post('/admin/space-url-activate',
    { requestId: kuerzelId, finalSlug: 'auto-verein-nord' }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(a11Umbenannt.status === 200 && a11Umbenannt.json?.renamed === true,
    `11w die beantragte Adresse lässt sich umbenennen (${a11Umbenannt.status})`);
  check(adressenVon(HAUS_AUTO).join(',') === `${AUTO_SLUG}:al_h_id,auto-verein-nord:kuerzel`,
    `11x die automatische bleibt unangetastet (${adressenVon(HAUS_AUTO).join(',')})`);

  // 11y — ein Haus, das NICHT im Verzeichnis steht, bekommt keine Adresse.
  // Wer einen Auftritt haben darf, ändert sich durch 1545 nicht.
  const stillG = await makeIdentity();
  const HAUS_STILL = 'space-smoke-1545-still';
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, 'AL-H-1545STILL', 'space', 15451, ?)`,
    [HAUS_STILL, jetzt11],
  );
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich)
     VALUES (?, 'Stilles Haus', ?, ?, ?, 0)`,
    [HAUS_STILL, stillG.id, jetzt11, jetzt11],
  );
  seedeAnker(HAUS_STILL, stillG.id);
  const stillSchalten = await aktiviereAuftritt(HAUS_STILL, stillG);
  check(stillSchalten.status === 409 && stillSchalten.json?.error === 'not_public',
    `11y ein Haus ausserhalb des Verzeichnisses bekommt keine Adresse (${stillSchalten.status}/${stillSchalten.json?.error})`);
  check(adressenVon(HAUS_STILL).length === 0, '11z und auch dort entsteht keine Zeile');

  // ── 12. Die blanke Adresse im Datenweg (1545) ──────────────────────────────
  //
  // `aregoland.de` ist eine Adresse unseres Hauses wie jede andere — nur ohne
  // Kürzel dahinter. Sie steht hier, damit „ein Haus, mehrere Adressen" eine
  // REGEL ist und kein Sonderfall: sonst müssten die Haus-Einstellungen die drei
  // Domains fest eingebaut kennen. Geroutet wird sie weiter allein von nginx.
  const domainOhneToken = await post('/admin/space-domain',
    { spaceId: HAUS_AUTO, domain: 'auto-verein.de' });
  check(domainOhneToken.status === 401 || domainOhneToken.status === 403,
    `12a ohne Admin-Token geht das nicht (${domainOhneToken.status})`);

  const domainKaputt = await post('/admin/space-domain',
    { spaceId: HAUS_AUTO, domain: 'auto-verein' }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(domainKaputt.status === 400 && domainKaputt.json?.error === 'invalid_domain',
    `12b ohne Punkt ist es keine Domain, sondern ein Kürzel (${domainKaputt.status})`);

  const domainAn = await post('/admin/space-domain',
    { spaceId: HAUS_AUTO, domain: 'auto-verein.de' }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(domainAn.status === 200, `12c eine blanke Adresse lässt sich zuordnen (${domainAn.status})`);
  check(adressenVon(HAUS_AUTO).includes('auto-verein.de:domain'),
    `12d und sie ist als blanke Adresse geführt (${adressenVon(HAUS_AUTO).join(',')})`);
  // Die Auskunft, auf der die Haus-Einstellungen stehen: DREI Adressen, und die
  // blanke steht vorn — sie ist die, die ein Mensch nennt.
  check(Array.isArray(domainAn.json?.addresses) && domainAn.json.addresses.length === 3
    && domainAn.json.addresses[0]?.art === 'domain',
    `12e das Haus hat drei Adressen, die blanke zuerst (${JSON.stringify(domainAn.json?.addresses?.map((a) => a.slug))})`);

  // 12f — eine Adresse mit Punkt erreicht den Kürzel-Weg gar nicht erst: das
  // Routen-Muster von `/public-space/` kennt keine Punkte.
  const domainAlsKuerzel = await fetch(`${BASE}/public-space/auto-verein.de`)
    .then((r12) => ({ status: r12.status })).catch(() => ({ status: 0 }));
  check(domainAlsKuerzel.status === 404,
    `12f mit Punkt kommt sie am Kürzel-Weg nicht an (${domainAlsKuerzel.status})`);
  // Gegenprobe auf derselben Ebene: das echte Kürzel desselben Hauses trägt dort
  // sehr wohl — sonst misst 12f nur, dass der Endpunkt überhaupt 404 sagen kann.
  const kuerzelWegDa = await fetch(`${BASE}/public-space/auto-verein-nord`)
    .then((r12) => r12.json()).catch(() => null);
  check(kuerzelWegDa?.space?.id === HAUS_AUTO,
    '12g während das Kürzel desselben Hauses dort trägt');

  // 12h — und JETZT der eigentliche Riegel (`art <> 'domain'` im Nachschlag).
  //
  // Gemessen an einer Zeile, die das Routen-Muster TRIFFT — sonst prüft der Fall
  // nur das Muster und nicht den Riegel. Genau so lief es beim ersten Anlauf:
  // die Mutation „Riegel raus" blieb grün, weil `auto-verein.de` einen Punkt
  // trägt und die Abfrage nie erreichte. Eine Zeile ohne Punkt kann über den
  // Endpunkt nicht entstehen (12b) — hier wird sie darum direkt gesetzt, und sie
  // ist der Fall, den der Riegel abfangen soll: eine blanke Adresse, die
  // aussieht wie ein Kürzel.
  const jetzt12 = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO public_space_urls
       (slug, space_id, request_id, granted_at, granted_by, art,
        impressum_name, impressum_address, impressum_contact, laeuft_bis)
     VALUES ('blankeadresse', ?, NULL, ?, 'admin', 'domain', 'X', 'Y', 'Z', ?)`,
    [HAUS_AUTO, jetzt12, new Date(Date.now() + 86400000).toISOString()],
  );
  const blankeAlsKuerzel = await fetch(`${BASE}/public-space/blankeadresse`)
    .then((r12) => ({ status: r12.status })).catch(() => ({ status: 0 }));
  check(blankeAlsKuerzel.status === 404,
    `12h eine blanke Adresse wird nie als Kürzel-Seite ausgeliefert (${blankeAlsKuerzel.status})`);
  // Gegenprobe: dieselbe Zeile mit `art = 'kuerzel'` trägt sehr wohl. Damit ist
  // belegt, dass 12h am RIEGEL hängt und nicht daran, dass die Zeile fehlt.
  db.run(`UPDATE public_space_urls SET art = 'kuerzel' WHERE slug = 'blankeadresse'`);
  const dieselbeAlsKuerzel = await fetch(`${BASE}/public-space/blankeadresse`)
    .then((r12) => r12.json()).catch(() => null);
  check(dieselbeAlsKuerzel?.space?.id === HAUS_AUTO,
    '12i dieselbe Zeile als Kürzel geführt trägt dagegen — der Riegel ist die Ursache');
  db.run(`DELETE FROM public_space_urls WHERE slug = 'blankeadresse'`);

  const domainWeg = await post('/admin/space-domain',
    { spaceId: HAUS_AUTO, domain: 'auto-verein.de', entfernen: true },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(domainWeg.status === 200 && !adressenVon(HAUS_AUTO).includes('auto-verein.de:domain'),
    `12j und wieder abnehmen geht auch (${domainWeg.status})`);
  check(adressenVon(HAUS_AUTO).length === 2,
    `12k die beiden anderen Adressen bleiben (${adressenVon(HAUS_AUTO).join(',')})`);

  // ── 13. Ein Auftritt, mehrere Adressen — sie ruhen zusammen (1545) ─────────
  //
  // Aras, 1545h: „das mit AL-ID ist muss und zwar immer." Die automatische
  // Adresse ist nicht abwählbar — es gibt keinen Weg, sie EINZELN abzunehmen.
  // Was es gibt, ist das Abgeben des ganzen Auftritts, und das nimmt alle
  // Adressen mit: ein Haus ohne Webauftritt hat nichts zu zeigen (**P16**).
  //
  // Gemessen wird es, weil der Gegenfall lautlos wäre: ruhte nur eine der beiden
  // Zeilen, bliebe die andere im Netz stehen, während der Gründer glaubt, seine
  // Seite sei offline. Genau das passierte, wenn die Laufzeit nicht geerbt wird.
  async function auftrittSchalten(spaceId, identity, abgeben) {
    const zeit = Date.now();
    const kanon = `site-renew|${spaceId}|${identity.id}|${zeit}|${abgeben ? 1 : 0}`;
    const unterschrift = await webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(kanon),
    );
    return post(`/spaces/${spaceId}/site-renew`, {
      sender_id: identity.id,
      signature: Buffer.from(unterschrift).toString('base64'),
      timestamp: zeit,
      public_key_jwk: identity.jwk,
      ...(abgeben ? { abgeben: true } : {}),
    });
  }
  const ruhen = () => {
    const z = db.exec(
      `SELECT slug, ruht_seit FROM public_space_urls WHERE space_id = ? ORDER BY slug`, [HAUS_AUTO]);
    return z.length && z[0].values.length
      ? z[0].values.map(([slug, r]) => `${slug}:${r ? 'ruht' : 'wach'}`) : [];
  };

  check(ruhen().every((z) => z.endsWith(':wach')), `13a vorher sind beide wach (${ruhen().join(',')})`);
  const abgegeben = await auftrittSchalten(HAUS_AUTO, autoG, true);
  check(abgegeben.status === 200 && abgegeben.json?.abgegeben === true,
    `13b der Auftritt lässt sich abgeben (${abgegeben.status})`);
  check(ruhen().length === 2 && ruhen().every((z) => z.endsWith(':ruht')),
    `13c und BEIDE Adressen ruhen, keine bleibt im Netz stehen (${ruhen().join(',')})`);
  // Die Zeilen bleiben liegen — es gibt nichts zurückzuholen, wenn sie weg wären,
  // und die automatische ist ohnehin nicht einzeln abnehmbar.
  check(adressenVon(HAUS_AUTO).length === 2,
    `13d die Adressen bleiben reserviert (${adressenVon(HAUS_AUTO).join(',')})`);

  const zurueck = await auftrittSchalten(HAUS_AUTO, autoG, false);
  check(zurueck.status === 200 && zurueck.json?.aufgeweckt === true,
    `13e und wieder zurückholen (${zurueck.status})`);
  check(ruhen().every((z) => z.endsWith(':wach')),
    `13f danach sind wieder beide wach (${ruhen().join(',')})`);

  // ── 14. Eine eigene Adresse mitbringen (1545j) ─────────────────────────────
  //
  // Aras, 1545h: „er kann gerne eine von uns wünschen … und eigene mitbringen".
  //
  // Der Nachweis ist hier NICHT Beiwerk, sondern die ganze Sache: ohne ihn trägt
  // einer eine fremde Adresse ein, und sein Haus steht darauf, sobald sie eines
  // Tages auf uns zeigt — und wir holten ein Zertifikat dafür.
  async function domainRuf(was, spaceId, identity, domain, { alter = 0 } = {}) {
    const zeit = Date.now() - alter;
    const kanon = `space-domain|${was}|${spaceId}|${domain}|${identity.id}|${zeit}`;
    const unterschrift = await webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(kanon),
    );
    const pfad = { claim: 'domain-claim', verify: 'domain-verify', list: 'domains', drop: 'domain-drop' }[was];
    return post(`/spaces/${spaceId}/${pfad}`, {
      sender_id: identity.id,
      signature: Buffer.from(unterschrift).toString('base64'),
      timestamp: zeit,
      public_key_jwk: identity.jwk,
      domain,
    });
  }
  const domainZeile = (d) => {
    const r = db.exec(`SELECT space_id, token, verified_at FROM space_domains WHERE domain = ?`, [d]);
    return r.length && r[0].values.length ? r[0].values[0] : null;
  };

  // 14a — ohne Unterschrift nichts.
  const dOhne = await post(`/spaces/${HAUS_AUTO}/domain-claim`, { sender_id: autoG.id, domain: 'meinverein.de' });
  check(dOhne.status === 401, `14a eintragen ohne Unterschrift ist zu (${dOhne.status})`);
  check(domainZeile('meinverein.de') === null, '14b und es entsteht keine Zeile');

  // 14c — ein Fremder trägt nichts für ein fremdes Haus ein.
  const dFremd = await domainRuf('claim', HAUS_AUTO, fremd, 'meinverein.de');
  check(dFremd.status === 403 && dFremd.json?.error === 'not_space_founder',
    `14c ein Fremder trägt nichts ein (${dFremd.status})`);

  // 14d — unsere eigenen Namen gehören niemandem sonst, auch nicht auf Vorrat.
  for (const eigen of ['aregoland.de', 'www.aregoland.eu', 'app.aregoland.com']) {
    const r14 = await domainRuf('claim', HAUS_AUTO, autoG, eigen);
    check(r14.status === 409 && r14.json?.reason === 'reserved',
      `14d ${eigen} lässt sich nicht eintragen (${r14.status}/${r14.json?.reason})`);
  }
  // Gegenprobe auf derselben Ebene: eine Adresse, die unseren Namen nur ENTHÄLT,
  // ist eine fremde und muss durchgehen — sonst misst 14d nur ein Teilstück.
  const aehnlich = await domainRuf('claim', HAUS_AUTO, autoG, 'aregoland.example.org');
  check(aehnlich.status === 200,
    `14e eine bloss ähnliche fremde Adresse geht durch (${aehnlich.status})`);
  await domainRuf('drop', HAUS_AUTO, autoG, 'aregoland.example.org');

  // 14f — Unsinn wird abgewiesen, bevor er in eine Zertifikats-Anfrage wandert.
  for (const mist of ['meinverein', 'mein verein.de', 'http://meinverein.de', '*.meinverein.de', 'meinverein..de']) {
    const r14 = await domainRuf('claim', HAUS_AUTO, autoG, mist);
    check(r14.status === 400 && r14.json?.error === 'invalid_domain',
      `14f abgewiesen: ${JSON.stringify(mist)} (${r14.status})`);
  }

  // 14g — eintragen, und der Beleg steht bereit.
  const dAn = await domainRuf('claim', HAUS_AUTO, autoG, 'meinverein.de');
  check(dAn.status === 200, `14g eine eigene Adresse lässt sich eintragen (${dAn.status})`);
  const eintrag = (dAn.json?.domains || []).find((x) => x.domain === 'meinverein.de');
  check(eintrag?.record_name === '_aregoland-verify.meinverein.de'
    && typeof eintrag?.record_value === 'string' && eintrag.record_value.startsWith('aregoland-verify='),
    `14h und der Beleg-Eintrag steht dabei (${eintrag?.record_name})`);
  check(eintrag?.verified_at === null, '14i nachgewiesen ist sie damit noch NICHT');

  // 14j — der zweite Druck lässt den Beleg stehen. Ein frischer machte den
  // gerade beim Anbieter gesetzten Eintrag still wertlos.
  const tokenVorher = String(domainZeile('meinverein.de')[1]);
  await domainRuf('claim', HAUS_AUTO, autoG, 'meinverein.de');
  check(String(domainZeile('meinverein.de')[1]) === tokenVorher,
    '14j ein zweiter Druck wechselt den Beleg nicht');

  // 14k — OHNE Eintrag beim Anbieter bleibt sie unbewiesen. Fail-closed.
  const dOhneTxt = await domainRuf('verify', HAUS_AUTO, autoG, 'meinverein.de');
  check(dOhneTxt.status === 409 && dOhneTxt.json?.error === 'not_verified',
    `14k ohne Eintrag beim Anbieter kein Nachweis (${dOhneTxt.status})`);
  check(domainZeile('meinverein.de')[2] === null, '14l und die Zeile bleibt unbewiesen');

  // 14m — ein FALSCHER Wert reicht nicht. Das ist der eigentliche Angriff: wer
  // irgendeinen TXT-Eintrag setzen kann, darf damit keine fremde Adresse
  // übernehmen.
  dnsAntworten.set('_aregoland-verify.meinverein.de', 'aregoland-verify=falsch');
  const dFalsch = await domainRuf('verify', HAUS_AUTO, autoG, 'meinverein.de');
  check(dFalsch.status === 409 && dFalsch.json?.error === 'not_verified',
    `14m ein falscher Beleg reicht nicht (${dFalsch.status})`);
  check(domainZeile('meinverein.de')[2] === null, '14n und die Zeile bleibt unbewiesen');

  // 14o — mit dem RICHTIGEN Wert trägt der Nachweis.
  dnsAntworten.set('_aregoland-verify.meinverein.de', tokenVorher);
  const dEcht = await domainRuf('verify', HAUS_AUTO, autoG, 'meinverein.de');
  check(dEcht.status === 200 && dEcht.json?.verified === true,
    `14o mit dem richtigen Beleg trägt der Nachweis (${dEcht.status})`);
  check(domainZeile('meinverein.de')[2] !== null, '14p und die Zeile ist als nachgewiesen vermerkt');

  // 14q — nachgewiesen heisst NOCH NICHT ausgeliefert. Solange nichts unter der
  // Adresse steht, ist sie keine Adresse des Hauses (**P16**) — sonst läse der
  // Gründer in seinen Einstellungen eine Zusage, die niemand einlöst.
  check(!adressenVon(HAUS_AUTO).some((z) => z.startsWith('meinverein.de')),
    `14q nachgewiesen ist noch nicht ausgeliefert (${adressenVon(HAUS_AUTO).join(',')})`);

  // 14r — eine Adresse gehört genau einem Haus.
  const dZweimal = await domainRuf('claim', HAUS_NACHWEIS, erbe, 'meinverein.de');
  check(dZweimal.status === 409 && dZweimal.json?.reason === 'taken',
    `14r ein zweites Haus bekommt sie nicht (${dZweimal.status}/${dZweimal.json?.reason})`);

  // 14s — Aufräumen gehört dazu (**R6**).
  const dWeg = await domainRuf('drop', HAUS_AUTO, autoG, 'meinverein.de');
  check(dWeg.status === 200 && domainZeile('meinverein.de') === null,
    `14s abnehmen räumt die Zeile weg (${dWeg.status})`);

  // ── 15. Ein laufender Auftritt HAT seine AL-H-ID-Adresse (1545t) ───────────
  //
  // Aras: „das mit AL-ID ist muss und zwar immer" (1545h). Der Einschalt-Knopf
  // deckt das nur für ein Haus, das noch KEINEN Auftritt hat. Ein Haus, das über
  // den ANTRAG online geht, hat einen — und bekam dabei keine `al_h_id`-Zeile.
  // Es stünde danach mit Auftritt da, aber ohne die Adresse, die nicht abwählbar
  // sein soll, und zwar jedes künftige Haus aufs Neue (**A20**).

  // 15a — der Antrags-Weg legt sie mit. Eigenes Haus, eigener Gründer.
  const antragG = await makeIdentity();
  const HAUS_ANTRAG = 'space-smoke-1545-antrag';
  const HAUS_ANTRAG_ALHID = 'AL-H-1545ANTRAG';
  const jetzt15 = new Date().toISOString();
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 15452, ?)`,
    [HAUS_ANTRAG, HAUS_ANTRAG_ALHID, jetzt15],
  );
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich)
     VALUES (?, 'Antrags-Haus', ?, ?, ?, 1)`,
    [HAUS_ANTRAG, antragG.id, jetzt15, jetzt15],
  );
  seedeAnker(HAUS_ANTRAG, antragG.id);
  const ANTRAG_ALH = HAUS_ANTRAG_ALHID.toLowerCase();

  check(adressenVon(HAUS_ANTRAG).length === 0, '15a vorher hat es gar keine Adresse');
  const antragGestellt = await post('/space-url-request', await urlSigniert(
    nachweisAntrag('antrags-haus', { space_id: HAUS_ANTRAG, gruender_id: antragG.id }), antragG));
  check(antragGestellt.status === 200, `15b ein Kürzel lässt sich beantragen (${antragGestellt.status})`);
  const antragFrei = await post('/admin/space-url-activate',
    { requestId: antragGestellt.json?.request_id }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(antragFrei.status === 200 && antragFrei.json?.slug === 'antrags-haus',
    `15c und freischalten (${antragFrei.status}/${antragFrei.json?.slug})`);
  // Der Kern: NICHT nur das Kürzel, sondern auch die automatische Adresse.
  check(adressenVon(HAUS_ANTRAG).join(',') === `${ANTRAG_ALH}:al_h_id,antrags-haus:kuerzel`,
    `15d der Antrags-Weg legt die AL-H-ID-Adresse MIT (${adressenVon(HAUS_ANTRAG).join(',')})`);
  const antragSeite = await fetch(`${BASE}/public-space/${ANTRAG_ALH}`)
    .then((r15) => r15.json()).catch(() => null);
  check(antragSeite?.space?.id === HAUS_ANTRAG,
    '15e und sie trägt sofort — ohne dass jemand einen Knopf drückt');
  // Beide Adressen teilen EINE Laufzeit ([[6.111]]).
  const laufzeiten = db.exec(
    `SELECT DISTINCT laeuft_bis FROM public_space_urls WHERE space_id = ?`, [HAUS_ANTRAG]);
  check(laufzeiten.length && laufzeiten[0].values.length === 1,
    `15f beide Adressen teilen eine Laufzeit (${laufzeiten[0]?.values?.length} verschiedene)`);

  // 15g — OHNE Impressum entsteht sie auch hier nicht (§ 5 DDG, **G1**), und der
  // beantragte Auftritt bleibt trotzdem stehen: er ist das, was bestellt wurde.
  //
  // Der Antrag bringt sein Impressum selbst mit, also muss es für diesen Fall
  // ausdrücklich weg — sonst misst 15g nur, dass eines da war.
  const ohneG = await makeIdentity();
  const HAUS_OHNE_IMP = 'space-smoke-1545-ohneimp';
  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, 'AL-H-1545OHNEIMP', 'space', 15453, ?)`,
    [HAUS_OHNE_IMP, jetzt15],
  );
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich)
     VALUES (?, 'Impressumloses Haus', ?, ?, ?, 1)`,
    [HAUS_OHNE_IMP, ohneG.id, jetzt15, jetzt15],
  );
  seedeAnker(HAUS_OHNE_IMP, ohneG.id);
  const ohneAntrag = await post('/space-url-request', await urlSigniert(
    nachweisAntrag('impressumlos', { space_id: HAUS_OHNE_IMP, gruender_id: ohneG.id }), ohneG));
  const ohneFrei = await post('/admin/space-url-activate',
    { requestId: ohneAntrag.json?.request_id }, { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(ohneFrei.status === 200, `15g der beantragte Auftritt entsteht (${ohneFrei.status})`);
  // Jetzt das Impressum aus BEIDEN Quellen entfernen und noch einmal versuchen.
  db.run(`UPDATE public_space_urls SET impressum_name = '', impressum_address = '', impressum_contact = '' WHERE space_id = ?`, [HAUS_OHNE_IMP]);
  db.run(`DELETE FROM public_space_urls WHERE space_id = ? AND art = 'al_h_id'`, [HAUS_OHNE_IMP]);
  const ohneNochmal = await aktiviereAuftritt(HAUS_OHNE_IMP, ohneG);
  check(ohneNochmal.status === 409 && ohneNochmal.json?.error === 'impressum_required',
    `15h ohne jedes Impressum entsteht keine automatische Adresse (${ohneNochmal.status}/${ohneNochmal.json?.error})`);
  check(adressenVon(HAUS_OHNE_IMP).join(',') === 'impressumlos:kuerzel',
    `15i und der beantragte Auftritt bleibt stehen (${adressenVon(HAUS_OHNE_IMP).join(',')})`);

  // 15j — DER BESTANDS-NACHZUG, echt gemessen.
  //
  // Er läuft beim START. Um ihn zu sehen, wird die automatische Adresse eines
  // Hauses entfernt und ein ZWEITER Server gegen dieselbe Datenbank gestartet —
  // eine erneute `import`-Anweisung brächte nur das gecachte Modul und liefe gar
  // nicht noch einmal. Ohne diesen Fall wäre der Nachzug eine Behauptung: die
  // Wege oben legen die Zeile ohnehin an, und dass der Bestand nachgezogen wird,
  // sähe man an ihnen nie.
  db.run(`DELETE FROM public_space_urls WHERE space_id = ? AND art = 'al_h_id'`, [HAUS_ANTRAG]);
  check(!adressenVon(HAUS_ANTRAG).some((z) => z.endsWith(':al_h_id')),
    `15j die automatische Adresse ist entfernt (${adressenVon(HAUS_ANTRAG).join(',')})`);

  const ZWEIT_PORT = await smokePort();
  const zweit = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(ZWEIT_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let zweitLog = '';
  zweit.stdout.on('data', (d) => { zweitLog += String(d); });
  zweit.stderr.on('data', (d) => { zweitLog += String(d); });
  // Warten, bis er antwortet — nicht blind schlafen.
  let zweitDa = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r15 = await fetch(`http://127.0.0.1:${ZWEIT_PORT}/spaces`);
      if (r15.ok) { zweitDa = true; break; }
    } catch { /* noch nicht oben */ }
    await new Promise((r15) => setTimeout(r15, 200));
  }
  check(zweitDa, '15k ein zweiter Server gegen dieselbe Datenbank ist oben');
  // Er schreibt in dieselbe Datei; unsere Verbindung muss neu lesen.
  await new Promise((r15) => setTimeout(r15, 400));
  const nachzugDa = db.exec(
    `SELECT slug FROM public_space_urls WHERE space_id = ? AND art = 'al_h_id'`, [HAUS_ANTRAG]);
  check(nachzugDa.length && nachzugDa[0].values.length
    && String(nachzugDa[0].values[0][0]) === ANTRAG_ALH,
    `15l der Bestands-Nachzug hat sie beim Start wiederhergestellt (${JSON.stringify(nachzugDa[0]?.values)})`);
  check(zweitLog.includes('AL-H-Adresse-1545t'),
    '15m und sagt im Log, dass er es getan hat');
  try { zweit.kill('SIGKILL'); } catch { /* egal */ }

  // ── 16. Aus nachgewiesen wird ausgeliefert (1545m) ─────────────────────────
  //
  // Nachgewiesen ist ausdrücklich noch nicht ausgeliefert ([[6.111]]). Dazwischen
  // liegt Arbeit auf dem WIRT — ein eigenes Zertifikat, ein nginx-Block —, die im
  // Container nicht passieren kann. Der Abgleich dort fragt hier, was er bedienen
  // soll (`GET /admin/space-domains`), und meldet zurück, was wirklich steht
  // (`POST /admin/space-domain-live`). Erst DANN entsteht die Adress-Zeile.
  //
  // Warum die Regeln hier liegen und nicht im Skript: „darf ausgeliefert werden"
  // ist dieselbe Frage wie „hat einen Auftritt". Ein zweiter Ort dafür liefe
  // auseinander, und der Unterschied sähe für den Besucher aus wie „diese Seite
  // gibt es nicht".
  const sorgeFuerAlHWiederherstellen = (slug) => {
    const bestand = db.exec(
      `SELECT laeuft_bis, ruht_seit, impressum_name, impressum_address, impressum_contact
         FROM public_space_urls WHERE space_id = ? LIMIT 1`, [HAUS_ANTRAG]);
    if (!bestand.length || !bestand[0].values.length) return false;
    const [bis, ruht, iName, iAdr, iKontakt] = bestand[0].values[0];
    db.run(
      `INSERT INTO public_space_urls
         (slug, space_id, request_id, granted_at, granted_by, art,
          impressum_name, impressum_address, impressum_contact, laeuft_bis, ruht_seit, gewarnt_am)
       VALUES (?, ?, NULL, ?, 'auto', 'al_h_id', ?, ?, ?, ?, ?, NULL)`,
      [slug, HAUS_ANTRAG, new Date().toISOString(), iName, iAdr, iKontakt, bis, ruht]);
    return true;
  };
  const zieleHolen = async (kopf = { Authorization: `Bearer ${ADMIN_TOKEN}` }) =>
    fetch(`${BASE}/admin/space-domains`, { headers: kopf })
      .then(async (r16) => ({ status: r16.status, json: await r16.json().catch(() => null) }))
      .catch(() => ({ status: 0, json: null }));
  const zielFuer = (liste, d) => (liste?.ziele || []).find((z) => z.domain === d) || null;
  const liveRuf = (domain, live) => post('/admin/space-domain-live',
    { domain, live }, { Authorization: `Bearer ${ADMIN_TOKEN}` });

  // 16a — die Liste ist zu. Sie sagt, welche fremden Adressen wir bedienen;
  // wer sie lesen kann, kennt jedes Haus mit eigener Adresse.
  const zieleOhne = await zieleHolen({});
  check(zieleOhne.status === 401 || zieleOhne.status === 403,
    `16a die Ziel-Liste ist ohne Token zu (${zieleOhne.status})`);

  // 16b — eingetragen, aber NICHT nachgewiesen: kein Ziel. Ohne diesen Riegel
  // holten wir ein Zertifikat für eine Adresse, die uns nicht gehört.
  const dAus = await domainRuf('claim', HAUS_ANTRAG, antragG, 'ausliefern.de');
  check(dAus.status === 200, `16b eine eigene Adresse lässt sich eintragen (${dAus.status})`);
  let ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de') === null,
    '16c ohne Nachweis steht sie NICHT auf der Ziel-Liste');

  // 16d — mit Nachweis schon, und sie trägt den Slug, den der Block zeigen soll:
  // die AL-H-ID-Adresse. Ein Kürzel kann fehlen, die hat jedes Haus mit Auftritt.
  dnsAntworten.set('_aregoland-verify.ausliefern.de', domainZeile('ausliefern.de')[1]);
  const dAusOk = await domainRuf('verify', HAUS_ANTRAG, antragG, 'ausliefern.de');
  check(dAusOk.status === 200, `16d der Nachweis trägt (${dAusOk.status})`);
  ziele16 = await zieleHolen();
  const ziel = zielFuer(ziele16.json, 'ausliefern.de');
  check(ziel?.slug === ANTRAG_ALH && ziel?.space_id === HAUS_ANTRAG,
    `16e jetzt steht sie drauf, mit der AL-H-ID-Adresse als Ziel (${JSON.stringify(ziel)})`);
  check(ziel?.live === false, '16f und noch als „steht nicht" markiert');

  // 16g — dieselbe Antwort zeilenweise für den Abgleich auf dem Wirt. Die
  // Kopfzeile ist kein Schmuck: an ihr erkennt das Skript, dass die Antwort
  // wirklich von hier kommt. Ohne sie ginge eine fremde 200-Antwort als „keine
  // Ziele" durch — und der Abgleich räumt weg, was nicht auf der Liste steht.
  const textForm = await fetch(`${BASE}/admin/space-domains?format=text`,
    { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } }).then((r16) => r16.text()).catch(() => '');
  check(textForm.startsWith('# space-domains v1\n'), '16g die Text-Form trägt ihre Kopfzeile');
  check(textForm.split('\n').some((z) => z === `ausliefern.de\t${ANTRAG_ALH}\tfalse`),
    `16h und je Zeile domain/slug/live mit Tabulator (${JSON.stringify(textForm)})`);

  // 16i — der Riegel steht ein ZWEITES Mal am Melde-Endpunkt. Das ist keine
  // Doppelung aus Vorsicht: was ein Aufrufer über sich behauptet, gilt nicht
  // (**S17**) — wer hier direkt anklopft, hat die Liste oben nie gesehen.
  const dOhneNachweis = await domainRuf('claim', HAUS_ANTRAG, antragG, 'ohne-nachweis.de');
  check(dOhneNachweis.status === 200, `16i eine zweite Adresse eintragen (${dOhneNachweis.status})`);
  const liveOhne = await liveRuf('ohne-nachweis.de', true);
  check(liveOhne.status === 409 && liveOhne.json?.error === 'not_verified',
    `16j ohne Nachweis wird nichts ausgeliefert (${liveOhne.status}/${liveOhne.json?.error})`);
  check(!adressenVon(HAUS_ANTRAG).some((z) => z.startsWith('ohne-nachweis.de')),
    `16k und es entsteht keine Adress-Zeile (${adressenVon(HAUS_ANTRAG).join(',')})`);

  // 16l — gemeldet, dass es steht: JETZT wird sie eine Adresse des Hauses.
  const liveAn = await liveRuf('ausliefern.de', true);
  check(liveAn.status === 200 && liveAn.json?.live === true,
    `16l gemeldet „steht" macht sie zur Adresse (${liveAn.status})`);
  check(adressenVon(HAUS_ANTRAG).includes('ausliefern.de:domain'),
    `16m und zwar als blanke Adresse (${adressenVon(HAUS_ANTRAG).join(',')})`);
  const laufzeit16 = db.exec(
    `SELECT DISTINCT laeuft_bis FROM public_space_urls WHERE space_id = ?`, [HAUS_ANTRAG]);
  check(laufzeit16.length && laufzeit16[0].values.length === 1,
    `16n sie teilt die EINE Laufzeit des Auftritts (${laufzeit16[0]?.values?.length} verschiedene)`);

  // 16o — und die Ziel-Liste weiß es jetzt auch. Ohne diese Zeile könnte der
  // Abgleich nicht unterscheiden, was er gerade erst aufgebaut hat.
  ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de')?.live === true, '16o die Liste führt sie als stehend');

  // 16p — ruht der Auftritt, ruht er GANZ. Eine Adresse, die im Netz stehen
  // bleibt, während der Gründer seine Seite für offline hält, ist der Bruch, den
  // 13c misst — nur diesmal auf einer fremden Adresse, wo wir ihn nicht sehen.
  db.run(`UPDATE public_space_urls SET ruht_seit = ? WHERE space_id = ?`,
    [new Date().toISOString(), HAUS_ANTRAG]);
  ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de') === null,
    '16p ein ruhender Auftritt fällt von der Ziel-Liste — der Abgleich nimmt sie vom Netz');
  db.run(`UPDATE public_space_urls SET ruht_seit = NULL WHERE space_id = ?`, [HAUS_ANTRAG]);
  ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de') !== null,
    '16q Gegenprobe: wach ist sie wieder drauf (16p misst also das Ruhen)');

  // 16r — dasselbe für die Laufzeit. Der Takt setzt `ruht_seit` erst beim
  // nächsten Lauf; bis dahin wäre die Adresse sonst noch draußen.
  const bisAlt = db.exec(`SELECT laeuft_bis FROM public_space_urls WHERE space_id = ? LIMIT 1`,
    [HAUS_ANTRAG])[0].values[0][0];
  db.run(`UPDATE public_space_urls SET laeuft_bis = ? WHERE space_id = ?`,
    [new Date(Date.now() - 86400000).toISOString(), HAUS_ANTRAG]);
  ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de') === null,
    '16r eine abgelaufene Laufzeit fällt ebenfalls heraus, auch vor dem nächsten Takt');
  db.run(`UPDATE public_space_urls SET laeuft_bis = ? WHERE space_id = ?`, [bisAlt, HAUS_ANTRAG]);

  // 16s/16t — ein Haus OHNE AL-H-ID-Adresse fällt heraus. Ohne diesen Riegel
  // stünde in der Liste eine Zeile mit leerem Slug: der erzeugte Block zeigte
  // dann auf nichts, und der Besucher landete in der App statt auf dem Haus.
  // Ohne diesen Fall wäre der Riegel ungemessen — eine Zeile, die man beim
  // nächsten Aufräumen für überflüssig hält.
  const alHZeile = db.exec(
    `SELECT slug FROM public_space_urls WHERE space_id = ? AND art = 'al_h_id' LIMIT 1`, [HAUS_ANTRAG]);
  const alHSlugGesichert = String(alHZeile[0].values[0][0]);
  db.run(`DELETE FROM public_space_urls WHERE space_id = ? AND art = 'al_h_id'`, [HAUS_ANTRAG]);
  ziele16 = await zieleHolen();
  check(zielFuer(ziele16.json, 'ausliefern.de') === null,
    '16s ohne AL-H-ID-Adresse fällt die Adresse heraus — ein Block ohne Ziel zeigt nichts');
  const wieder = sorgeFuerAlHWiederherstellen(alHSlugGesichert);
  ziele16 = await zieleHolen();
  check(wieder && zielFuer(ziele16.json, 'ausliefern.de')?.slug === alHSlugGesichert,
    '16t Gegenprobe: mit ihr ist sie wieder da (16s misst also die AL-H-ID-Adresse)');

  // 16u — „steht nicht mehr" legt die Adresse SCHLAFEN, es löscht sie nicht.
  // Gelöscht wäre sie aus den Einstellungen des Gründers verschwunden, ohne
  // Grund und ohne Hinweis, wer ihn auflösen kann (**P14**). Ruhend steht sie
  // da wie ein ruhendes Kürzel — die Zeile heißt „gehört diesem Haus",
  // `ruht_seit` heißt „steht gerade".
  const ruhtVon = (d) => {
    const r16 = db.exec(`SELECT ruht_seit FROM public_space_urls WHERE slug = ?`, [d]);
    return r16.length && r16[0].values.length ? r16[0].values[0][0] : undefined;
  };
  const liveAus = await liveRuf('ausliefern.de', false);
  check(liveAus.status === 200 && adressenVon(HAUS_ANTRAG).includes('ausliefern.de:domain'),
    `16u abgemeldet bleibt sie eine Adresse des Hauses (${adressenVon(HAUS_ANTRAG).join(',')})`);
  check(!!ruhtVon('ausliefern.de'), '16v und sie ruht — sichtbar statt still verschwunden');
  // Dass dabei EINE Adresse ruht, während die anderen wach sind, ist hier
  // richtig: läuft das Zertifikat einer mitgebrachten Adresse ab, steht das
  // Kürzel weiter und sie nicht. Das zu verschweigen wäre das Ja, das nicht
  // wahr ist (**P16**).
  check(ruhtVon('antrags-haus') === null,
    '16w das Kürzel bleibt dabei wach — die Anzeige sagt die Wahrheit, nicht das Bequeme');

  // 16x — und wieder ausgeliefert weckt sie. Ohne `slug <> ?` beim Erben erbte
  // sie ihre EIGENE Ruhe zurück und bliebe still schlafen, obwohl unter ihr
  // wieder etwas steht.
  //
  // „Womöglich die älteste Zeile" ist dabei die ganze Bedingung — also wird sie
  // hier hergestellt, statt sie vorauszusetzen. Ohne diesen Griff ist die
  // Domain-Zeile in diesem Aufbau immer die JÜNGSTE, das Erben trifft dann
  // ohnehin eine andere Adresse, und der Riegel bliebe ungemessen: er sähe
  // geprüft aus und wäre es nicht.
  db.run(`UPDATE public_space_urls SET granted_at = '2000-01-01T00:00:00.000Z' WHERE slug = ?`,
    ['ausliefern.de']);
  const aeltesteVorher = db.exec(
    `SELECT slug FROM public_space_urls WHERE space_id = ? ORDER BY granted_at ASC LIMIT 1`,
    [HAUS_ANTRAG]);
  check(String(aeltesteVorher[0].values[0][0]) === 'ausliefern.de',
    '16x0 Vorbedingung hergestellt: die ruhende Adresse ist jetzt die älteste Zeile des Hauses');
  const liveWieder = await liveRuf('ausliefern.de', true);
  check(liveWieder.status === 200 && ruhtVon('ausliefern.de') === null,
    `16x wieder ausgeliefert weckt sie (ruht_seit ${JSON.stringify(ruhtVon('ausliefern.de'))})`);

  // 16y — weg kommt sie über ihre eigenen Wege. Der eine: der Gründer nimmt sie
  // ab. Dann geht BEIDES — der Nachweis und die Adress-Zeile.
  const dropAus = await domainRuf('drop', HAUS_ANTRAG, antragG, 'ausliefern.de');
  check(dropAus.status === 200 && domainZeile('ausliefern.de') === null
    && !adressenVon(HAUS_ANTRAG).includes('ausliefern.de:domain'),
    `16y abnehmen räumt Nachweis UND Adresse weg (${dropAus.status})`);
  check(adressenVon(HAUS_ANTRAG).includes(`${ANTRAG_ALH}:al_h_id`),
    '16z und die AL-H-ID-Adresse bleibt unberührt stehen');

  // 16aa — der andere Weg: das Haus wird abgebaut. Eine mitgebrachte Adresse
  // darf ihr Haus nicht überleben (**R6**) — sie trüge sonst samt Beleg und
  // Haus-Bindung für immer weiter, und der Name bliebe für jeden anderen als
  // `taken` gesperrt. Beim Bauen der Nachweis-Hälfte übersehen (1545j),
  // gefunden beim Bauen der Ausliefer-Hälfte.
  check(domainZeile('ohne-nachweis.de') !== null,
    '16aa vorher steht die zweite eingetragene Adresse noch da');
  serverMod.purgeSpaceBoundRows(HAUS_ANTRAG);
  check(domainZeile('ohne-nachweis.de') === null,
    '16ab der Haus-Abbau räumt die mitgebrachten Adressen mit weg');
  check(adressenVon(HAUS_ANTRAG).length === 0,
    `16ac und das Haus hat danach gar keine Adresse mehr (${adressenVon(HAUS_ANTRAG).join(',')})`);

  console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
  failed = bad > 0;
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.stack || err?.message || err));
} finally {
  try { forgejo.close(); } catch {}
  try { dnsSock.close(); } catch {}
  for (const a11P of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(a11P)) unlinkSync(a11P); } catch {}
  }
  if (!failed) console.log('ALLE CHECKS BESTANDEN ✓');
  process.exit(failed ? 1 : 0);
}
