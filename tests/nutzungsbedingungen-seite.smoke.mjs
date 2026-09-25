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
//
// WHAT THE SEAMS MEASURE (2373b). Sections 4-6 used to match raw file text, so
// a commented-out plugin line or slug entry, or one broken nginx block next to
// an intact one, kept them green (1352h). Now:
//   * 4 nginx: both configs are read the way nginx reads them (`#` comments
//     gone, blocks parsed); EACH of the two `location =` blocks must sit in
//     the HTTPS server block and carry its own `try_files`.
//   * 5 slugs: the two sets are EVALUATED from server.js, and the admin-path
//     check `urlSlugSperre` is cut out and driven with them.
//   * 6 build: the real `vite.config.ts` is imported; the plugin must be in
//     its plugin array before the public-page dev plugin, and its
//     `closeBundle` must really write the page into an output folder.
// Measured mutants (2373b, each red twice): `// nutzungsbedingungenSeitePlugin(),`
// -> 6; the SHADOWED_URL_SLUGS line `'al-id-regeln', 'nutzungsbedingungen',`
// commented -> 5; `// 'nutzungsbedingungen',` in RESERVED_URL_SLUGS -> 5;
// only the first nginx block's `try_files` bent to another file -> 4.
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ts, parse, code, cut, drive } from './harness/source-reader.mjs';
import { fileURLToPath } from 'url';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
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
// Reads an nginx config the way nginx does: `#` up to the end of the line is a
// comment (outside quotes), `{` / `}` open and close a block, `;` ends a
// directive. Returns the top block: { kopf: [], direktiven: [[…words]], kinder: [block] }.
// Local to this test (2373b); the shared reader only knows TS/JS.
function nginxLesen(text) {
  const tokens = [];
  let wort = '';
  const schiebe = () => { if (wort) { tokens.push(wort); wort = ''; } };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const ende = text.indexOf(c, i + 1);
      wort += text.slice(i + 1, ende);
      i = ende;
    } else if (c === '#') {
      schiebe();
      while (i < text.length && text[i] !== '\n') i++;
    } else if (/\s/.test(c)) schiebe();
    else if (c === '{' || c === '}' || c === ';') { schiebe(); tokens.push(c); }
    else wort += c;
  }
  schiebe();
  const wurzel = { kopf: [], direktiven: [], kinder: [] };
  const stapel = [wurzel];
  let satz = [];
  for (const tok of tokens) {
    const oben = stapel[stapel.length - 1];
    if (tok === ';') { oben.direktiven.push(satz); satz = []; }
    else if (tok === '{') { const b = { kopf: satz, direktiven: [], kinder: [] }; oben.kinder.push(b); stapel.push(b); satz = []; }
    else if (tok === '}') { stapel.pop(); satz = []; }
    else satz.push(tok);
  }
  return wurzel;
}
// The HTTPS server block that serves `host` (by its server_name).
const nginxServer = (wurzel, host) => wurzel.kinder.find((b) => b.kopf[0] === 'server'
  && b.direktiven.some((d) => d[0] === 'listen' && d.includes('ssl'))
  && b.direktiven.some((d) => d[0] === 'server_name' && d.includes(host)));
// The exact-match location `= <pfad>` directly inside `block`.
const nginxOrt = (block, pfad) => block?.kinder.find((b) => b.kopf.join(' ') === `location = ${pfad}`);
const hatDirektive = (block, ...woerter) => !!block?.direktiven.some((d) => d.join(' ') === woerter.join(' '));

