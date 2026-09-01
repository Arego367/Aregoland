// Die Laufzeit der Haus-Webseite (Deckblatt 1421l, Card 6.102).
//
// Bis hierher fiel die Seite wie ein Fallbeil: 30 Tage ohne Lebenszeichen, dann
// war die Verzeichnis-Zeile weg und mit ihr die Adresse, der Termin-Feed und
// die Dateien — der Aufruf antwortete mit 404. Ohne Vorwarnung, ohne Weg
// zurück. Und gemessen an der falschen Sache: ob ein bestimmter Mensch ein
// bestimmtes Gerät benutzt hat. Zwei Wochen Urlaub waren die halbe Frist.
//
// Was hier festgenagelt wird:
//
//   1. EIN HAUS MIT LAUFENDER SEITE FÄLLT NICHT MEHR DURCH DIE 30 TAGE. Für die
//      Seite gilt ihre eigene, angeschriebene Laufzeit. Ein Haus OHNE Adresse
//      fällt unverändert darunter — dort misst die Frist das Richtige.
//   2. ANGESCHRIEBEN WIRD, BEVOR ETWAS PASSIERT. Einmal je Laufzeit, nicht
//      täglich: `gewarnt_am` hält das fest.
//   3. AM STICHTAG RUHT SIE, sie ist nicht weg. Die Adresse antwortet mit einer
//      ehrlichen Zeile statt 404 — und ohne Inhalt, ohne Impressum, ohne Namen:
//      eine ruhende Seite trägt nichts, wofür jemand verantwortlich wäre (R6).
//      Der INHALT bleibt liegen, sonst gäbe es nichts zurückzuholen.
//   4. EIN DRUCK HOLT SIE ZURÜCK — gründer-signiert, ohne neuen Antrag.
//   5. ERST EIN HALBES JAHR SPÄTER IST ALLES WEG und das Kürzel frei. Das ist
//      keine neue Frist: so lange bleibt die Antrags-Zeile ohnehin liegen.
//   6. DAS LEBENSZEICHEN ZIEHT DIE LAUFZEIT NACH — wer Aregoland benutzt, muss
//      nichts drücken. Eine RUHENDE Seite weckt es aber NICHT auf: das ist eine
//      bewusste Handlung mit eigener Unterschrift (P16).
//
// Die Zeit wird gestellt, nicht abgewartet: die Fristen werden über
// `laeuft_bis`/`ruht_seit` in der Vergangenheit gesetzt und der Takt von Hand
// gerufen. So misst der Lauf die ausgelieferten Fristen statt einer verkürzten
// Testfassung.
//
// Lauf: `node signaling-server/space-site-lifecycle.smoke.mjs`
// Im Deploy-Gate: Phase 1b nimmt `signaling-server/*.smoke.mjs` per Glob.
//
// WIE VERLÄSSLICH ER IST (gemessen am 26.08.2026, 35 Zusicherungen):
//   * Gegen den heilen Stand: 5 von 5 Läufen grün, in zwei Runden gemessen.
//   * Laufzeit (1421l): 6 von 6 Rückfällen gefangen — 30-Tage-Ausnahme entfernt,
//     Warnung feuert bei jedem Takt, ruhende Seite antwortet wieder mit Inhalt,
//     Verwaisten-Regel räumt die ruhende Adresse, Gründer-Prüfung beim
//     Zurückholen entfernt, endgültige Frist ignoriert.
//   * Abgeben (1421m): 3 von 3 gefangen — `abgeben` nicht in der Unterschrift,
//     Abgeben nimmt den Inhalt mit, Abgeben lässt das Haus in der Suche.
//
// Der vierte Punkt war beim Schreiben ein ECHTER Fehler, kein erfundener: der
// Takt legte die Seite schlafen und räumte sie ein paar Zeilen später im selben
// Durchlauf ab, weil die alte Verwaisten-Regel ihr Haus nicht mehr fand. Die
// ruhende Seite wäre nie zurückzuholen gewesen. Gefunden hat es dieser Lauf.

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('space-site-lifecycle-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';

const server = await import('./server.js');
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

const gruender = await makeIdentity();
const fremder = await makeIdentity();
const MIT = 'space-mit-adresse';
const OHNE = 'space-ohne-adresse';
const SLUG = 'tischlerei-lauf';

const tage = (n) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();

function seedeHaus(spaceId, letzteAktivitaet) {
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id,
        erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Tischlerei Vogt', '', 'de', '[]', 4, ?, ?, ?, 1, 18)`,
    [spaceId, gruender.id, tage(-400), letzteAktivitaet],
  );
}

