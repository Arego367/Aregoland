// Korrektheits-Regression Aufgabe 1718 — die Nutzungsbedingungen (DSA Art. 14).
//
// Sie stehen an zwei Stellen: in der Hilfe der App (`TermsOfService.tsx`) und
// öffentlich unter `aregoland.eu/nutzungsbedingungen`. Beide lesen denselben
// Aufbau (`src/app/lib/terms-of-service.ts`) und dieselben deutschen Texte
// (`spaces.officialTerms*`) — die öffentliche Seite wird beim Bauen erzeugt
// (`scripts/nutzungsbedingungen-seite.ts`), nicht getippt.
//
// WAS HIER STILL KAPUTTGEHEN KANN:
//
//   * Ein Schlüssel im Aufbau fehlt in `de.json` → in der App stünde der rohe
//     Schlüsselname, der Bau der Seite würfe erst beim nächsten Deploy.
//   * Ein neuer Absatz steht in `de.json`, aber nicht im Aufbau → er ist in
//     KEINER der beiden Fassungen zu sehen, und niemand merkt es.
//   * Eine Auszeichnung, die die Seite nicht kennt → `<i>` oder `{{name}}`
//     stünde wörtlich da.
//   * Der `location =`-Block fällt weg → „Diese Seite existiert nicht" mit
//     HTTP 200, wie beim Impressum bis 1420.
//   * Das Kürzel ist nicht gesperrt → ein Haus bekäme eine tote Adresse.
//
// Lauf: npx tsx tests/nutzungsbedingungen-seite.smoke.mjs
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { SEITEN_PFAD, QUELL_DATEI, seiteBauen, zeileFormatieren } from '../scripts/nutzungsbedingungen-seite.ts';
import {
  TERMS_SECTIONS, TERMS_NOTICE_LABEL_KEY, TERMS_NOTICE_TEXT_KEY, TERMS_DATE_KEY,
  TERMS_ADDRESS_KEY, TERMS_EMAIL_KEY,
} from '../src/app/lib/terms-of-service.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repo = resolve(__dirname, '..');
const lies = (p) => readFileSync(resolve(repo, p), 'utf-8');

let failed = false;
function ok(bedingung, label) {
  if (bedingung) { console.log(`  ok: ${label}`); return; }
  console.error(`  FAIL: ${label}`);
  failed = true;
}
function wirft(fn, label) {
  let geworfen = false;
  try { fn(); } catch { geworfen = true; }
  ok(geworfen, label);
}

