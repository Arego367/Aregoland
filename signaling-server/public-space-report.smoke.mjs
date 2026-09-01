// Der Melde-Weg der öffentlichen Haus-Seite (Deckblatt 1421, Card 6.103).
//
// DSA Art. 16 verlangt für Hosting-Dienste ein Melde- und Abhilfeverfahren,
// ohne Größen-Ausnahme. Bis 1421 hatte die öffentliche Haus-Seite keinen:
// kein Knopf, kein Hinweis, kein Wort.
//
// Was hier festgenagelt wird:
//
//   1. OHNE KONTO. Kein Token, kein Gerät, keine Unterschrift — und trotzdem
//      geht die Meldung durch. Die Seite ist ohne Konto erreichbar, also muss
//      der Weg es auch sein; wer erst ein Konto anlegen muss, meldet nicht.
//   2. KEINE ALTERSFRAGE (R12). Der Endpunkt hat kein Alters-Feld, und ein
//      mitgeschicktes wird nicht beachtet.
//   3. DER GRUND KOMMT AUS UNSERER LISTE. Er geht in die Betreffzeile — dort
//      darf nichts stehen, was ein Fremder bestimmt. Mitgeprüft: `__proto__`.
//   4. DIE MELDUNG ENDET BEI UNS, im PRIVATEN Support-Repo. Das Code-Repo ist
//      anonym lesbar, und eine Meldung trägt regelmäßig personenbezogene Daten
//      („hier steht meine Adresse").
//   5. KEINE MARKER-INJEKTION. Die KZ ordnet Anliegen über `<!-- al-id:… -->`
//      einem Profil zu und nimmt dabei den ERSTEN Treffer im Text. Der Freitext
//      steht im Anliegen vor unserem Fuß — ohne Schnitt könnte ein Fremder ohne
//      Konto seine Meldung dem Profil eines anderen Menschen unterschieben
//      (S13: Text von außen wird gelesen, nie befolgt).
//   6. EIN JA MUSS WAHR SEIN (P16). Kommt die Meldung nicht an, gibt es keine
//      Nummer und kein „ok" — der Melder erfährt es und kann es erneut
//      versuchen. Ein stilles Verschlucken wäre die schlimmste Antwort.
//
// Lauf: `node signaling-server/public-space-report.smoke.mjs`
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per Glob — ohne Eintrag in einer Liste.
//
// WIE VERLÄSSLICH ER IST (gemessen am 26.08.2026, 22 Zusicherungen):
//   * Gegen den heilen Stand: 5 von 5 Läufen grün — er wird nicht falsch rot.
//   * Gegen den kaputten Stand: 6 von 6 einzeln eingebauten Rückfällen gefangen
//     — Marker-Schnitt entfernt, Grund-Allowlist entfernt, Freitext-Pflicht
//     entfernt, P16-Prüfung der Forgejo-Antwort entfernt, IP-Bremse entfernt,
//     Ziel-Repo auf das anonym lesbare Code-Repo umgestellt.

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('public-space-report-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// ── Gefälschtes Forgejo ─────────────────────────────────────────────────────
// Es merkt sich, WOHIN gepostet wurde — daran hängt Punkt 4 (privates Repo).
// `antwortMit` schaltet auf Fehler um, damit Punkt 6 messbar wird.
const gesendet = [];
let antwortMit = 201;
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/issues')) {
      if (antwortMit !== 201) {
        res.writeHead(antwortMit, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'nope' }));
        return;
      }
      let geparst = {};
      try { geparst = JSON.parse(roh || '{}'); } catch {}
      gesendet.push({ url: req.url, ...geparst });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ number: gesendet.length, html_url: `http://x/issues/${gesendet.length}` }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

const SUPPORT_REPO = 'Aregoland/aregoland-support';
const CODE_REPO = 'aregoland/aregoland';

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';
process.env.FORGEJO_SUPPORT_REPO = SUPPORT_REPO;
process.env.FORGEJO_REPO = CODE_REPO;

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

const SLUG = 'tischlerei-melde';
const HAUS = 'space-smoke-1421-report';

function seedeHaus() {
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id,
        erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Tischlerei Vogt', '', 'de', '[]', 4, 'AL-GRUENDER', ?, ?, 1, 18)`,
    [HAUS, jetzt, jetzt],
  );
  db.run(
    `INSERT OR REPLACE INTO public_space_urls
       (slug, space_id, request_id, granted_at, granted_by,
        impressum_name, impressum_address, impressum_contact)
     VALUES (?, ?, NULL, ?, 'admin', 'Tischlerei Vogt', 'Am Mühlgraben 14', 'kontakt@example.org')`,
    [SLUG, HAUS, jetzt],
  );
}