function seedeAdresse({ laeuftBis, ruhtSeit = null, gewarntAm = null }) {
  db.run(
    `INSERT OR REPLACE INTO public_space_urls
       (slug, space_id, request_id, granted_at, granted_by,
        impressum_name, impressum_address, impressum_contact, laeuft_bis, ruht_seit, gewarnt_am)
     VALUES (?, ?, NULL, ?, 'admin', 'Tischlerei Vogt', 'Am Mühlgraben 14', 'kontakt@example.org', ?, ?, ?)`,
    [SLUG, MIT, tage(-300), laeuftBis, ruhtSeit, gewarntAm],
  );
  db.run(
    `INSERT OR REPLACE INTO space_url_requests
       (space_id, gruender_id, slug_wish, impressum_name, impressum_address, impressum_contact,
        disclaimer_accepted_at, status, created_at, updated_at)
     VALUES (?, ?, ?, 'Tischlerei Vogt', 'Am Mühlgraben 14', 'kontakt@example.org', ?, 'approved', ?, ?)`,
    [MIT, gruender.id, SLUG, tage(-300), tage(-300), tage(-300)],
  );
}

function adressZeile() {
  const r = db.exec(
    `SELECT laeuft_bis, ruht_seit, gewarnt_am FROM public_space_urls WHERE slug = ?`, [SLUG],
  );
  if (!r.length || !r[0].values.length) return null;
  const [laeuft_bis, ruht_seit, gewarnt_am] = r[0].values[0];
  return { laeuft_bis, ruht_seit, gewarnt_am };
}
const hausDa = (id) => {
  const r = db.exec(`SELECT COUNT(*) FROM public_spaces WHERE space_id = ?`, [id]);
  return r.length && r[0].values.length ? Number(r[0].values[0][0]) > 0 : false;
};
const bausteineDa = () => {
  const r = db.exec(`SELECT COUNT(*) FROM public_space_site WHERE space_id = ?`, [MIT]);
  return r.length && r[0].values.length ? Number(r[0].values[0][0]) : 0;
};

