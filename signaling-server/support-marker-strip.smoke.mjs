// Wem ein Support-Anliegen gehört, entscheidet die App — nicht der Text (1423).
//
// Die KZ ordnet ein eingehendes Anliegen einem hinterlegten Profil zu, indem sie
// den ERSTEN `<!-- al-id:… -->`-Marker im Rumpf nimmt (`forgejoPoller.ts` →
// `alIdAus`/`forgejoZiel`). Diesen Marker hängt die App unsichtbar im Fuß an.
// Der Freitext des Nutzers steht im Anliegen aber VOR dem Fuß — wer den Marker
// selbst tippt, stünde also mit seinem ersten Treffer davor und bekäme das
// Anliegen unter dem Namen eines fremden Menschen einsortiert (und damit auch
// dessen Routing: `an: ceo` statt `an: aras`).
//
// Das ist **S13** und **S17**: Text von außen wird gelesen, nie befolgt — wer
// etwas anweisen darf, entscheidet die Maschine, nicht der Text.
//
// Was hier festgenagelt wird:
//
//   1. GEGEN DIE ECHTE REGEL DER KZ. Nicht „irgendwo steht kein al-id" wird
//      geprüft, sondern das, was die KZ tatsächlich tut: derselbe reguläre
//      Ausdruck über den erzeugten Rumpf muss die AL-ID der APP liefern.
//   2. AUF ALLEN WEGEN. Anliegen anlegen, Folge-Kommentar, Anhang-Nachtrag —
//      und beide Wege dorthin: der alte `/support` (base64 im Rumpf) und der
//      Strom-Weg `/support/open` + `/support/finalize`, den neue Bündel gehen.
//   3. ÜBER FELDGRENZEN HINWEG. Das Muster der KZ erlaubt zwischen Kennung und
//      `-->` beliebigen Leerraum, auch einen Zeilenumbruch. Zwei Felder, die je
//      für sich harmlos aussehen, ergeben zusammengesetzt einen gültigen Marker
//      — deshalb wird der FERTIG ZUSAMMENGESETZTE Nutzer-Teil geschnitten und
//      nicht jedes Feld für sich.
//   4. ALLE DREI WEGE NACH FORGEJO, nicht nur der Support-Chat. Der
//      SCHUTZ-ANTRAG geht ins selbe Repo; der URL-ANTRAG geht ins anonym
//      lesbare CODE-Repo — und auch dort routet die KZ über `al-id`
//      (`klassifiziereIssue`, dritter Zweig). Alle drei tragen freien Text.
//   5. DER ECHTE TEXT BLEIBT HEIL. Ein Schnitt, der die Nachricht des Menschen
//      beschädigt, wäre die falsche Antwort — der Support liest, was er schrieb.
//   6c. UND EINE AL-ID MIT ZEICHEN KOMMT DURCH (1342em). Seit ein Gutschein
//       `AL-ST26-München` tragen darf, muss `sanitizeSupportAlId` auch die
//       durchlassen — sonst derselbe stille Ausfall. Geprüft wird, was WIR
//       anhängen; dass AL sie liest, misst dort ein eigener Prüflauf (10b).
//   6b. UND EINE AL-ID MIT BINDESTRICH KOMMT DURCH (1342dx). Seit ein Gutschein
//      `AL-ST26-7` vergeben darf, muss `sanitizeSupportAlId` sie kennen — sonst
//      geht das Anliegen still ohne Marker raus (derselbe Fehler wie 1042a).
//   6. UND UNSER EIGENER FUSS ÜBERLEBT. Wird zu großzügig geschnitten, verliert
//      das Anliegen `al-user` und `al-id` — dann trennt die KZ Nutzer- und
//      Team-Beiträge nicht mehr und ordnet gar nichts mehr zu. Beide Richtungen
//      müssen also stimmen, nicht nur die eine.
//
// Lauf: `node signaling-server/support-marker-strip.smoke.mjs`
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per Glob — ohne Eintrag in einer Liste.
//
// WIE VERLÄSSLICH ER IST (gemessen am 27.08.2026, 46 Zusicherungen):
//   * Gegen den heilen Stand: 5 von 5 Läufen grün, je 46 von 46 — er wird nicht
//     falsch rot.
//   * Gegen den kaputten Stand: 17 von 17 einzeln eingebauten Rückfällen
//     gefangen (je 1 bis 8 Zusicherungen rot).
//
//   Support-Weg (gemessen bei 30 Zusicherungen, Zählungen von dort):
//       1. `/support`, Rumpf des neuen Anliegens ohne Schnitt
//       2. `/support` + `/support/open`, Betreff ohne Schnitt
//       3. `/support/open`, Rumpf ohne Schnitt
//       4. `/support/finalize`, Kommentar ohne Schnitt
//       5. `/support/finalize`, Schnitt pro Feld statt am zusammengesetzten
//          Teil (der Marker über die Feldgrenze greift dann wieder)
//       6. Schutz-Antrag, Begründung ohne Schnitt
//       7. Schutz-Antrag, Tabellen-Zelle + E-Mail ohne Schnitt
//       8. zu großzügig: `stripKzMarkers` über den ganzen Rumpf statt nur über
//          den Nutzer-Teil — dann ist unser eigener Fuß mit weg (8 rot)
//       9. `/support`, Folge-Kommentar ohne Schnitt
//      10. `/support`, Anhang-Nachtrag ohne Schnitt
//
//   URL-Antrag (`POST /space-url-request`, bei 46 Zusicherungen gemessen):
//      11. `impressum_name` ohne Schnitt (6 rot)
//      12. `impressum_address` ohne Schnitt (4 rot)
//      13. `impressum_contact` ohne Schnitt (4 rot)
//      14. `anmerkung` ohne Schnitt (2 rot)
//      15. Haus-ID ohne Schnitt in der Anzeige (2 rot)
//      16. zu großzügig: Haus-ID auch beim SPEICHERN geschnitten — dann findet
//          der Antrag sein Haus nicht wieder (1 rot)
//      17. Feld, das nach dem Schnitt leer ist, nicht abgewiesen (2 rot)
//
//   * ZWEI Zusicherungen fingen beim ersten Anlauf NICHTS, beide aus demselben
//     Grund — der Aufbau kam nie an der Stelle vorbei, die sie prüfen:
//       - Punkt 2 (Betreff): die Testnachricht trug den Marker in der zweiten
//         Zeile, der Betreff ist aber die erste. Steht jetzt in Zeile eins.
//       - Punkt 15 (Haus-ID): das Testhaus hatte eine saubere Kennung. Es gibt
//         jetzt ein zweites, dessen Kennung selbst einen Marker trägt.

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('support-marker-strip-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// ── Die Regel der KZ, wörtlich ──────────────────────────────────────────────
// Abgeschrieben aus `kz/server/forgejoPoller.ts` (`alIdAus`). Der Test misst
// damit nicht „steht da irgendwo der String al-id", sondern genau das, was auf
// der anderen Seite passiert: wen ordnet die KZ diesem Anliegen zu?
const AL_ID_RE = /<!--\s*al-id:\s*([A-Za-z0-9_-]+)\s*-->/i;
const alIdAus = (text) => String(text || '').match(AL_ID_RE)?.[1] ?? null;
// Ebenso `istAppNachricht` — daran hängt, ob ein Beitrag als Nutzer-Beitrag gilt.
const istAppNachricht = (text) =>
  /<!--\s*al-user\s*-->/i.test(String(text || '')) || /<!--\s*al-id:/i.test(String(text || ''));

const ECHTE_AL_ID = 'AL-ECHT7';       // hängt die App unsichtbar an
const FREMDE_AL_ID = 'AL-FREMD9';     // tippt der Nutzer in seinen Text
const SCHUTZ_HAUS = 'space-smoke-1423';

// ── Gründer-Nachweis für den Schutz-Antrag ──────────────────────────────────
// Spiegelt `deriveDeviceIdFromJwk` aus server.js: die Kennung IST der
// Fingerabdruck des öffentlichen Schlüssels, damit der selbst-zertifizierende
// Weg greift (`verifyIdentityOwnership`). Reine Ableitung, kein Urteil — der
// Spiegel kann nicht auseinanderlaufen, ohne dass die Signatur bricht.
async function erzeugeIdentitaet() {
  const paar = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', paar.publicKey);
  const roh = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', paar.publicKey));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', roh));
  const hex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const gruppen = [];
  for (let i = 0; i < 12; i += 2) gruppen.push(hex(hash.slice(i, i + 2)));
  return { deviceId: `AC-${gruppen.join('-')}`, publicJwk, privateKey: paar.privateKey };
}
async function signiere(privateKey, daten) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(daten),
  );
  return Buffer.from(sig).toString('base64');
}

