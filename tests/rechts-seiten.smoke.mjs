/**
 * Die beiden Pflicht-Seiten tragen ihre Angaben — Impressum (§ 5 DDG) und
 * Datenschutzerklärung (Art. 13 DSGVO). Deckblatt 1420, Card 6.10.
 *
 * Warum es diesen Lauf gibt: Bis 1420 stand an der Stelle des Verantwortlichen
 * ein Platzhalter („[Name und Anschrift werden vor dem öffentlichen Launch
 * ergänzt.]"), und ein Impressum gab es überhaupt nicht. Beides ist jetzt da —
 * und die Erklärung liegt in ZWEI unabhängigen Fassungen, die dasselbe sagen
 * müssen: die statische Datei für `aregoland.eu/datenschutz` und der Wortschatz
 * der App (`spaces.officialPrivacy*`). Wer nur eine anfasst, lässt die andere
 * falsch stehen, und das fällt niemandem auf.
 *
 * Der Deploy-Health-Check prüft, dass die Seiten LIVE ausgeliefert werden. Was
 * er nicht sieht, ist die App-Fassung — und dass nirgends wieder ein Platzhalter
 * steht. Genau das steht hier, und es läuft ohne Server und ohne Browser.
 *
 * Lauf: `npx tsx tests/rechts-seiten.smoke.mjs`
 */
import { readFileSync, readdirSync } from 'node:fs';

let ok = 0, gefallen = 0;
const pruefe = (bedingung, was) => {
  if (bedingung) { ok++; console.log(`✓ ${was}`); }
  else { gefallen++; console.log(`✗ ${was}`); }
};

/** Was in JEDER Fassung stehen muss. Anschrift aus 1342bx/1420l. */
const PFLICHT = ['Aras Wilkat', 'Lärchenweg 2', '51570 Windeck', 'Deutschland'];
/** Ein Platzhalter in eckigen Klammern, der auf „kommt später" hinweist. */
const PLATZHALTER = /\[[^\]]*(ergänzt|added|hinzugefügt|später|Launch)[^\]]*\]/i;

// ── Die statischen Seiten ────────────────────────────────────────────────────
for (const [datei, marke] of [
  ['public/impressum.html', 'Angaben gemäß § 5 DDG'],
  ['public/datenschutz.html', 'Verantwortlicher'],
]) {
  const text = readFileSync(datei, 'utf-8');
  pruefe(text.includes(marke), `${datei} trägt seine Überschrift („${marke}")`);
  for (const teil of PFLICHT) pruefe(text.includes(teil), `${datei} nennt „${teil}"`);
  pruefe(text.includes('info@aregoland.de'), `${datei} nennt die Kontakt-Adresse`);
  pruefe(!PLATZHALTER.test(text), `${datei} trägt keinen Platzhalter mehr`);
  // Ein Impressum, das Suchmaschinen nicht finden dürfen, erfüllt seinen Zweck
  // nicht — die Seite darf sich also nicht selbst auf noindex stellen.
  pruefe(!/noindex/i.test(text), `${datei} sperrt sich nicht vor Suchmaschinen aus`);
}

// ── Die App-Fassung: alle 27 Sprachen ────────────────────────────────────────
const ordner = 'src/i18n/locales';
const sprachen = readdirSync(ordner).filter((n) => n.endsWith('.json'));
pruefe(sprachen.length === 27, `27 Sprachdateien gefunden (${sprachen.length})`);

const ohneAnschrift = [], mitPlatzhalter = [], ohneKontakt = [], altSchluessel = [];
for (const name of sprachen) {
  const roh = readFileSync(`${ordner}/${name}`, 'utf-8');
  const s = JSON.parse(roh).spaces ?? {};
  // Eine Anschrift wird nicht übersetzt — sie muss in JEDER Sprache stehen.
  if (!PFLICHT.every((t) => (s.officialPrivacyS1P2 ?? '').includes(t))) ohneAnschrift.push(name);
  if (s.officialPrivacyS1P3Contact !== 'info@aregoland.de') ohneKontakt.push(name);
  if ('officialPrivacyS1P3Placeholder' in s) altSchluessel.push(name);
  // Der Platzhalter darf in KEINER Sprache stehenbleiben: eine Aussage, die weg
  // muss, gilt sofort für alle 27 (KZ Inhalt.md).
  //
  // Geprüft wird Wert für Wert, NICHT die Rohdatei: `[...]` steht in JSON auch
  // um jede Liste, und ein Muster über den Rohtext spannt dann vom
  // Listen-Anfang bis zur schließenden Klammer — die erste Fassung schlug
  // genau so bei `securityFaqItems` an, wo gar kein Platzhalter steht.
  const werte = [];
  (function sammle(o) {
    if (typeof o === 'string') werte.push(o);
    else if (Array.isArray(o)) o.forEach(sammle);
    else if (o && typeof o === 'object') Object.values(o).forEach(sammle);
  })(JSON.parse(roh));
  if (werte.some((w) => PLATZHALTER.test(w))) mitPlatzhalter.push(name);
}
pruefe(ohneAnschrift.length === 0, `Anschrift steht in allen 27 Sprachen${ohneAnschrift.length ? ' — fehlt in: ' + ohneAnschrift.join(', ') : ''}`);
pruefe(ohneKontakt.length === 0, `Kontakt-Adresse steht in allen 27 Sprachen${ohneKontakt.length ? ' — fehlt in: ' + ohneKontakt.join(', ') : ''}`);
pruefe(altSchluessel.length === 0, `der alte Platzhalter-Schlüssel ist überall weg${altSchluessel.length ? ' — noch da in: ' + altSchluessel.join(', ') : ''}`);
pruefe(mitPlatzhalter.length === 0, `kein Platzhalter mehr in den Sprachdateien${mitPlatzhalter.length ? ' — noch da in: ' + mitPlatzhalter.join(', ') : ''}`);