// The value of a top-level `const NAME = <expression>` in a file, evaluated on
// its own (a `new Set([...])` or a regex literal). Local stand-in for the
// reader's `topConst`, which returns the `"use strict"` prologue the
// transpiler puts in front instead of the value (2373b).
function konstante(path, name) {
  const sf = parse(path);
  for (const s of sf.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) {
      if (d.name.getText(sf) !== name || !d.initializer) continue;
      const js = ts.transpileModule(`(${d.initializer.getText(sf)})`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText.replace(/^"use strict";\s*/, '').replace(/^export \{\};\s*/m, '').replace(/;\s*$/, '');
      return new Function(`return ${js}`)();
    }
  }
  throw new Error(`no top-level const ${name} in ${path}`);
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
  warnPoint(fehlend.length === 0, `1 jeder Schlüssel des Aufbaus steht in de.json${fehlend.length ? ' — fehlt: ' + fehlend.join(', ') : ''}`);
  const verwaist = Object.keys(de.spaces).filter((k) => k.startsWith('officialTerms'))
    .map((k) => `spaces.${k}`).filter((k) => !genutzt.includes(k));
  warnPoint(verwaist.length === 0, `1 kein Text in de.json, den keine Fassung zeigt${verwaist.length ? ' — verwaist: ' + verwaist.join(', ') : ''}`);
  ok(TERMS_SECTIONS.length === 11, `1 elf Abschnitte (${TERMS_SECTIONS.length})`);
  warnPoint(TERMS_SECTIONS.every((s, i) => hole(s.titleKey).startsWith(`${i + 1}. `)),
    '1 die Nummer im Titel passt zur Reihenfolge');
  warnPoint(typeof de.help?.terms === 'string', '1 der Hilfe-Eintrag help.terms steht da');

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
  // Read as nginx reads it: a `#`-commented line is gone, and EACH of the two
  // blocks is asked on its own (one intact block no longer covers a broken one).
  for (const [datei, host] of [['deploy/nginx/aregoland.conf', 'aregoland.eu'], ['deploy/space-domains/seite.conf.vorlage', '__DOMAIN__']]) {
    const server = nginxServer(nginxLesen(lies(datei)), host);
    warnPoint(!!server, `4 ${datei}: the HTTPS server block of ${host} is found`);
    for (const pfad of [`/${SEITEN_PFAD}`, `/${SEITEN_PFAD}/`]) {
      const ort = nginxOrt(server, pfad);
      warnPoint(!!ort, `4 ${datei}: location = ${pfad} in that server block`);
      warnPoint(hatDirektive(ort, 'try_files', `/${SEITEN_PFAD}.html`, '=404'),
        `4 ${datei}: location = ${pfad} has try_files on the generated file`);
    }
  }

  // ── 5) The slug is locked as a house address. ─────────────────────────────
  // The sets are EVALUATED from server.js (a commented-out entry is not in
  // them); the admin path's check is driven with them.
  console.log('5) House slug locked');
  const SERVER = 'signaling-server/server.js';
  const SHADOWED = konstante(SERVER, 'SHADOWED_URL_SLUGS');
  for (const [liste, menge] of [['RESERVED_URL_SLUGS', konstante(SERVER, 'RESERVED_URL_SLUGS')], ['SHADOWED_URL_SLUGS', SHADOWED]]) {
    warnPoint(menge instanceof Set && menge.has(SEITEN_PFAD), `5 in ${liste} (evaluated set)`);
  }
  const sperre = drive(cut(SERVER, 'urlSlugSperre').text, {
    SLUG_FORMAT_RE: konstante(SERVER, 'SLUG_FORMAT_RE'),
    SHADOWED_URL_SLUGS: SHADOWED,
  }, { strict: true }).value;
  ok(sperre(SEITEN_PFAD) === 'reserved', `5 the admin path refuses '${SEITEN_PFAD}' (urlSlugSperre -> reserved)`);
  ok(sperre('mein-haus-42') === null, '5 counter-probe: a free slug passes urlSlugSperre');

  // ── 6) The build writes the page, and the house pages link to it. ─────────
  // The real vite.config.ts, not its text (no `globalThis.__dirname`: see
  // tests/i18n-lazy-locales.smoke.mjs).
  console.log('6) Build and link');
  const konfig = await (await import('../vite.config.ts')).default({ command: 'build', mode: 'production' });
  const plugins = konfig.plugins.flat(3).filter(Boolean);
  const namen = plugins.map((p) => p.name);
  const hier = namen.indexOf('aregoland-nutzungsbedingungen-seite');
  warnPoint(namen.includes('aregoland-public-page-dev'), '6 counter-probe: the plugin array of vite.config.ts is read');
  ok(hier !== -1, '6 the plugin is registered in vite.config.ts');
  warnPoint(hier !== -1 && hier < namen.indexOf('aregoland-public-page-dev'), '6 and stands BEFORE oeffentlicheSeiteDevPlugin');
  if (hier !== -1) {
    const ziel = mkdtempSync(join(tmpdir(), 'nutzungsbedingungen-'));
    try {
      plugins[hier].configResolved({ root: ziel, build: { outDir: 'dist' } });
      await plugins[hier].closeBundle();
      const datei = join(ziel, 'dist', `${SEITEN_PFAD}.html`);
      ok(existsSync(datei) && readFileSync(datei, 'utf-8') === seite,
        `6 closeBundle writes ${SEITEN_PFAD}.html with the generated page`);
    } finally {
      rmSync(ziel, { recursive: true, force: true });
    }
  }
  warnPoint(code('src/app/components/PublicSpace.tsx').includes(`href: '/${SEITEN_PFAD}'`),
    '6 the public house page links to the terms (comments stripped)');
} catch (e) {
  console.error('FAIL (Ausnahme):', e.message);
  failed = true;
}

console.log(failed ? '\nROT' : '\nALL PASS');
process.exit(failed ? 1 : 0);