// ── Gefälschtes Forgejo ─────────────────────────────────────────────────────
// Es merkt sich jeden geschriebenen Rumpf — Anliegen, Kommentar und PATCH —,
// denn genau der ist der Gegenstand der Prüfung. Der Zustand je Anliegen wird
// mitgeführt, damit der Kommentar-Weg (bestehendes Anliegen) durchläuft.
const angelegt = [];
const kommentare = [];
const gepatcht = [];
const issues = new Map();
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    const json = (() => { try { return JSON.parse(roh || '{}'); } catch { return {}; } })();
    const antwort = (code, wert) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(wert));
    };
    const url = req.url || '';

    if (req.method === 'POST' && url.endsWith('/issues')) {
      const nr = issues.size + 1;
      const issue = { number: nr, state: 'open', html_url: `http://x/issues/${nr}`, body: json.body, title: json.title };
      issues.set(nr, issue);
      angelegt.push({ nummer: nr, title: json.title, body: json.body });
      return antwort(201, issue);
    }
    if (req.method === 'POST' && /\/issues\/\d+\/assets/.test(url)) {
      return antwort(201, { browser_download_url: 'http://x/attachments/bild.png' });
    }
    const kommentarMatch = /\/issues\/(\d+)\/comments/.exec(url);
    if (kommentarMatch && req.method === 'POST') {
      kommentare.push({ nummer: Number(kommentarMatch[1]), body: json.body });
      return antwort(201, { id: kommentare.length, body: json.body });
    }
    if (kommentarMatch && req.method === 'GET') return antwort(200, []);
    const issueMatch = /\/issues\/(\d+)$/.exec(url);
    if (issueMatch) {
      const issue = issues.get(Number(issueMatch[1]));
      if (!issue) return antwort(404, {});
      if (req.method === 'PATCH') {
        gepatcht.push({ nummer: issue.number, body: json.body });
        Object.assign(issue, json);
        return antwort(200, issue);
      }
      return antwort(200, issue);
    }
    if (url.endsWith('/labels')) return antwort(200, []);
    antwort(404, {});
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';
process.env.FORGEJO_SUPPORT_REPO = 'Aregoland/aregoland-support';
process.env.FORGEJO_REPO = 'aregoland/aregoland';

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