try {
  const deRoh = lies(QUELL_DATEI);
  const de = JSON.parse(deRoh);
  const hole = (k) => k.split('.').reduce((n, t) => n?.[t], de);

  // ── 1) Aufbau und Texte decken sich — in beide Richtungen. ────────────────
  console.log('1) Aufbau ↔ de.json');
  const genutzt = [TERMS_NOTICE_LABEL_KEY, TERMS_NOTICE_TEXT_KEY, TERMS_DATE_KEY, TERMS_ADDRESS_KEY, TERMS_EMAIL_KEY];
  for (const s of TERMS_SECTIONS) {
    genutzt.push(s.titleKey);
    for (const b of s.blocks) {
      if (b.kind === 'ul') genutzt.push(...b.keys);
      else if (b.kind === 'contact') genutzt.push(b.labelKey);
      else genutzt.push(b.key);
    }
  }
  const fehlend = genutzt.filter((k) => typeof hole(k) !== 'string' || !hole(k).trim());
  ok(fehlend.length === 0, `1 jeder Schlüssel des Aufbaus steht in de.json${fehlend.length ? ' — fehlt: ' + fehlend.join(', ') : ''}`);
  const verwaist = Object.keys(de.spaces).filter((k) => k.startsWith('officialTerms'))
    .map((k) => `spaces.${k}`).filter((k) => !genutzt.includes(k));
  ok(verwaist.length === 0, `1 kein Text in de.json, den keine Fassung zeigt${verwaist.length ? ' — verwaist: ' + verwaist.join(', ') : ''}`);
  ok(TERMS_SECTIONS.length === 11, `1 elf Abschnitte (${TERMS_SECTIONS.length})`);
  ok(TERMS_SECTIONS.every((s, i) => hole(s.titleKey).startsWith(`${i + 1}. `)),
    '1 die Nummer im Titel passt zur Reihenfolge');
  ok(typeof de.help?.terms === 'string', '1 der Hilfe-Eintrag help.terms steht da');

  // ── 2) Die Seite trägt den Text. ──────────────────────────────────────────
  console.log('2) Inhalt');
  const seite = seiteBauen(deRoh);
  for (const [nadel, was] of [
    ['Wann wir dir etwas wegnehmen', 'die Einschränkungs-Gründe (Art. 14 Abs. 1)'],
    ['Lärchenweg 2', 'die Anschrift der Kontaktstelle'],
    ['mailto:info@aregoland.de', 'die Kontakt-Adresse als Verweis'],
    ['Deutsch</strong> und <strong>Englisch', 'die Sprachen der Kontaktstelle'],
    ['noch in Entwicklung', 'die Entwicklungsphase'],
  ]) ok(seite.includes(nadel), `2 die Seite nennt ${was}`);
  // Jeder Absatz aus de.json kommt an — gemessen am Text OHNE Auszeichnung.
  const ohneMarkup = (t) => t.replace(/<\/?b>/g, '').replace(/\{\{email\}\}/g, 'info@aregoland.de');
  const seitenText = seite.replace(/<[^>]+>/g, '');
  const nichtDa = genutzt.filter((k) => k !== TERMS_ADDRESS_KEY)
    .filter((k) => !seitenText.includes(ohneMarkup(hole(k))));
  ok(nichtDa.length === 0, `2 jeder Text steht wörtlich auf der Seite${nichtDa.length ? ' — fehlt: ' + nichtDa.join(', ') : ''}`);

  // ── 3) Auszeichnung. ──────────────────────────────────────────────────────
  console.log('3) Auszeichnung');
  const rumpf = seite.slice(seite.indexOf('<main'));
  ok(!/&lt;\/?b&gt;|<b>|\{\{/.test(rumpf), '3 kein rohes <b> und kein {{…}} im Rumpf');
  ok(rumpf.includes('<strong>') && rumpf.includes('<ul>') && rumpf.includes('<h3>'), '3 fett, Listen, Zwischen-Überschriften');
  wirft(() => zeileFormatieren('Ein <i>kursives</i> Wort', 'x@y'), '3 eine unbekannte Auszeichnung wirft');
  wirft(() => zeileFormatieren('Hallo {{name}}', 'x@y'), '3 ein unbekannter Platzhalter wirft');
  ok(zeileFormatieren('Ein <b>fettes</b> Wort an {{email}}', 'x@y') === 'Ein <strong>fettes</strong> Wort an x@y',
    '3 Bekanntes geht durch (Gegenprobe)');
  wirft(() => zeileFormatieren('<script>alert(1)</script>', 'x@y'), '3 <script> wird nicht Markup');
  const kaputt = JSON.parse(deRoh);
  delete kaputt.spaces.officialTermsS5P1;
  wirft(() => seiteBauen(JSON.stringify(kaputt)), '3 ein fehlender Text wirft, statt ein Loch zu lassen');

  // ── 4) nginx liefert den Pfad aus — Hauptseite und Haus-Adressen. ─────────
  console.log('4) nginx');
  for (const datei of ['deploy/nginx/aregoland.conf', 'deploy/space-domains/seite.conf.vorlage']) {
    const conf = lies(datei);
    ok(conf.includes(`location = /${SEITEN_PFAD} {`) && conf.includes(`location = /${SEITEN_PFAD}/ {`),
      `4 ${datei}: location mit und ohne Schrägstrich`);
    ok(conf.includes(`try_files /${SEITEN_PFAD}.html =404`), `4 ${datei}: try_files auf die erzeugte Datei`);
  }

  // ── 5) Das Kürzel ist als Haus-Adresse gesperrt. ──────────────────────────
  console.log('5) Haus-Kürzel gesperrt');
  const server = lies('signaling-server/server.js');
  for (const liste of ['RESERVED_URL_SLUGS', 'SHADOWED_URL_SLUGS']) {
    const ab = server.slice(server.indexOf(`const ${liste}`));
    ok(ab.slice(0, ab.indexOf(']);')).includes(`'${SEITEN_PFAD}'`), `5 in ${liste}`);
  }

  // ── 6) Der Bau legt die Seite ab, und die Haus-Seiten verweisen darauf. ───
  console.log('6) Bau und Verweis');
  const vite = lies('vite.config.ts');
  const listeAb = vite.indexOf('\n  plugins: [');
  const liste = vite.slice(listeAb, vite.indexOf('\n  ],', listeAb));
  ok(liste.includes('nutzungsbedingungenSeitePlugin()'), '6 das Plugin ist registriert');
  ok(liste.indexOf('nutzungsbedingungenSeitePlugin()') < liste.indexOf('oeffentlicheSeiteDevPlugin()'),
    '6 und steht VOR oeffentlicheSeiteDevPlugin');
  ok(lies('src/app/components/PublicSpace.tsx').includes(`href: '/${SEITEN_PFAD}'`),
    '6 die öffentliche Haus-Seite verweist auf die Bedingungen');
} catch (e) {
  console.error('FAIL (Ausnahme):', e.message);
  failed = true;
}

console.log(failed ? '\nROT' : '\nALL PASS');
process.exit(failed ? 1 : 0);