// ── The whole privacy text stands in every language (2786c) ─────────────────
// The consent at onboarding is given to THIS text, in the person's language.
// 2729bg added section 11 and the new hosting paragraph in de only, so in 26
// languages the build filled them in German: a person consented to a text
// they may not read. Every privacy key de.json carries must stand, non-empty,
// in every locale — and no locale may keep a privacy key de.json dropped
// (a removed statement goes in all 27 at once). The words after the link may
// be empty where a language ends the sentence with it (ru).
const dePrivacy = Object.keys(JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces)
  .filter((k) => k.startsWith('officialPrivacy'));
const component = readFileSync('src/app/components/PrivacyPolicy.tsx', 'utf-8');
const calledKeys = [...new Set(component.match(/officialPrivacy\w+/g) ?? [])];
const notInDe = calledKeys.filter((k) => !dePrivacy.includes(k));
pruefe(notInDe.length === 0, `every privacy key PrivacyPolicy.tsx calls stands in de.json${notInDe.length ? ' — missing: ' + notInDe.join(', ') : ''}`);
const gaps = [], stale = [];
for (const name of sprachen) {
  const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
  const missing = dePrivacy.filter((k) => typeof s[k] !== 'string' || (!s[k].trim() && k !== 'officialPrivacyS9P1Post'));
  if (missing.length) gaps.push(`${name}: ${missing.join(', ')}`);
  const extra = Object.keys(s).filter((k) => k.startsWith('officialPrivacy') && !dePrivacy.includes(k));
  if (extra.length) stale.push(`${name}: ${extra.join(', ')}`);
}
pruefe(gaps.length === 0, `all ${dePrivacy.length} privacy keys stand in all 27 languages${gaps.length ? ' — missing in ' + gaps.join('; ') : ''}`);
pruefe(stale.length === 0, `no language keeps a privacy key de.json dropped${stale.length ? ' — ' + stale.join('; ') : ''}`);

// ── Section 11 names the support model (3395) ───────────────────────────────
// Until 3395 section 11 said the support AI ran on our own computer, read only
// the text and never the attachments — while every request went to Claude
// (Anthropic, USA) with its images and diagnostics. Both versions now name it,
// in every language, and the dropped claims stand nowhere.
const ohneAnbieter = [];
for (const name of sprachen) {
  const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
  if (!['Claude', 'Anthropic PBC'].every((t) => (s.officialPrivacyS11P4 ?? '').includes(t)) || !(s.officialPrivacyS11P4c ?? '').includes('Claude')) ohneAnbieter.push(name);
}
pruefe(ohneAnbieter.length === 0, `§11 names Claude/Anthropic PBC and keeps reports from it in all 27 languages${ohneAnbieter.length ? ' — not in: ' + ohneAnbieter.join(', ') : ''}`);
{
  const html = readFileSync('public/datenschutz.html', 'utf-8').replace(/\s+/g, ' ');
  const de = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces;
  for (const k of ['officialPrivacyS11P4', 'officialPrivacyS11P4c']) pruefe(html.includes(de[k]), `datenschutz.html carries ${k} word for word`);
  const weg = ['eigenen Rechner von Aregoland', 'kein externer KI-Anbieter', 'nicht deine Anhänge', 'Deine Anhänge sieht nur unser Team'];
  pruefe(weg.every((w) => !html.includes(w) && !de.officialPrivacyS11P4.includes(w)), '§11 no longer says „own computer", „no external AI provider" or „not your attachments"');
}

// ── Und beide Fassungen müssen dieselbe Anschrift tragen ─────────────────────
const statisch = readFileSync('public/datenschutz.html', 'utf-8');
const appFassung = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces.officialPrivacyS1P2;
pruefe(
  appFassung.split('\n').every((zeile) => statisch.includes(zeile.trim())),
  'App-Fassung und statische Seite nennen dieselbe Anschrift',
);

console.log(`\n${ok} ok, ${gefallen} fehlgeschlagen`);
if (gefallen) { console.log('ROT'); process.exit(1); }
console.log('ALLE CHECKS BESTANDEN ✓');