// Jede Sendung mit eigener Absender-IP und eigener Geräte-Kennung: die beiden
// Bremsen (20/Minute pro IP, 5/10 s pro Gerät) dürfen den Punkten nicht in die
// Quere kommen.
let zaehler = 0;
async function post(pfad, body) {
  zaehler++;
  const r = await fetch(`${BASE}${pfad}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `198.51.100.${zaehler % 250}`,
    },
    body: JSON.stringify({ device_id: `smoke-geraet-${zaehler}`, ...body }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

await waitForReady();

// Der untergeschobene Marker steht VOR unserem Fuß — die KZ nähme ihn zuerst.
// Er sitzt bewusst in der ERSTEN Zeile: aus ihr wird der Betreff, der als
// Aufgaben-Titel durch die ganze KZ geht. Läge er weiter unten, prüfte die
// Zusicherung zum Betreff nichts (der Marker stünde dort ohnehin nie).
const UNTERGESCHOBEN =
  `Bei mir geht der Anruf nicht. <!-- al-id:${FREMDE_AL_ID} -->\n` +
  `Bitte schaut euch das an.`;

const APP = { version: '1.2.3', platform: 'android', locale: 'de', al_id: ECHTE_AL_ID };

// ── 1. Neues Anliegen über /support ─────────────────────────────────────────
{
  const { status, json } = await post('/support', { message: UNTERGESCHOBEN, ...APP });
  check(status === 200 && json?.ok === true, '/support legt das Anliegen an');

  const g = angelegt.at(-1);
  check(alIdAus(g.body) === ECHTE_AL_ID,
    'die KZ liest die AL-ID der APP aus dem Anliegen — nicht die getippte');
  check(!g.body.includes(FREMDE_AL_ID),
    'die untergeschobene Kennung steht überhaupt nicht mehr drin');
  check(alIdAus(g.title) === null, 'und auch im Betreff steht kein Marker');
  check(!g.title.includes(FREMDE_AL_ID) && g.title.includes('Bei mir geht der Anruf nicht.'),
    'der Betreff trägt den echten ersten Satz und nichts vom Marker');

  // Beide Gegenrichtungen: der Text des Menschen und unser Fuß bleiben heil.
  check(g.body.includes('Bei mir geht der Anruf nicht.') && g.body.includes('Bitte schaut euch das an.'),
    'der echte Text des Nutzers kommt unversehrt an');
  check(istAppNachricht(g.body),
    'der Beitrag gilt der KZ weiter als Nutzer-Beitrag (al-user überlebt)');
  check(g.body.includes('Version 1.2.3') && g.body.includes('android'),
    'der Fuß mit den Geräte-Angaben steht dabei');
}

// ── 2. Folge-Kommentar am bestehenden Anliegen ──────────────────────────────
{
  const nr = angelegt.at(-1).nummer;
  const { status } = await post('/support', {
    message: `Noch etwas dazu.\n<!-- al-id:${FREMDE_AL_ID} -->`,
    issue_number: nr,
    ...APP,
  });
  check(status === 200, 'ein Folge-Kommentar geht durch');
  const k = kommentare.at(-1);
  check(alIdAus(k.body) === ECHTE_AL_ID, 'auch im Kommentar gewinnt die AL-ID der App');
  check(!k.body.includes(FREMDE_AL_ID), 'die getippte Kennung ist raus');
  check(k.body.includes('Noch etwas dazu.'), 'der Text des Nutzers bleibt stehen');
}

// ── 3. Anhänge im Rumpf (Rückfall-Weg alter Bündel) ─────────────────────────
{
  const einPixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await post('/support', {
    message: `Hier ein Bild.\n<!-- al-id:${FREMDE_AL_ID} -->`,
    screenshots: [{ filename: 'bild.png', contentType: 'image/png', dataBase64: einPixel }],
    ...APP,
  });
  const p = gepatcht.at(-1);
  check(p && alIdAus(p.body) === ECHTE_AL_ID,
    'beim Nachtragen der Anhang-Links bleibt die AL-ID der App maßgeblich');
  check(p && !p.body.includes(FREMDE_AL_ID), 'und die getippte ist auch dort raus');
}

// ── 4. Der Strom-Weg: /support/open ─────────────────────────────────────────
let stromNummer = null;
let stromToken = null;
{
  const { status, json } = await post('/support/open', { message: UNTERGESCHOBEN, ...APP });
  check(status === 200 && json?.is_new === true, '/support/open legt das Anliegen an');
  stromNummer = json?.issue_number;
  stromToken = json?.reply_token;

  const g = angelegt.at(-1);
  check(alIdAus(g.body) === ECHTE_AL_ID, 'auf dem Strom-Weg gewinnt ebenfalls die App-Kennung');
  check(!g.body.includes(FREMDE_AL_ID), 'die getippte Kennung ist raus');
  check(alIdAus(g.title) === null && !g.title.includes(FREMDE_AL_ID),
    'und der Betreff trägt keinen Marker');
}

// ── 5. Der Strom-Weg: /support/finalize, auch über Feldgrenzen ──────────────
// Die Nachricht endet auf einem HALBEN Marker, die erste Anhang-Zeile beginnt
// mit dem Rest. Jedes Feld für sich ist unauffällig; zusammengesetzt ergeben
// sie den gültigen Marker, den die KZ nimmt.
{
  const r = await fetch(
    `${BASE}/support/finalize?issue_number=${stromNummer}&token=${stromToken}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.251' },
      body: JSON.stringify({
        message: `Das Bild dazu.\n<!-- al-id:${FREMDE_AL_ID}`,
        attachments: ['-->', '![bild.png](http://x/a/1)'],
        is_new: true,
        ...APP,
      }),
    },
  );
  check(r.status === 200, '/support/finalize trägt die Anhang-Links nach');
  const p = gepatcht.at(-1);
  check(p && alIdAus(p.body) === ECHTE_AL_ID,
    'ein über zwei Felder verteilter Marker greift nicht — geschnitten wird der zusammengesetzte Text');
  check(p && !p.body.includes(FREMDE_AL_ID), 'die getippte Kennung ist auch dann raus');
  check(p && p.body.includes('![bild.png](http://x/a/1)'), 'die echten Anhang-Links bleiben stehen');
}