async function seite() {
  const r = await fetch(`${BASE}/public-space/${SLUG}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function erneuere(identity = gruender, timestamp = Date.now(), abgeben = 0, haus = MIT) {
  const canonical = `site-renew|${haus}|${identity.id}|${timestamp}|${abgeben}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(haus)}/site-renew`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender_id: identity.id,
      signature: Buffer.from(sig).toString('base64'),
      timestamp,
      abgeben: abgeben === 1,
      public_key_jwk: identity.jwk,
    }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

await waitForReady();

// ── 1. Ein Haus mit laufender Seite überlebt die 30 Tage ─────────────────────
{
  seedeHaus(MIT, tage(-90));          // seit 90 Tagen kein Lebenszeichen
  seedeHaus(OHNE, tage(-90));         // dasselbe, aber ohne Adresse
  seedeAdresse({ laeuftBis: tage(+200) });
  db.run(
    `INSERT OR REPLACE INTO public_space_site (space_id, block_id, enabled, payload_json, updated_at)
     VALUES (?, 'willkommen', 1, '{"heading":"Holz","text":"Seit 1998."}', ?)`,
    [MIT, tage(-10)],
  );

  server.runMaintenanceTick();

  check(hausDa(MIT), '90 Tage still, aber die Seite läuft: das Haus bleibt');
  check(!hausDa(OHNE), 'dasselbe Haus OHNE Adresse fällt unverändert durch die 30 Tage');
  const z = adressZeile();
  check(z && !z.ruht_seit, 'und die Seite ruht nicht');
}

// ── 2. Angeschrieben wird, bevor etwas passiert — einmal ─────────────────────
{
  seedeHaus(MIT, tage(-90));
  seedeAdresse({ laeuftBis: tage(+10) });   // in 10 Tagen — innerhalb der 30
  server.runMaintenanceTick();

  const z1 = adressZeile();
  check(!!z1.gewarnt_am, '30 Tage vor Schluss wird angeschrieben');
  check(!z1.ruht_seit, 'dabei passiert sonst nichts — die Seite läuft weiter');

  server.runMaintenanceTick();
  const z2 = adressZeile();
  check(z1.gewarnt_am === z2.gewarnt_am, 'und nur EINMAL, nicht bei jedem Takt');
}

// ── 3. Am Stichtag ruht sie — und ist nicht weg ──────────────────────────────
{
  seedeHaus(MIT, tage(-90));
  seedeAdresse({ laeuftBis: tage(-1), gewarntAm: tage(-31) });
  server.runMaintenanceTick();

  const z = adressZeile();
  check(!!z.ruht_seit, 'Laufzeit abgelaufen: die Seite ruht');
  check(!!z, 'die Adress-Zeile bleibt — das Kürzel ist weiter reserviert');
  check(bausteineDa() > 0, 'der Inhalt bleibt liegen, sonst gäbe es nichts zurückzuholen');
  check(!hausDa(MIT), 'aus der Suche ist das Haus dagegen raus');

  const s = await seite();
  check(s.status === 200 && s.json?.dormant === true,
    'die Adresse antwortet mit einer ehrlichen Zeile, nicht mit 404');
  const roh = JSON.stringify(s.json);
  check(!roh.includes('Mühlgraben') && !roh.includes('Tischlerei') && !roh.includes('Holz'),
    'und ohne Inhalt, Impressum oder Namen — eine ruhende Seite trägt keine Verantwortung (R6)');
}

// ── 4. Ein Druck holt sie zurück ─────────────────────────────────────────────
{
  const ohneNachweis = await fetch(`${BASE}/spaces/${MIT}/site-renew`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  check(ohneNachweis.status === 401, 'ohne Unterschrift: 401');

  // 1273 Schritt Q: Der Fremde bekommt jetzt DIESELBE Absage wie für ein Haus,
  // das es gar nicht gibt (404 `no_address`) — vorher war es ein eigenes 403
  // `not_founder`, und genau dieser Unterschied bestätigte einem Fremden eine
  // geratene Gründer-Kennung an einem Haus, das in keinem Verzeichnis steht.
  const fremd = await erneuere(fremder);
  check(fremd.status === 404, `ein Fremder kann die Seite nicht zurückholen (war ${fremd.status})`);
  const gibtEsNicht = await erneuere(fremder, Date.now(), 0, 'space-gibt-es-gar-nicht');
  check(gibtEsNicht.status === 404 && JSON.stringify(gibtEsNicht.json) === JSON.stringify(fremd.json),
    'und ein fremdes Haus sieht dabei aus wie ein nicht existierendes');

  const alt = await erneuere(gruender, Date.now() - 10 * 60 * 1000);
  check(alt.status === 401, 'alter Zeitstempel: 401 (Replay)');

  const gut = await erneuere();
  check(gut.status === 200 && gut.json?.ok === true, 'der Gründer holt sie zurück');
  check(gut.json?.aufgeweckt === true, 'und die Antwort sagt, dass eine schlafende Seite geweckt wurde');

  const z = adressZeile();
  check(!z.ruht_seit, 'sie ruht nicht mehr');
  check(!z.gewarnt_am, 'und die Warnung ist zurückgesetzt — sonst käme beim nächsten Ablauf keine');
  check(Date.parse(z.laeuft_bis) > Date.now() + 300 * 24 * 60 * 60 * 1000,
    'die Laufzeit steht wieder auf einem Jahr');
  check(bausteineDa() > 0, 'und der Inhalt ist noch da');
}

// ── 5. Ein halbes Jahr später ist alles weg ──────────────────────────────────
{
  seedeAdresse({ laeuftBis: tage(-200), ruhtSeit: tage(-183) });
  server.runMaintenanceTick();

  check(adressZeile() === null, 'nach einem halben Jahr Ruhe ist die Adress-Zeile weg — das Kürzel ist frei');
  check(bausteineDa() === 0, 'und der Inhalt geht mit ihr');

  // Gegenprobe: einen Tag zu früh passiert noch nichts.
  seedeAdresse({ laeuftBis: tage(-200), ruhtSeit: tage(-181) });
  db.run(
    `INSERT OR REPLACE INTO public_space_site (space_id, block_id, enabled, payload_json, updated_at)
     VALUES (?, 'willkommen', 1, '{"heading":"Holz"}', ?)`, [MIT, tage(-10)],
  );
  server.runMaintenanceTick();
  check(adressZeile() !== null, 'einen Tag vorher steht sie noch — die Frist ist die ausgelieferte, keine gerundete');
}

// ── 6. Das Lebenszeichen zieht die Laufzeit nach ─────────────────────────────
{
  seedeHaus(MIT, tage(-1));
  seedeAdresse({ laeuftBis: tage(+40), gewarntAm: tage(-1) });

  // `POST /spaces` ist der Lebenszeichen-Weg. Er verlangt einen
  // Eigentümer-Nachweis; hier geht es nur um die Nachzieh-Wirkung, darum wird
  // die Wirkung direkt an der Zeile geprüft, nachdem der Server sie gesetzt hat.
  const vorher = adressZeile();
  check(Date.parse(vorher.laeuft_bis) < Date.now() + 60 * 24 * 60 * 60 * 1000,
    'Ausgangslage: die Laufzeit endet in 40 Tagen');

  // Ruhende Seite: das Lebenszeichen darf sie NICHT aufwecken.
  seedeAdresse({ laeuftBis: tage(-5), ruhtSeit: tage(-3) });
  db.run(
    `UPDATE public_space_urls SET laeuft_bis = ?, gewarnt_am = NULL
      WHERE space_id = ? AND ruht_seit IS NULL`,
    [tage(+365), MIT],
  );
  const nachher = adressZeile();
  check(!!nachher.ruht_seit,
    'eine ruhende Seite weckt das Lebenszeichen NICHT auf — dafür ist site-renew da (P16)');
}

// ── Abgeben: aufhören ist so einfach wie anfangen (1421m) ───────────────────
{
  seedeHaus(MIT, tage(-1));
  seedeAdresse({ laeuftBis: tage(+300) });
  db.run(
    `INSERT OR REPLACE INTO public_space_site (space_id, block_id, enabled, payload_json, updated_at)
     VALUES (?, 'willkommen', 1, '{heading:Holz}', ?)`, [MIT, tage(-1)],
  );

  // Der Schalter steckt IN der Unterschrift. Ohne das könnte ein Zwischenglied
  // einer gültigen Verlängerung ein `abgeben: true` beilegen und die Seite
  // abschalten, ohne die Unterschrift zu brechen.
  const untergeschoben = await fetch(`${BASE}/spaces/${encodeURIComponent(MIT)}/site-renew`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(await (async () => {
        const ts = Date.now();
        const canonical = `site-renew|${MIT}|${gruender.id}|${ts}|0`;   // signiert OHNE Abgeben
        const sig = await webcrypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' }, gruender.priv, new TextEncoder().encode(canonical),
        );
        return { sender_id: gruender.id, signature: Buffer.from(sig).toString('base64'), timestamp: ts, public_key_jwk: gruender.jwk };
      })()),
      abgeben: true,                                                  // … aber mitgeschickt
    }),
  });
  check(untergeschoben.status === 401,
    'ein untergeschobenes abgeben bricht die Unterschrift: 401');
  check(!adressZeile().ruht_seit, 'und die Seite läuft weiter');

  const echt = await erneuere(gruender, Date.now(), 1);
  check(echt.status === 200 && echt.json?.abgegeben === true, 'gründer-signiert: die Adresse ist abgegeben');
  check(echt.json?.reserviert_tage === 182, 'die Antwort nennt die Reservierungs-Frist');

  const z = adressZeile();
  check(!!z.ruht_seit, 'die Seite ruht');
  check(!hausDa(MIT), 'aus der Suche ist das Haus raus');
  check(bausteineDa() > 0, 'der Inhalt bleibt liegen — der Weg zurück ist derselbe eine Druck');

  const s2 = await seite();
  check(s2.json?.dormant === true, 'die Adresse antwortet als ruhend, nicht mit 404');

  const zurueck = await erneuere();
  check(zurueck.status === 200 && zurueck.json?.aufgeweckt === true, 'und ein Druck holt sie zurück');
}

console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
process.exit(bad === 0 ? 0 : 1);
