// Die Bausteine der Haus-Webseite (Deckblatt 1421, Entwurf A).
//
// Ein Gründer stellt in der App ein, was von seinem Haus unter
// `aregoland.eu/<kürzel>` im offenen Internet steht. Der Weg dorthin ist
// `POST /spaces/:id/site-block`, gelesen wird es über `GET /public-space/<slug>`.
//
// Was hier festgenagelt wird, und warum jede Zeile davon nötig ist:
//
//   1. OHNE NACHWEIS GEHT NICHTS HINAUS. Der Zwillings-Endpunkt des
//      Adress-Antrags steht bis heute ohne Gründer-Nachweis offen (Deckblatt
//      1422/1265) — genau der Fehler, der hier nicht wiederkommen darf. Geprüft
//      werden alle vier Türen: keine Signatur, falscher Absender, fremder
//      Schlüssel, alter Zeitstempel.
//   2. NUR BEKANNTE BAUSTEINE. Die Liste ist fest (kein Baukasten). Mitgeprüft
//      wird `__proto__` als Kennung: an einem Objekt-Lookup gäbe das eine
//      Funktion statt `undefined` und der Riegel griffe still daneben.
//   3. NUR BEKANNTE FELDER. Gespeichert wird eine frisch gebaute Struktur, nie
//      das entgegengenommene Objekt — ein eingeschmuggeltes Feld darf auf der
//      öffentlichen Seite nicht auftauchen. Ein Typ filtert zur Laufzeit nichts.
//   4. NICHTS IST VON ALLEIN AN (P16). Ein frisches Haus mit Adresse liefert
//      keinen einzigen Baustein, und ein ausgeschalteter wird nicht einmal
//      erwähnt — sonst verriete die Antwort, was es alles gäbe.
//   5. DAS IMPRESSUM IST PFLICHT UND ÄNDERBAR. Es lässt sich nicht abschalten
//      (§ 5 DDG), und es schlägt den Schnappschuss aus dem Adress-Antrag. Bis
//      1421 gab es nur den Schnappschuss und keinen Weg, ihn zu ändern — eine
//      Firma, die umzieht, konnte ihre Pflichtangabe nicht berichtigen.
//   6. DIE MITGLIEDER-ZAHL IST EINE ENTSCHEIDUNG. `show_member_count` ist ohne
//      den Kopf-Baustein falsch.
//   7. ZU LANG WIRD GEKAPPT, NICHT ABGEWIESEN — ein zu langer Absatz soll nicht
//      den ganzen Baustein kosten. Ein zu großer RUMPF bekommt dagegen 413 mit
//      JSON, nicht die stumme HTML-Seite von nginx.
//   8. DIESE WELLE IST ADDITIV. `space.member_count`, `news` und `channels`
//      stehen noch in der Antwort, weil der heutige `PublicSpace.tsx` sie liest
//      und Frontend und Signaling-Container nicht gleichzeitig hochgehen. Wer
//      sie wegnimmt, nimmt in DEMSELBEN Zug ihren Leser mit (1421j, P5). Der
//      Punkt steht hier, damit das Wegnehmen auffällt statt still zu passieren.
//   9. LEER GEHT NICHTS HINAUS (P16, Aufgabe 1435). Seit es ein Bearbeiten-Blatt
//      gibt, kann ein Gründer einen Baustein wirklich füllen — und damit auch
//      einen leeren einschalten. Ein eingeschalteter, aber leerer Baustein
//      stünde als leerer Abschnitt auf der Seite. Abgewiesen wird nur das
//      EINSCHALTEN; ausschalten und leeren muss immer gehen.
//  10. DER GRÜNDER SIEHT SEINEN GANZEN STAND (1435). `GET /public-space/<slug>`
//      erwähnt einen ausgeschalteten Baustein bewusst nicht einmal — und das
//      bleibt so. Der Gründer braucht darum eine zweite, signierte Tür
//      (`POST /spaces/:id/site-blocks`): ohne sie ginge sein Bearbeiten-Blatt
//      bei einem ausgeschalteten Baustein leer auf und der nächste
//      Speichern-Druck überschriebe stillschweigend, was dort liegt. Geprüft
//      werden dieselben vier Türen wie beim Schreiben.
//  12. „ZUR APP" UND „LINKS" (3312o). `app` ist ein reiner Schalter ohne Ziel
//      aus dem Haus; `links` nimmt nur `https:` — abgewiesen beim Schreiben,
//      herausgefiltert beim Lesen.
//  13. „ANGEBOT" TRÄGT EINE EIGENE ÜBERSCHRIFT (3312x) — neben der Liste,
//      gekappt wie jedes Feld, allein kein Inhalt.
//  14. „HAUS BEITRETEN" (3312ab): nur `https://app.aregoland.eu/?invite=<Kurzcode>`,
//      öffentlich nur mit allen drei Angaben.
//  15. „OBEN OFFEN" (3312az): `open` nur als Wahrheitswert und nur bei den
//      Bausteinen, die oben stehen können.
//  11. DIE UMSATZSTEUER-ANGABE IST EIN SATZ, KEINE NUMMER (1435). Die häufigste
//      wahre Angabe eines kleinen Hauses ist eine Verneinung
//      („Kleinunternehmer nach § 19 UStG …", 74 Zeichen). Mit der früheren
//      Grenze von 60 wäre genau sie mitten im Wort gekappt worden.
//
// Lauf: `node signaling-server/space-site-blocks.smoke.mjs`
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per Glob — er läuft automatisch mit, ohne Eintrag in einer Liste. Damit hält
// er jeden Deploy auf, wenn er umfällt; die Zahlen unten sind deshalb gemessen
// und nicht geschätzt.
//
// WIE VERLÄSSLICH ER IST (gemessen am 27.08.2026, 66 Zusicherungen):
//   * Gegen den heilen Stand: 3 von 3 Läufen grün, ~8 s — er wird nicht falsch
//     rot. (Stand 26.08.2026, 40 Zusicherungen: 5 von 5.)
//   * Gegen den kaputten Stand: 10 von 10 einzeln eingebauten Rückfällen
//     gefangen. Aus 1421, je 1 Lauf: Gründer-Prüfung entfernt,
//     Baustein-Allowlist entfernt, Feld-Filter entfernt, Kappen entfernt,
//     Aus-Filter im Render entfernt, Impressum-Pflicht entfernt. Aus 1435, je 3
//     Läufe und je 3 von 3 rot: `block_empty`-Riegel entfernt,
//     Gründer-Prüfung im Lesepfad entfernt, Lesepfad zeigt nur
//     Eingeschaltetes, `ustid` zurück auf 60 Zeichen.
//
// Der Feld-Filter rutschte im ersten Anlauf DURCH, und das ist die Lehre, die
// hier stehen bleiben soll: der Render saniert ein zweites Mal, also blieb die
// öffentliche Seite auch ohne den Schreib-Riegel sauber. Der Test mass die
// bequeme Stelle. Erst der zusätzliche Blick in die TABELLE fängt ihn.

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('space-site-blocks-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';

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

// ── Aufbau ───────────────────────────────────────────────────────────────────
// Echte Schlüssel, keine ausgedachten Kennungen: der Endpunkt ist
// gründer-signiert, eine erfundene Zeichenkette käme am Nachweis gar nicht
// vorbei — der Test würde dann das Falsche messen.
const gruender = await makeIdentity();
const fremder = await makeIdentity();
const HAUS = 'space-smoke-1421';
const SLUG = 'tischlerei-smoke';

function seedeHaus() {
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO public_spaces
       (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id,
        erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Tischlerei Vogt', 'Möbel nach Maß', 'de', '[]', 4, ?, ?, ?, 1, 18)`,
    [HAUS, gruender.id, jetzt, jetzt],
  );
  db.run(
    `INSERT OR REPLACE INTO public_space_urls
       (slug, space_id, request_id, granted_at, granted_by,
        impressum_name, impressum_address, impressum_contact)
     VALUES (?, ?, NULL, ?, 'admin', 'Tischlerei Vogt', 'Am Mühlgraben 14', '05624 / 91 44 08')`,
    [SLUG, HAUS, jetzt],
  );
}

/** Signiert wie der Client: derselbe kanonische String wie im Endpunkt. */
async function signiere({ blockId, enabled, payload, identity = gruender, timestamp = Date.now() }) {
  const payloadJson = JSON.stringify(payload);
  const flag = enabled ? 1 : 0;
  const canonical = `site-block|${HAUS}|${blockId}|${identity.id}|${timestamp}|${flag}|${payloadJson}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  return {
    block_id: blockId,
    enabled: !!enabled,
    payload_json: payloadJson,
    sender_id: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    public_key_jwk: identity.jwk,
  };
}

/** Signiert den Gründer-Lesepfad (1435) — eigener kanonischer String. */
async function signiereLesen({ identity = gruender, timestamp = Date.now() } = {}) {
  const canonical = `site-blocks-read|${HAUS}|${identity.id}|${timestamp}`;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  return {
    sender_id: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    public_key_jwk: identity.jwk,
  };
}

async function lies(body) {
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/site-blocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function setze(body) {
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/site-block`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function seite() {
  const r = await fetch(`${BASE}/public-space/${SLUG}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}

await waitForReady();
seedeHaus();

// ── 4. Nichts ist von allein an (P16) ────────────────────────────────────────
{
  const { status, json } = await seite();
  check(status === 200, 'frisches Haus mit Adresse: Seite antwortet');
  check(json?.site && Object.keys(json.site.blocks || {}).length === 0,
    'P16: kein einziger Baustein ist von allein an');
  check(json?.show_member_count === false,
    'P16: die Mitglieder-Zahl steht ohne Kopf-Baustein nicht auf der Seite');
}

// ── 1. Ohne Nachweis geht nichts hinaus ──────────────────────────────────────
{
  const echt = await signiere({ blockId: 'willkommen', enabled: true, payload: { heading: 'Hallo', text: 'Wir bauen Möbel.' } });

  const ohneSignatur = await setze({ ...echt, signature: undefined });
  check(ohneSignatur.status === 401, 'ohne Signatur: 401');

  const fremderAbsender = await setze({ ...echt, sender_id: fremder.id });
  check(fremderAbsender.status === 403, 'fremder Absender: 403 (nicht der Gründer)');

  // Fremd signiert, aber unter dem Namen des Gründers — das ist der Fall, den
  // eine reine Absender-Prüfung durchließe.
  const fremdSigniert = await signiere({ blockId: 'willkommen', enabled: true, payload: { heading: 'Hallo', text: 'x' }, identity: fremder });
  const untergeschoben = await setze({ ...fremdSigniert, sender_id: gruender.id });
  check(untergeschoben.status === 401, 'fremder Schlüssel unter dem Namen des Gründers: 401');

  const alt = await signiere({ blockId: 'willkommen', enabled: true, payload: { heading: 'Hallo', text: 'x' }, timestamp: Date.now() - 10 * 60 * 1000 });
  check((await setze(alt)).status === 401, 'zehn Minuten alter Zeitstempel: 401 (Replay)');

  const leer = await seite();
  check(Object.keys(leer.json?.site?.blocks || {}).length === 0,
    'nach vier abgewiesenen Versuchen steht immer noch nichts auf der Seite');
}

// ── 2. Nur bekannte Bausteine ────────────────────────────────────────────────
{
  const erfunden = await signiere({ blockId: 'preisliste', enabled: true, payload: { text: 'x' } });
  check((await setze(erfunden)).status === 400, 'erfundene Baustein-Kennung: 400');

  // Der Prototyp-Fall: an einem Objekt-Lookup läge hier eine Funktion statt
  // `undefined`, und `if (!SITE_BLOCKS[id])` wäre still falsch.
  const proto = await signiere({ blockId: '__proto__', enabled: true, payload: { text: 'x' } });
  check((await setze(proto)).status === 400, '__proto__ als Kennung: 400 (Prototyp-Falle)');

  const ctor = await signiere({ blockId: 'constructor', enabled: true, payload: { text: 'x' } });
  check((await setze(ctor)).status === 400, 'constructor als Kennung: 400');
}

// ── Der Regelweg ─────────────────────────────────────────────────────────────
{
  const gut = await signiere({
    blockId: 'willkommen', enabled: true,
    payload: { heading: 'Holz, das bleibt', text: 'Seit 1998 bauen wir Möbel nach Maß.' },
  });
  const antwort = await setze(gut);
  check(antwort.status === 200 && antwort.json?.enabled === true, 'gründer-signiert: der Baustein geht durch');

  const { json } = await seite();
  check(json?.site?.blocks?.willkommen?.heading === 'Holz, das bleibt', 'der Text steht auf der Seite');
  check(json.site.blocks.willkommen.text.startsWith('Seit 1998'), 'auch der Fließtext');
}

// ── 3. Nur bekannte Felder ───────────────────────────────────────────────────
{
  const geschmuggelt = await signiere({
    blockId: 'willkommen', enabled: true,
    payload: { heading: 'Titel', text: 'Text', script: '<script>alert(1)</script>', admin: true, member_count: 99 },
  });
  check((await setze(geschmuggelt)).status === 200, 'Fremdfeld bricht den Aufruf nicht ab');
  const { json } = await seite();
  const b = json?.site?.blocks?.willkommen || {};
  check(!('script' in b) && !('admin' in b) && !('member_count' in b),
    'eingeschmuggelte Felder stehen nicht auf der öffentlichen Seite');
  check(b.heading === 'Titel', 'die bekannten Felder kommen unversehrt an');

  // Und derselbe Nachweis eine Ebene tiefer, in der TABELLE. Ohne ihn misst
  // dieser Abschnitt nur den Lese-Riegel: der Render saniert noch einmal, also
  // bliebe die Seite auch dann sauber, wenn der Schreib-Riegel wegfiele — die
  // Mutations-Probe hat genau das gezeigt (5 von 6 gefangen, dieser eine nicht).
  // Was gar nicht erst gespeichert wird, kann auch ein späterer Umbau des
  // Lesepfads nicht mehr hinaustragen; das ist die eigentliche Zusicherung.
  const zeile = db.exec(
    `SELECT payload_json FROM public_space_site WHERE space_id = ? AND block_id = 'willkommen'`,
    [HAUS],
  );
  const gespeichert = zeile.length && zeile[0].values.length ? zeile[0].values[0][0] : '';
  check(!gespeichert.includes('script') && !gespeichert.includes('admin'),
    'und in der Tabelle liegt das Fremdfeld ebenfalls nicht (Schreib-Riegel)');
  check(gespeichert.includes('Titel'), 'der echte Inhalt liegt dort sehr wohl');
}

// ── 7. Zu lang wird gekappt, zu groß bekommt 413 ─────────────────────────────
{
  const langerText = 'A'.repeat(25_000);
  const gekappt = await signiere({ blockId: 'recht:datenschutz', enabled: true, payload: { text: langerText } });
  check((await setze(gekappt)).status === 200, '25.000 Zeichen Rechtstext: angenommen, nicht abgewiesen');
  const { json } = await seite();
  check(json?.site?.blocks?.['recht:datenschutz']?.text.length === 20_000,
    'auf 20.000 Zeichen gekappt — ein zu langer Absatz kostet nicht den ganzen Baustein');

  // Der Rumpf über der Grenze: JSON-Antwort mit Grund, nicht stumm. nginx davor
  // steht bewusst höher (1 MiB), damit genau diese Antwort in Produktion feuert.
  const riesig = await signiere({ blockId: 'recht:agb', enabled: true, payload: { text: 'B'.repeat(300_000) } });
  const zuGross = await setze(riesig);
  check(zuGross.status === 413, 'Rumpf über 256 KiB: 413');
  check(typeof zuGross.json?.max_bytes === 'number', '413 sagt die Grenze, statt stumm zu sein (P14)');
}

// ── Listen-Baustein: kappen und Leeres wegwerfen ─────────────────────────────
{
  const items = Array.from({ length: 20 }, (_, i) => ({ title: `Leistung ${i}`, text: 'x' }));
  items.push({ title: '', text: '' });
  const liste = await signiere({ blockId: 'angebot', enabled: true, payload: { items } });
  check((await setze(liste)).status === 200, 'Angebots-Liste angenommen');
  const { json } = await seite();
  check(json?.site?.blocks?.angebot?.items?.length === 12,
    '21 Einträge auf die erlaubten 12 gekappt');
  check(json.site.blocks.angebot.items.every((e) => e.title || e.text),
    'ein durchweg leerer Eintrag steht nicht als leere Karte auf der Seite');
}

// ── 4b. Ausschalten heißt: nicht einmal erwähnt ──────────────────────────────
{
  const aus = await signiere({ blockId: 'willkommen', enabled: false, payload: { heading: 'Titel', text: 'Text' } });
  check((await setze(aus)).status === 200, 'Baustein ausschalten: angenommen');
  const { json } = await seite();
  check(!('willkommen' in (json?.site?.blocks || {})),
    'der ausgeschaltete Baustein wird nicht einmal erwähnt');
  check('recht:datenschutz' in json.site.blocks, 'die anderen bleiben davon unberührt');
}

// ── 5. Impressum: Pflicht und änderbar ───────────────────────────────────────
{
  const vorher = await seite();
  check(vorher.json?.impressum?.name === 'Tischlerei Vogt',
    'ohne eigenen Baustein steht der Schnappschuss aus dem Adress-Antrag da');

  // Der Versuch, es abzuschalten, wird ABGEWIESEN — nicht still auf „an"
  // gedreht. Ein stiller Zwang gäbe ein 200 für etwas, das der Absender nicht
  // wollte (P16), und prüfte die Signatur gegen einen anderen Wert als den
  // unterschriebenen — die Absage hiesse dann „ungültige Signatur" und
  // verschleierte den Grund (P14).
  const abschalten = await signiere({
    blockId: 'impressum', enabled: false,
    payload: { name: 'Tischlerei Vogt GmbH', address: 'Neue Straße 3', contact: 'neu@example.org' },
  });
  const abgewiesen = await setze(abschalten);
  check(abgewiesen.status === 400 && abgewiesen.json?.error === 'impressum_required',
    'das Impressum abschalten: 400 mit Grund (§ 5 DDG), nicht stilles Umdeuten');
  check(abgewiesen.json?.error !== 'invalid_signature',
    'und die Absage nennt den echten Grund, nicht „ungültige Signatur"');

  const unveraendert = await seite();
  check(unveraendert.json?.impressum?.address === 'Am Mühlgraben 14',
    'der abgewiesene Versuch hat auch nichts geschrieben');

  // Der Regelweg: ändern mit `enabled: true`.
  const geaendert = await signiere({
    blockId: 'impressum', enabled: true,
    payload: { name: 'Tischlerei Vogt GmbH', address: 'Neue Straße 3', contact: 'neu@example.org' },
  });
  check((await setze(geaendert)).status === 200, 'Impressum ändern: angenommen');

  const nachher = await seite();
  check(nachher.json?.impressum?.address === 'Neue Straße 3',
    'die neue Anschrift schlägt den Schnappschuss — eine Firma kann umziehen');
  check(nachher.json?.site?.blocks?.impressum,
    'und das Impressum steht auch als Baustein in der Antwort');
}

// ── 6. Die Mitglieder-Zahl ist eine Entscheidung ─────────────────────────────
{
  const kopfAn = await signiere({ blockId: 'kopf', enabled: true, payload: {} });
  check((await setze(kopfAn)).status === 200, 'Kopf-Baustein einschalten: angenommen');
  const an = await seite();
  check(an.json?.show_member_count === true, 'mit Kopf-Baustein darf die Zahl dastehen');

  const kopfAus = await signiere({ blockId: 'kopf', enabled: false, payload: {} });
  await setze(kopfAus);
  const aus = await seite();
  check(aus.json?.show_member_count === false, 'ausgeschaltet wieder nicht — der Gründer entscheidet (S6)');
}

// ── 8. Der Umbau hat nichts zurückgelassen (P5) ──────────────────────────────
//
// Bis 1421j war diese Stelle das Gegenteil: sie hielt `space.member_count` und
// die Stub-Blöcke `news`/`channels` fest, weil der damalige Leser sie brauchte
// und Frontend und Signaling-Container beim Deploy nicht gleichzeitig hochgehen.
// Der Leser ist umgebaut, also gehen sie mit ihm — in DEMSELBEN Zug, nicht
// irgendwann. Genau dafür stand der Punkt hier.
{
  const { json } = await seite();
  check(!('news' in json) && !('channels' in json),
    'die Stub-Blöcke news/channels sind mit ihrem Leser gegangen');
  check(!('member_count' in (json.space || {})),
    'ohne Kopf-Baustein geht die Mitglieder-Zahl gar nicht erst hinaus');

  // Und mit Kopf-Baustein ist sie da — sonst wäre der Riegel nur ein
  // Weglassen und der Schalter ohne Wirkung.
  const kopfAn = await signiere({ blockId: 'kopf', enabled: true, payload: {} });
  await setze(kopfAn);
  const mitKopf = await seite();
  check(typeof mitKopf.json?.space?.member_count === 'number',
    'mit Kopf-Baustein steht sie in der Antwort');
  const kopfAus = await signiere({ blockId: 'kopf', enabled: false, payload: {} });
  await setze(kopfAus);
}

// ── Die Kennung am Datei-Siegel ist das HAUS ─────────────────────────────────
{
  const { json } = await seite();
  check('al_h_id' in (json.space || {}),
    'die Antwort trägt die AL-H-ID des Hauses — die Seite schreibt sie ans Siegel');
  check(json.space.al_h_id !== gruender.id,
    'und sie ist NICHT die Geräte-Kennung des Gründers (bis 1421 stand genau die dort)');
}

// ── 9. Leer geht nichts hinaus (P16, Aufgabe 1435) ──────────────────────────
//
// Bis 1435 konnte ein Gründer gar nichts eintragen — der Stift-Knopf in der
// App war tot. Mit dem Bearbeiten-Blatt wird die Frage scharf: ein
// eingeschalteter, aber leerer Baustein stünde als leerer Abschnitt auf der
// Seite. Abgewiesen wird nur das EINSCHALTEN; ausschalten und leeren muss immer
// gehen, ein Nutzer darf stets weniger veröffentlichen.
{
  const leerAn = await signiere({ blockId: 'kontakt', enabled: true, payload: { address: '', phone: '', email: '', hours: '' } });
  const abgewiesen = await setze(leerAn);
  check(abgewiesen.status === 400 && abgewiesen.json?.error === 'block_empty',
    'leerer Baustein einschalten: 400 mit Grund (P14), nicht stilles Umdeuten');

  const nurLeerzeichen = await signiere({ blockId: 'kontakt', enabled: true, payload: { address: '   \n  ', phone: '', email: '', hours: '' } });
  check((await setze(nurLeerzeichen)).json?.error === 'block_empty',
    'auch Leerzeichen und Zeilenumbrüche sind kein Inhalt');

  // Der Feld-Filter läuft VOR der Frage: ein eingeschmuggeltes Fremdfeld darf
  // einen leeren Baustein nicht „voll" machen.
  const geschmuggelt = await signiere({ blockId: 'kontakt', enabled: true, payload: { schmuggel: 'x' } });
  check((await setze(geschmuggelt)).json?.error === 'block_empty',
    'ein Fremdfeld macht den leeren Baustein nicht voll');

  const nachher = await seite();
  check(!('kontakt' in (nachher.json?.site?.blocks || {})),
    'nach drei abgewiesenen Versuchen steht der Baustein nicht auf der Seite');

  // Mit Inhalt geht derselbe Aufruf durch — sonst wäre der Riegel nur ein
  // Verbot und kein Riegel.
  const mitInhalt = await signiere({ blockId: 'kontakt', enabled: true, payload: { address: 'Am Mühlgraben 14', phone: '', email: '', hours: '' } });
  check((await setze(mitInhalt)).status === 200, 'mit einem einzigen gefüllten Feld geht er durch');

  // Und wieder leer speichern, während er LÄUFT: das ist Ausschalten, kein
  // Fehler. Die App schaltet dabei selbst auf aus (P16 — der sichere Zustand).
  const wiederLeer = await signiere({ blockId: 'kontakt', enabled: false, payload: {} });
  check((await setze(wiederLeer)).status === 200, 'leer AUSSCHALTEN geht immer — weniger veröffentlichen darf jeder');

  // Die Bausteine ohne eigenen Inhalt sind ausgenommen: sie schalten nur, was
  // im Haus schon freigegeben ist. „Leer" gibt es dort nicht.
  for (const id of ['termine', 'dateien']) {
    const an = await signiere({ blockId: id, enabled: true, payload: {} });
    check((await setze(an)).status === 200, `${id}: leer einschalten ist erlaubt — der Baustein trägt keinen eigenen Inhalt`);
    await setze(await signiere({ blockId: id, enabled: false, payload: {} }));
  }
}

// ── 10. Der Gründer sieht seinen GANZEN Stand (Aufgabe 1435) ─────────────────
//
// Die öffentliche Antwort erwähnt einen ausgeschalteten Baustein bewusst nicht
// einmal — und das bleibt so. Genau deshalb braucht der Gründer eine zweite,
// signierte Tür: ohne sie ginge sein Bearbeiten-Blatt bei einem
// ausgeschalteten Baustein LEER auf, und der nächste Speichern-Druck
// überschriebe stillschweigend, was dort liegt.
{
  // `willkommen` ist seit Abschnitt 4b aus, trägt aber Inhalt — genau der Fall.
  const oeffentlich = await seite();
  check(!('willkommen' in (oeffentlich.json?.site?.blocks || {})),
    'Vorbedingung: der Besucher sieht den ausgeschalteten Baustein nicht');

  const ohne = await lies({ ...(await signiereLesen()), signature: undefined });
  check(ohne.status === 401, 'Lesepfad ohne Signatur: 401');

  const fremdAbsender = await lies({ ...(await signiereLesen()), sender_id: fremder.id });
  check(fremdAbsender.status === 403, 'Lesepfad, fremder Absender: 403 (nicht der Gründer)');

  const fremdSigniert = await signiereLesen({ identity: fremder });
  const untergeschoben = await lies({ ...fremdSigniert, sender_id: gruender.id });
  check(untergeschoben.status === 401, 'Lesepfad, fremder Schlüssel unter dem Namen des Gründers: 401');

  const alt = await signiereLesen({ timestamp: Date.now() - 10 * 60 * 1000 });
  check((await lies(alt)).status === 401, 'Lesepfad, zehn Minuten alter Zeitstempel: 401 (Replay)');

  const eigen = await lies(await signiereLesen());
  check(eigen.status === 200 && eigen.json?.ok === true, 'gründer-signiert: der Lesepfad antwortet');
  const w = eigen.json?.blocks?.willkommen;
  check(w && w.enabled === false, 'der ausgeschaltete Baustein steht drin — mit seinem Schalter-Stand');
  check(w?.payload?.heading === 'Titel',
    'UND mit seinem Inhalt — sonst überschriebe das Bearbeiten-Blatt ihn blind');
  check(!('schmuggel' in (eigen.json?.blocks?.kontakt?.payload || {})),
    'auch der Lesepfad saniert: ein Fremdfeld kommt hier ebenso wenig heraus');
  check(eigen.json?.impressum_snapshot?.name === 'Tischlerei Vogt',
    'der Schnappschuss aus dem Adress-Antrag kommt mit — das Blatt füllt damit vor');
}

// ── 11. Die Umsatzsteuer-Angabe ist ein SATZ, keine Nummer (1435) ────────────
//
// Die häufigste wahre Angabe eines kleinen Hauses ist eine Verneinung. Mit den
// früheren 60 Zeichen wäre genau sie mitten im Wort gekappt worden — die
// Pflichtangabe hätte dann etwas anderes gesagt als gemeint.
{
  const SATZ = 'Kleinunternehmer nach § 19 UStG — keine Umsatzsteuer-Identifikationsnummer';
  check(SATZ.length > 60, 'Vorbedingung: der Satz ist länger als die alten 60 Zeichen');
  const mitSatz = await signiere({
    blockId: 'impressum', enabled: true,
    payload: { name: 'Tischlerei Vogt GmbH', address: 'Neue Straße 3', contact: 'neu@example.org', ustid: SATZ },
  });
  check((await setze(mitSatz)).status === 200, 'Impressum mit Umsatzsteuer-Satz: angenommen');
  const { json } = await seite();
  check(json?.impressum?.ustid === SATZ, 'und er steht ungekürzt auf der Seite');
}

// ── 12. „Zur App" und „Links" (3312o, card 0.1.102) ──────────────────────────
//
// `app` ist ein reiner Schalter: er darf leer an, und was ein Haus mitschickt,
// kommt nicht auf die Seite — sonst könnte ein Haus den Knopf woandershin
// zeigen lassen. `links` ist die einzige Stelle, an der eine Adresse ein Link
// wird: nur `https:`, ein ungültiger Link wird beim Schreiben ABGEWIESEN (nicht
// still weggelassen), und beim Lesen fällt ein ungültiger heraus.
{
  const app = await signiere({ blockId: 'app', enabled: true, payload: { url: 'https://boese.example' } });
  check((await setze(app)).status === 200, 'Zur App: leer einschaltbar wie Termine/Dateien');
  const nachApp = await seite();
  const appBlock = nachApp.json?.site?.blocks?.app;
  check(!!appBlock, 'Zur App steht in den Bausteinen der Seite');
  check(appBlock && !('url' in appBlock), 'Zur App: ein mitgeschicktes Ziel kommt nicht auf die Seite');

  const gut = await signiere({
    blockId: 'links', enabled: true,
    payload: { items: [{ title: 'Unser erstes Video', url: 'https://www.youtube.com/watch?v=abc' }, { title: '', url: '' }] },
  });
  check((await setze(gut)).status === 200, 'Links mit https-Adresse: angenommen');
  const nachLinks = await seite();
  const items = nachLinks.json?.site?.blocks?.links?.items ?? [];
  check(items.length === 1 && items[0].url === 'https://www.youtube.com/watch?v=abc' && items[0].title === 'Unser erstes Video',
    'der Link steht auf der Seite, der leere Eintrag nicht');

  for (const [url, warum] of [
    ['http://example.org', 'http statt https'],
    ['javascript:alert(1)', 'javascript:'],
    ['example.org', 'keine Adresse'],
    ['https://name:geheim@example.org', 'Zugangsdaten in der Adresse'],
  ]) {
    const r = await setze(await signiere({ blockId: 'links', enabled: true, payload: { items: [{ title: 'X', url }] } }));
    check(r.status === 400 && r.json?.error === 'link_invalid', `Links: ${warum} wird abgewiesen (link_invalid)`);
  }
  const ohneTitel = await setze(await signiere({ blockId: 'links', enabled: true, payload: { items: [{ title: '  ', url: 'https://example.org' }] } }));
  check(ohneTitel.status === 400 && ohneTitel.json?.error === 'link_invalid', 'Links: ein Link ohne Titel wird abgewiesen');
  const auchAus = await setze(await signiere({ blockId: 'links', enabled: false, payload: { items: [{ title: 'X', url: 'http://example.org' }] } }));
  check(auchAus.status === 400, 'Links: auch ausgeschaltet bleibt kein ungültiger Link liegen');
  const stehtNoch = await seite();
  check((stehtNoch.json?.site?.blocks?.links?.items ?? [])[0]?.url === 'https://www.youtube.com/watch?v=abc',
    'nach den Absagen steht der alte, gültige Link unverändert da');

  // Eine Zeile, die an der Prüfung vorbei in die Tabelle kam (alter Stand,
  // Handarbeit): beim Lesen fällt der ungültige Eintrag heraus.
  db.run(
    `UPDATE public_space_site SET payload_json = ? WHERE space_id = ? AND block_id = 'links'`,
    [JSON.stringify({ items: [{ title: 'Alt', url: 'javascript:alert(1)' }, { title: 'Gut', url: 'https://example.org/' }] }), HAUS],
  );
  const gelesen = (await seite()).json?.site?.blocks?.links?.items ?? [];
  check(gelesen.length === 1 && gelesen[0].title === 'Gut', 'Lesen: ein ungültiger Link aus der Tabelle geht nicht hinaus');
}

// ── 13. „Angebot" trägt eine eigene Überschrift (3312x) ──────────────────────
//
// Die Überschrift steht NEBEN der Liste. Sie kommt durch den Filter (sonst
// stünde auf der Seite weiter „Was wir machen"), sie wird gekappt wie jedes
// Feld, und sie allein ist kein Inhalt: ohne Eintrag geht nichts hinaus (P16).
{
  const mit = await signiere({
    blockId: 'angebot', enabled: true,
    payload: { heading: 'Das gibt es schon', items: [{ title: 'Chat und Anrufe', text: '' }] },
  });
  check((await setze(mit)).status === 200, 'Angebot mit eigener Überschrift: angenommen');
  const a = (await seite()).json?.site?.blocks?.angebot;
  check(a?.heading === 'Das gibt es schon' && a?.items?.length === 1, 'die Überschrift steht auf der Seite, neben dem Eintrag');

  const lang = await signiere({ blockId: 'angebot', enabled: true, payload: { heading: 'Ü'.repeat(300), items: [{ title: 'X' }] } });
  check((await setze(lang)).status === 200, 'zu lange Überschrift: gekappt, nicht abgewiesen');
  check((await seite()).json?.site?.blocks?.angebot?.heading?.length === 120, 'gekappt auf 120 Zeichen');

  const nurKopf = await signiere({ blockId: 'angebot', enabled: true, payload: { heading: 'Nur eine Überschrift', items: [] } });
  const r = await setze(nurKopf);
  check(r.status === 400 && r.json?.error === 'block_empty', 'eine Überschrift allein ist kein Inhalt (block_empty)');
}

// ── 14. „Haus beitreten" (3312ab) ────────────────────────────────────────────
//
// Der Baustein trägt eine Einladung — und nur die: `invite` nimmt allein
// `https://app.aregoland.eu/?invite=<Kurzcode>`. Alles andere wird abgewiesen
// (`invite_invalid`), sonst wäre er ein freier Link. Öffentlich steht er nur mit
// allen drei Angaben (`beitreten_incomplete`).
{
  const EINLADUNG = 'https://app.aregoland.eu/?invite=AB23CD';
  const gut = await signiere({ blockId: 'beitreten', enabled: true, payload: { heading: 'Deine Wünsche', text: 'So geht es:\n1. …', invite: EINLADUNG } });
  check((await setze(gut)).status === 200, 'Haus beitreten mit allen drei Angaben: angenommen');
  const b = (await seite()).json?.site?.blocks?.beitreten;
  check(b?.invite === EINLADUNG && b?.heading === 'Deine Wünsche', 'die Einladung steht auf der Seite');

  for (const [invite, warum] of [
    ['https://boese.example/?invite=AB23CD', 'fremde Adresse'],
    ['https://aregoland.de/?invite=AB23CD', 'nicht die App-Adresse'],
    ['https://app.aregoland.eu/?invite=AB23CD&x=1', 'Anhang hinter dem Code'],
    ['https://app.aregoland.eu/?invite=ABCDEFGHJKLMNPQRSTUVWXYZ23', 'langer Vor-Ort-Token eines Kinder-Hauses'],
    ['http://app.aregoland.eu/?invite=AB23CD', 'http statt https'],
  ]) {
    const r = await setze(await signiere({ blockId: 'beitreten', enabled: false, payload: { heading: 'X', text: 'Y', invite } }));
    check(r.status === 400 && r.json?.error === 'invite_invalid', `Haus beitreten: ${warum} wird abgewiesen (invite_invalid)`);
  }
  const ohneText = await setze(await signiere({ blockId: 'beitreten', enabled: true, payload: { heading: 'X', text: ' ', invite: EINLADUNG } }));
  check(ohneText.status === 400 && ohneText.json?.error === 'beitreten_incomplete', 'Haus beitreten ohne Text: nicht einschaltbar');
  const ausOhneLink = await setze(await signiere({ blockId: 'beitreten', enabled: false, payload: { heading: 'X', text: 'Y', invite: '' } }));
  check(ausOhneLink.status === 200, 'ausgeschaltet darf er unvollständig liegen');

  db.run(
    `INSERT OR REPLACE INTO public_space_site (space_id, block_id, enabled, payload_json, updated_at) VALUES (?, 'beitreten', 1, ?, ?)`,
    [HAUS, JSON.stringify({ heading: 'X', text: 'Y', invite: 'https://boese.example/' }), new Date().toISOString()],
  );
  const gelesen = (await seite()).json?.site?.blocks?.beitreten;
  check(gelesen && gelesen.invite === '', 'Lesen: eine fremde Adresse aus der Tabelle geht nicht hinaus');
}

// ── 15. „oben offen" je Baustein (3312az) ────────────────────────────────────
//
// Der Gründer wählt, welche Bausteine oben offen stehen. Das Feld kommt nur als
// Wahrheitswert durch und nur bei den Bausteinen, die oben stehen können — ein
// Impressum oder ein Rechtstext bekommt es nicht, ein Text statt `true` auch nicht.
{
  check((await setze(await signiere({ blockId: 'termine', enabled: true, payload: { open: true } }))).status === 200,
    'Termine „oben offen": angenommen (reiner Schalter mit open)');
  check((await setze(await signiere({ blockId: 'kontakt', enabled: true, payload: { email: 'a@example.org', open: false } }))).status === 200,
    'Kontakt „zugeklappt": angenommen');
  check((await setze(await signiere({ blockId: 'recht:agb', enabled: true, payload: { text: 'AGB', open: true } }))).status === 200,
    'AGB mit open: angenommen, aber …');
  check((await setze(await signiere({ blockId: 'news', enabled: true, payload: { items: [{ title: 'X', text: '', date: '' }], open: 'ja' } }))).status === 200,
    'Neuigkeiten mit open als Text: angenommen, aber …');
  const bl = (await seite()).json?.site?.blocks ?? {};
  check(bl.termine?.open === true, 'Termine trägt open: true auf der Seite');
  check(bl.kontakt?.open === false, 'Kontakt trägt open: false auf der Seite');
  check(!('open' in (bl['recht:agb'] ?? {})), '… ein Rechtstext bekommt kein open (er steht immer in „Rechtliches")');
  check(!('open' in (bl.news ?? {})), '… ein Text statt Wahrheitswert kommt nicht durch');
}

// ── Lösch-Kette: Inhalt überlebt sein Haus nicht ─────────────────────────────
{
  db.run(`DELETE FROM public_spaces WHERE space_id = ?`, [HAUS]);
  const nachLoeschung = await seite();
  check(nachLoeschung.status === 404, 'Haus weg: die Seite antwortet 404, nicht mit leerem Inhalt');
  seedeHaus();
}

console.log(`\n${ok} ok, ${bad} fehlgeschlagen`);
process.exit(bad === 0 ? 0 : 1);