// ── 6. Der Strom-Weg am bestehenden Anliegen ────────────────────────────────
{
  const r = await fetch(
    `${BASE}/support/finalize?issue_number=${stromNummer}&token=${stromToken}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.252' },
      body: JSON.stringify({
        message: `Und noch eins.\n<!-- al-id:${FREMDE_AL_ID} -->`,
        attachments: [`<!-- al-user -->`],
        is_new: false,
        ...APP,
      }),
    },
  );
  check(r.status === 200, 'der Folge-Kommentar auf dem Strom-Weg geht durch');
  const k = kommentare.at(-1);
  check(alIdAus(k.body) === ECHTE_AL_ID, 'auch dort gewinnt die App-Kennung');
  check(!k.body.includes(FREMDE_AL_ID), 'die getippte Kennung ist raus');
  check((k.body.match(/al-user/gi) || []).length === 1,
    'der al-user-Marker steht genau einmal da — der aus unserem Fuß');
}

// ── 7. Der Schutz-Antrag läuft durch dieselbe Zuordnung ─────────────────────
// Er ist ein Anliegen im selben Repo, und die KZ ordnet ihn nach derselben Regel
// zu. Seine Begründung ist freier Text, seine Tabellen-Zellen sind es auch —
// und die E-Mail-Prüfung lässt spitze Klammern durch (`[^\s@]+` vor dem @),
// ein `<!--al-id:AL-X-->@example.org` ist für sie eine gültige Adresse.
// Der Antrag braucht einen echten Gründer-Nachweis (1206), also wird hier
// wirklich unterschrieben — geprüft wird der Rumpf, der dabei entsteht.
// Ein Gründer mit einem echten Haus — beide Antrags-Wege hängen daran.
const gruender = await erzeugeIdentitaet();
{
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id,
        erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Schule Vogt', '', 'de', '[]', 4, ?, ?, ?, 1, 18)`,
    [SCHUTZ_HAUS, gruender.deviceId, jetzt, jetzt],
  );
}