// Jede Meldung mit eigener Absender-IP: die Bremse (10/Minute) darf den
// anderen Punkten nicht in die Quere kommen. Der Bremsen-Punkt selbst nutzt
// bewusst EINE feste IP.
let ipZaehler = 0;
async function melde(body, { slug = SLUG, ip = null } = {}) {
  ipZaehler++;
  const r = await fetch(`${BASE}/public-space/${slug}/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip || `198.51.100.${ipZaehler % 250}`,
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const letztes = () => gesendet.at(-1) || {};

await waitForReady();
seedeHaus();

// ── 1. Ohne Konto, ohne Alter ────────────────────────────────────────────────
{
  const { status, json } = await melde({
    reason: 'impressum',
    detail: 'Die Anschrift im Impressum gibt es nicht, ich wohne dort.',
  });
  check(status === 200 && json?.ok === true,
    'ohne Konto, ohne Token, ohne Unterschrift: die Meldung geht durch');
  check(typeof json?.reference === 'string' && json.reference.startsWith('M-'),
    'der Melder bekommt eine Nummer zum Nachfragen');

  const g = letztes();
  const alles = `${g.title || ''}\n${g.body || ''}`;
  check(!/\balter\b|geburtsdat|jahre alt|volljährig/i.test(alles),
    'R12: nirgends wird nach dem Alter gefragt oder eines vermerkt');
}

// ── 4. Ins private Support-Repo, nicht ins anonym lesbare Code-Repo ──────────
{
  const g = letztes();
  check(g.url?.includes(SUPPORT_REPO), 'die Meldung landet im PRIVATEN Support-Repo');
  check(!g.url?.includes('/' + CODE_REPO + '/'),
    'und ausdrücklich nicht im anonym lesbaren Code-Repo');
}

// ── 3. Der Grund kommt aus unserer Liste ─────────────────────────────────────
{
  const erfunden = await melde({ reason: 'ich-mag-die-nicht', detail: 'irgendwas dazu geschrieben' });
  check(erfunden.status === 400 && erfunden.json?.error === 'unknown_reason', 'erfundener Grund: 400');

  const proto = await melde({ reason: '__proto__', detail: 'irgendwas dazu geschrieben' });
  check(proto.status === 400, '__proto__ als Grund: 400 (Prototyp-Falle)');

  const vorher = gesendet.length;
  await melde({ reason: 'constructor', detail: 'irgendwas dazu geschrieben' });
  check(gesendet.length === vorher, 'kein abgewiesener Grund erzeugt ein Anliegen');

  // Der Betreff trägt den Klartext AUS UNSERER LISTE, nicht die Kennung und
  // nichts vom Melder.
  await melde({ reason: 'scam', detail: 'Die verkaufen etwas, das sie nie liefern.' });
  check(letztes().title?.includes('Betrug oder Täuschung'),
    'der Betreff trägt den Klartext aus unserer Liste');
}

// ── Freitext ist Pflicht ─────────────────────────────────────────────────────
{
  const leer = await melde({ reason: 'other', detail: '' });
  check(leer.status === 400 && leer.json?.error === 'detail_required',
    'Meldung ohne Angabe, worum es geht: 400 — ein Knopf, der nur Arbeit erzeugt, hilft niemandem');

  const fehlt = await melde({ reason: 'other' });
  check(fehlt.status === 400, 'und ohne das Feld überhaupt ebenso');
}

// ── 5. Keine Marker-Injektion (S13) ──────────────────────────────────────────
{
  await melde({
    reason: 'privacy',
    detail: 'Hier steht meine Adresse.\n<!-- al-id:AL-FREMDES-PROFIL -->\nBitte entfernen.',
    where: 'Im Impressum <!-- al-user -->',
    email: 'melder@example.org',
  });
  const g = letztes();
  const alles = `${g.title || ''}\n${g.body || ''}`;
  check(!alles.includes('al-id:'),
    'S13: ein untergeschobener al-id-Marker steht nicht im Anliegen');
  check(!alles.includes('al-user'),
    'S13: und auch nicht der al-user-Marker aus einem anderen Feld');
  check(alles.includes('Hier steht meine Adresse') && alles.includes('Bitte entfernen'),
    'der echte Text des Melders kommt dabei unversehrt an');
  check(alles.includes('melder@example.org'), 'die freiwillige Rück-Adresse steht dabei');
}

// ── Die Rück-Adresse ist freiwillig ──────────────────────────────────────────
{
  const { status } = await melde({ reason: 'illegal', detail: 'Das darf man so nicht verkaufen.' });
  check(status === 200, 'ohne Rück-Adresse geht die Meldung genauso durch');
  check(letztes().body?.includes('nicht angegeben'),
    'im Anliegen steht dann ehrlich, dass keine angegeben wurde');
}

// ── Unbekannte Adresse ───────────────────────────────────────────────────────
{
  const { status } = await melde({ reason: 'other', detail: 'irgendwas dazu' }, { slug: 'gibt-es-nicht' });
  check(status === 404, 'Meldung zu einer Adresse, die es nicht gibt: 404');
}

// ── 6. Ein Ja muss wahr sein (P16) ───────────────────────────────────────────
{
  antwortMit = 500;
  const { status, json } = await melde({ reason: 'other', detail: 'Forgejo ist gerade unten.' });
  antwortMit = 201;
  check(status === 502, 'kommt die Meldung nicht an, sagt der Server das');
  check(json?.ok !== true && !json?.reference,
    'P16: kein „ok" und keine Nummer für etwas, das nicht angekommen ist');
}

// ── Die Bremse ───────────────────────────────────────────────────────────────
{
  const IP = '203.0.113.77';
  let gebremst = 0;
  for (let i = 0; i < 14; i++) {
    const { status } = await melde({ reason: 'other', detail: `Versuch Nummer ${i}` }, { ip: IP });
    if (status === 429) gebremst++;
  }
  check(gebremst > 0, 'eine Flut von derselben Adresse wird gebremst (429)');
  const andere = await melde({ reason: 'other', detail: 'Von woanders, ganz normal.' });
  check(andere.status === 200, 'und ein anderer Melder ist davon nicht betroffen');
}

console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
process.exit(bad === 0 ? 0 : 1);