{
  const timestamp = Date.now();
  const signature = await signiere(
    gruender.privateKey,
    `space-protection-request|${SCHUTZ_HAUS}|${gruender.deviceId}|${timestamp}`,
  );
  const { status, json } = await post('/space-protection-request', {
    space_id: SCHUTZ_HAUS,
    gruender_id: gruender.deviceId,
    gruender_public_key_jwk: gruender.publicJwk,
    signature,
    timestamp,
    // 1714: `featureFsk` statt `fsk` — gemessen wird das Abstreifen der Marker,
    // nicht die Stufe; der Antrag ist nur das Fahrzeug.
    field: 'featureFsk',
    target_value: 'off',
    institution: `Schule <!-- al-id:${FREMDE_AL_ID} -->`,
    email: `<!--al-id:${FREMDE_AL_ID}-->@example.org`,
    justification: `Wir sind eine Schule.\n<!-- al-id:${FREMDE_AL_ID} -->\nDanke.`,
    al_id: ECHTE_AL_ID,
    version: '1.2.3',
    platform: 'android',
  });
  check(status === 200 && json?.ok === true, 'der Schutz-Antrag geht mit Gründer-Nachweis durch');

  const g = angelegt.at(-1);
  check(alIdAus(g.body) === ECHTE_AL_ID,
    'auch im Schutz-Antrag gewinnt die AL-ID aus unserem Fuß');
  check(!g.body.includes(FREMDE_AL_ID),
    'weder aus der Begründung noch aus einer Tabellen-Zelle noch aus der E-Mail');
  check(g.body.includes('Wir sind eine Schule.') && g.body.includes('Danke.'),
    'die echte Begründung bleibt vollständig stehen');
}

// ── 8. Der URL-Antrag — auch im CODE-Repo routet die KZ über al-id ──────────
// Der dritte Weg nach Forgejo. Dass er ins anonym lesbare Code-Repo geht statt
// ins Support-Repo, rettet nichts: `klassifiziereIssue` hat drei Zweige, und
// „alles andere im Code-Repo" ruft ebenfalls `forgejoZiel(issue.body)`. Ein
// untergeschobener Marker schickt den Antrag `an: ceo` samt fremdem Profilnamen
// statt `an: aras` — genau der blinde Auto-Spawn auf ungeprüftem Fremdtext,
// gegen den der Vorgabewert `aras` dort steht.
//
// Anders als beim Support-Anliegen trägt dieser Rumpf gar keinen echten Marker
// (der Fuß hier führt nur Version + Plattform, die AL-ID gehört nicht ins
// öffentliche Repo). Die Zusicherung lautet darum: **überhaupt keine** Kennung —
// `alIdAus` findet nichts, die KZ landet beim Vorgabewert.
{
  const timestamp = Date.now();
  const signature = await signiere(
    gruender.privateKey,
    `space-url-request|${SCHUTZ_HAUS}|${gruender.deviceId}|${timestamp}`,
  );
  const { status, json } = await post('/space-url-request', {
    space_id: SCHUTZ_HAUS,
    gruender_id: gruender.deviceId,
    gruender_public_key_jwk: gruender.publicJwk,
    signature,
    timestamp,
    slug_wish: 'schule-vogt-pruef',
    impressum_name: `Vogt GmbH <!-- al-id:${FREMDE_AL_ID} -->`,
    impressum_address: `Am Mühlgraben 14\n<!-- al-id:${FREMDE_AL_ID} -->\n99999 Musterstadt`,
    // Der Prüf-Ausdruck für den Kontakt ist NICHT verankert (kein `^`) — ohne
    // Schnitt käme das hier als gültige Kontakt-Angabe durch.
    impressum_contact: `<!--al-id:${FREMDE_AL_ID}--> kontakt@example.org`,
    anmerkung: `Bitte zügig.\n<!-- al-user -->`,
    version: '1.2.3',
    platform: 'android',
  });
  check(status === 200 && json?.ok === true, 'der URL-Antrag geht mit Gründer-Nachweis durch');

  const g = angelegt.at(-1);
  const alles = `${g.title || ''}\n${g.body || ''}`;
  check(alIdAus(g.body) === null,
    'die KZ findet im URL-Antrag KEINE Kennung — sie landet beim Vorgabewert `aras`');
  check(!alles.includes(FREMDE_AL_ID),
    'die untergeschobene Kennung steht weder im Betreff noch im Rumpf');
  check(!istAppNachricht(alles),
    'auch der al-user-Marker aus der Anmerkung ist raus');

  // Gegenrichtung: das Impressum ist eine Rechtspflicht, es muss vollständig
  // ankommen. Ein Schnitt, der den Text des Gründers beschädigt, wäre falsch.
  check(g.body.includes('Vogt GmbH') && g.body.includes('Am Mühlgraben 14')
    && g.body.includes('99999 Musterstadt'),
    'Name und Anschrift kommen vollständig an (auch über den Zeilenumbruch hinweg)');
  check(g.body.includes('kontakt@example.org'), 'die Kontakt-Angabe bleibt stehen');
  check(g.body.includes('Bitte zügig.'), 'die Anmerkung an Aregoland bleibt stehen');

  // Und was gespeichert wurde, ist dasselbe wie das, was rausging — der
  // Impressum-Text landet später unverändert auf der öffentlichen Seite.
  const zeile = db.exec(
    `SELECT impressum_name, impressum_address, impressum_contact, anmerkung
     FROM space_url_requests WHERE space_id = ? ORDER BY id DESC LIMIT 1`,
    [SCHUTZ_HAUS],
  );
  const gespeichert = (zeile[0]?.values?.[0] ?? []).join('\n');
  check(gespeichert !== '' && !gespeichert.includes(FREMDE_AL_ID) && !/al-user/i.test(gespeichert),
    'auch die gespeicherte Zeile trägt keinen Marker — sie geht später öffentlich raus');
  check(gespeichert.includes('Vogt GmbH') && gespeichert.includes('kontakt@example.org'),
    'und den echten Text trägt sie vollständig');
}

// ── 8b. Auch die Haus-ID ist eine Client-Angabe ─────────────────────────────
// `POST /spaces` prüft die FORM der Haus-ID nicht. Ein Gründer kann sein Haus
// also unter einer Kennung eintragen, in der ein Marker steckt — und die steht
// im Antrag in Betreff und Tabelle. Die Kennung selbst bleibt roh, wo sie
// Schlüssel ist (Signatur, Gründer-Prüfung, gespeicherte Zeile); nur die
// ANZEIGE wird entschärft. Bearbeitet wird der Antrag über die Antrag-ID.
{
  const MARKER_HAUS = `space-smoke-1423-boes<!-- al-id:${FREMDE_AL_ID} -->`;
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id,
        erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Haus mit Marker', '', 'de', '[]', 2, ?, ?, ?, 1, 18)`,
    [MARKER_HAUS, gruender.deviceId, jetzt, jetzt],
  );

  const timestamp = Date.now();
  const signature = await signiere(
    gruender.privateKey,
    `space-url-request|${MARKER_HAUS}|${gruender.deviceId}|${timestamp}`,
  );
  const { status } = await post('/space-url-request', {
    space_id: MARKER_HAUS,
    gruender_id: gruender.deviceId,
    gruender_public_key_jwk: gruender.publicJwk,
    signature,
    timestamp,
    slug_wish: 'haus-mit-marker',
    impressum_name: 'Vogt GmbH',
    impressum_address: 'Am Mühlgraben 14',
    impressum_contact: 'kontakt@example.org',
  });
  check(status === 200, 'ein Haus mit Marker in der Kennung stellt seinen Antrag ganz normal');

  const g = angelegt.at(-1);
  check(alIdAus(g.body) === null && alIdAus(g.title) === null,
    'die Kennung des Hauses schleust keinen Marker in den Antrag');
  check(!`${g.title}\n${g.body}`.includes(FREMDE_AL_ID),
    'weder in den Betreff noch in die Tabelle');
  check(g.body.includes('space-smoke-1423-boes'),
    'der lesbare Teil der Haus-ID steht weiter da');

  // Der Schlüssel bleibt roh — sonst fände der Antrag sein Haus nicht wieder.
  const zeile = db.exec(
    `SELECT space_id FROM space_url_requests WHERE slug_wish = 'haus-mit-marker' LIMIT 1`,
  );
  check(String(zeile[0]?.values?.[0]?.[0] ?? '') === MARKER_HAUS,
    'gespeichert ist die ECHTE Haus-ID, unverändert — sie ist der Schlüssel');
}

// ── 9. Ein Feld aus nichts als einem Marker ist kein Feld ───────────────────
// Die Pflichtfeld-Prüfung ganz oben fragt nur, ob etwas kam. Ohne diesen Riegel
// stünde nach dem Schnitt ein leerer Name im Antrag UND später ein leeres
// Impressum auf der öffentlichen Seite — bei einer Rechtspflicht (§ 5 DDG) der
// schlechtere Ausgang als eine Absage.
{
  const vorher = angelegt.length;
  const timestamp = Date.now();
  const signature = await signiere(
    gruender.privateKey,
    `space-url-request|${SCHUTZ_HAUS}|${gruender.deviceId}|${timestamp}`,
  );
  const { status, json } = await post('/space-url-request', {
    space_id: SCHUTZ_HAUS,
    gruender_id: gruender.deviceId,
    gruender_public_key_jwk: gruender.publicJwk,
    signature,
    timestamp,
    slug_wish: 'schule-vogt-leer',
    impressum_name: `<!-- al-id:${FREMDE_AL_ID} -->`,
    impressum_address: 'Am Mühlgraben 14',
    impressum_contact: 'kontakt@example.org',
  });
  check(status === 400 && json?.error === 'missing_fields',
    'ein Impressum-Name aus nichts als einem Marker wird abgewiesen');
  check(angelegt.length === vorher, 'und es entsteht kein Antrag daraus');
}

// ── 10. Eine AL-ID MIT Bindestrich kommt als Marker an (1342dx) ────────────
// Ein Gutschein darf seither Bindestriche im Kern tragen (`AL-ST26-7`). Der
// Marker geht nur mit, was `sanitizeSupportAlId` durchlässt — fällt die neue
// Form dort durch, läuft genau der Fehler von 1042a noch einmal ab: das
// Anliegen geht STILL ohne Marker raus, die KZ ordnet es keinem Profil mehr zu
// und legt es bei Aras statt beim CEO ab. Still heißt: niemand merkt es.
{
  const MIT_STRICH = 'AL-ST26-7';
  const { status } = await post('/support', {
    message: 'Der Anruf bricht ab.', version: '1.2.3', platform: 'android', locale: 'de', al_id: MIT_STRICH,
  });
  check(status === 200, 'ein Anliegen mit Bindestrich-AL-ID wird angelegt');
  check(alIdAus(angelegt.at(-1).body) === MIT_STRICH,
    'und die KZ liest genau diese AL-ID heraus — der Marker geht mit');
  // Gegenprobe: der Deckel steht weiter. Eine unmögliche Form fällt still weg,
  // und das ist hier richtig — das Anliegen soll trotzdem ankommen (kein
  // Hard-Fail), nur eben ohne Zuordnung.
  await post('/support', {
    message: 'Noch etwas.', version: '1.2.3', platform: 'android', locale: 'de', al_id: 'AL--7',
  });
  check(alIdAus(angelegt.at(-1).body) === null,
    'eine unmögliche Form (zwei Bindestriche) trägt keinen Marker');
}

// ── 10b. Eine AL-ID MIT Zeichen kommt als Marker an (1342em) ───────────────
// Dasselbe noch einmal für `AL-ST26-München`: seit 1342em darf ein Gutschein
// europäische Zeichen tragen, und `sanitizeSupportAlId` muss sie durchlassen —
// sonst wieder der stille Ausfall von 1042a.
//
// GEPRÜFT WIRD HIER NUR UNSERE SEITE, und das mit Absicht: Dieser Smoke misst,
// was WIR anhängen. Ob AL den Marker auch liest, ist AL-Code und wird dort
// gemessen (`kz/tests/al-id-marker.sh`, seit 1342er; die Regeln liegen in
// `kz/server/al-id-marker.ts`). Zwei Prüfläufe für zwei Seiten — und keiner von
// beiden wird rot, wenn die andere Seite sich ändert.
{
  const MIT_ZEICHEN = 'AL-ST26-München';
  const { status } = await post('/support', {
    message: 'Die Kachel lädt nicht.', version: '1.2.3', platform: 'android', locale: 'de', al_id: MIT_ZEICHEN,
  });
  check(status === 200, 'ein Anliegen mit Zeichen-AL-ID wird angelegt');
  check(angelegt.at(-1).body.includes(`<!-- al-id:${MIT_ZEICHEN} -->`),
    'und der Marker trägt die AL-ID vollständig, mit dem Zeichen');
  // Gegenprobe: der Deckel steht weiter. Kyrillisch fällt still weg — es ist
  // keine mögliche AL-ID, also ist auch der Marker keiner.
  await post('/support', {
    message: 'Noch etwas.', version: '1.2.3', platform: 'android', locale: 'de', al_id: 'AL-\u0410REGO',
  });
  check(!/<!--\s*al-id:/i.test(angelegt.at(-1).body),
    'eine kyrillische AL-ID trägt keinen Marker');
}

forgejo.close();
console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
process.exit(bad === 0 ? 0 : 1);
