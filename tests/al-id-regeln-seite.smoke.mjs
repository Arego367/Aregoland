// Korrektheits-Regression Aufgabe 1342fb — die oeffentliche Seite `/al-id-regeln`.
//
// Worum es geht: Bei Startnext steht unter jedem der fuenf Dankeschoens ein Link
// auf „was darf ich mir als AL-ID nehmen". Wer dort klickt, hat noch kein Konto
// und keine App — die Hilfe IN der App (BedienungTab) erreicht ihn nicht, sie
// haengt an einem Konto und filtert zusaetzlich nach FSK-Stufe. Also gibt es
// diese eine Seite ohne Anmeldung.
//
// Sie ist ERZEUGT, nicht abgelegt: der Rumpf entsteht beim Bauen aus
// `public/bedienung/2 Mein Konto Bedienung.md`, Abschnitt „Deine AL-ID
// aussuchen". Damit kann sie nicht wegdriften — es gibt keinen zweiten Text,
// den jemand mitpflegen muesste.
//
// WAS HIER STILL KAPUTTGEHEN KANN, und darum steht der Lauf im Gate:
//
//   * Der Abschnitt wird in der Bedienung umbenannt → die Seite waere LEER.
//     Der Bau wirft dann zwar, aber nur, wenn ihn jemand ausloest; der Lauf
//     merkt es sofort.
//   * Der `location =`-Block in nginx faellt weg → der Pfad faellt in den
//     Kuerzel-Rueckfall, und der Kaeufer liest „Diese Seite existiert nicht" —
//     mit HTTP 200. Genau dieser Fehler lag beim Impressum jahrelang da (1420).
//   * Das Kuerzel ist nicht gesperrt → jemand beantragt ein Haus `al-id-regeln`
//     und bekommt eine Adresse, die seine Seite nie ausliefert.
//
// Run: npx tsx tests/al-id-regeln-seite.smoke.mjs
//
// WHERE IT RUNS: in the deploy gate, phase 1 (its own entry in
// `tests/core-flows-gate.sh`). No network, no database. About three seconds,
// most of it the import of `vite.config.ts`.
//
// WHAT THE SEAMS MEASURE (2373b). Sections 6-8 used to match raw file text, so
// a commented-out slug entry or plugin line kept them green (1352h). Now:
//   * 6 nginx: the config is read the way nginx reads it (`#` comments gone,
//     blocks parsed); each of the two `location =` blocks must sit in the
//     server block of aregoland.eu and carry its own `try_files`.
//   * 7 slugs: the two sets are EVALUATED from server.js, the
//     admin-path check `urlSlugSperre` is cut out and driven, and the two
//     self-service checks `RESERVED_URL_SLUGS.has(…)` must be live guards.
//   * 8 build: the real `vite.config.ts` is imported, the plugin must be in
//     its plugin array before the public-page dev plugin, and its
//     `closeBundle` must really write the page into an output folder.
// Measured mutants (2373b, each red twice): `// 'al-id-regeln',` in
// RESERVED_URL_SLUGS -> 7; the same in SHADOWED_URL_SLUGS -> 7 (set and
// urlSlugSperre); `false &&` in urlSlugSperre or in a self-service
// `RESERVED_URL_SLUGS.has` guard -> 7; `// alIdRegelnSeitePlugin(),` -> 8;
// one nginx `try_files` commented with `#` -> 6.

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  QUELL_DATEI, QUELL_ABSCHNITT, SEITEN_PFAD,
  abschnittHolen, markdownZuHtml, seiteBauen,
} from '../scripts/al-id-regeln-seite.mjs';
import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ts, parse, findAll, isLive, alwaysExits, cut, drive } from './harness/source-reader.mjs';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
  const markdown = lies(QUELL_DATEI);
  const seite = seiteBauen(markdown);

  // ── 1) Die Quelle traegt den Abschnitt. ───────────────────────────────────
  console.log('1) Quelle');
  warnPoint(markdown.includes(`### ${QUELL_ABSCHNITT}`),
    `1 Bedienung hat den Abschnitt „${QUELL_ABSCHNITT}"`);
  wirft(() => abschnittHolen(markdown, 'Gibt es nicht'),
    '1 ein fehlender Abschnitt wirft, statt leer zu liefern');

  // ── 2) Die Seite traegt die Aussagen, wegen derer es sie gibt. ────────────
  // Nicht „irgendein Text ist da", sondern die Regeln selbst. Faellt eine
  // heraus, kauft jemand eine Stufe unter falscher Annahme.
  console.log('2) Inhalt');
  for (const [nadel, was] of [
    ['fünf Zeichen', 'die Mindestlaenge'],
    ['Schimpfwörter', 'die Schimpfwort-Liste'],
    ['freigehaltene', 'die freigehaltenen Woerter'],
    ['Fremde Namen', 'fremde Namen'],
    ['24 Stunden', 'die Sperrfrist'],
    ['Gutschein', 'was ein Gutschein sticht'],
  ]) {
    ok(seite.includes(nadel), `2 die Seite nennt ${was}`);
  }
  ok(/<code>AL-Lisa<\/code>/.test(seite), '2 Beispiele stehen als Code, nicht als Backticks');

  // ── 3) Kein rohes Markdown durchgerutscht. ────────────────────────────────
  // Der haessliche Fall: die Umwandlung greift nicht mehr, und auf der Seite
  // eines Kaeufers steht `**Was geht**` woertlich.
  console.log('3) Umwandlung');
  const rumpf = seite.slice(seite.indexOf('<main'));
  ok(!rumpf.includes('**'), '3 kein `**` im Rumpf');
  ok(!/^\s*\* /m.test(rumpf), '3 kein `* ` am Zeilenanfang im Rumpf');
  ok(!rumpf.includes('`'), '3 kein Backtick im Rumpf');
  ok(rumpf.includes('<ul>') && rumpf.includes('<li>'), '3 Aufzaehlungen sind Listen');
  ok(rumpf.includes('<strong>'), '3 Fettes ist <strong>');

  // ── 4) Unbekannte Formen werden laut, nicht durchgereicht. ────────────────
  // Ohne das stuende eines Tages `[hier klicken](…)` woertlich auf der Seite.
  console.log('4) Unbekannte Formen');
  wirft(() => markdownZuHtml('Ein [Link](https://example.org) mittendrin.'),
    '4 ein Link wirft');
  wirft(() => markdownZuHtml('| Tabelle | zwei |'), '4 eine Tabelle wirft');
  wirft(() => markdownZuHtml('1. Nummeriert'), '4 eine nummerierte Liste wirft');
  ok(markdownZuHtml('Ganz **normaler** Text mit `Code`.').includes('<p>'),
    '4 Bekanntes geht weiterhin durch (Gegenprobe)');

  // ── 5) Fremdes Markup wird entschaerft. ───────────────────────────────────
  // Die Quelle ist unsere eigene Doku — aber sie wird von Menschen getippt, und
  // ein `<` darin darf die Seite nicht aufmachen.
  console.log('5) Escaping');
  const boese = markdownZuHtml('Ein <script>alert(1)</script> im Text.');
  ok(!boese.includes('<script>'), '5 <script> steht nicht als Markup da');
  ok(boese.includes('&lt;script&gt;'), '5 sondern escaped');

  // ── 6) nginx really serves the path. ──────────────────────────────────────
  // Without the block the path falls into the slug fallback: "this page does
  // not exist" with HTTP 200 (1420). Read as nginx reads it: a `#`-commented
  // block or directive is gone, and EACH of the two blocks is asked on its own.
  console.log('6) nginx');
  const haupt = nginxServer(nginxLesen(lies('deploy/nginx/aregoland.conf')), 'aregoland.eu');
  warnPoint(!!haupt, '6 the server block of aregoland.eu is found');
  for (const pfad of [`/${SEITEN_PFAD}`, `/${SEITEN_PFAD}/`]) {
    const ort = nginxOrt(haupt, pfad);
    warnPoint(!!ort, `6 location = ${pfad} in the aregoland.eu server block`);
    warnPoint(hatDirektive(ort, 'try_files', `/${SEITEN_PFAD}.html`, '=404'),
      `6 location = ${pfad}: try_files on the generated file`);
  }

  // ── 7) The slug is locked as a house address. ─────────────────────────────
  // Both lists: self-service checks RESERVED, the manual path SHADOWED. If
  // one lacks it, somebody gets a dead address. The sets are EVALUATED from
  // server.js (a commented-out entry is not in them), and the checks that use
  // them are driven or must stand as live guards.
  console.log('7) House slug locked');
  const SERVER = 'signaling-server/server.js';
  const RESERVED = konstante(SERVER, 'RESERVED_URL_SLUGS');
  const SHADOWED = konstante(SERVER, 'SHADOWED_URL_SLUGS');
  ok(RESERVED instanceof Set && RESERVED.has(SEITEN_PFAD), '7 in RESERVED_URL_SLUGS (evaluated set)');
  ok(SHADOWED instanceof Set && SHADOWED.has(SEITEN_PFAD), '7 in SHADOWED_URL_SLUGS (evaluated set)');
  // The admin path: urlSlugSperre, driven with the real constants of server.js.
  const sperre = drive(cut(SERVER, 'urlSlugSperre').text, {
    SLUG_FORMAT_RE: konstante(SERVER, 'SLUG_FORMAT_RE'),
    SHADOWED_URL_SLUGS: SHADOWED,
  }, { strict: true }).value;
  ok(sperre(SEITEN_PFAD) === 'reserved', `7 the admin path refuses '${SEITEN_PFAD}' (urlSlugSperre -> reserved)`);
  ok(sperre('mein-haus-42') === null, '7 counter-probe: a free slug passes urlSlugSperre');
  // The self-service path (availability check and application): both handlers
  // must refuse on `RESERVED_URL_SLUGS.has(slug)` with a guard that runs.
  const serverSf = parse(SERVER);
  const reservedGuards = findAll(serverSf, (n) => ts.isIfStatement(n)
    && alwaysExits(n.thenStatement)
    && findAll(n.expression, (c) => ts.isCallExpression(c) && c.expression.getText() === 'RESERVED_URL_SLUGS.has'
      && isLive(c, serverSf, { crossFunctions: true })).length > 0);
  warnPoint(reservedGuards.length >= 2, `7 self-service refuses on RESERVED_URL_SLUGS.has (${reservedGuards.length} live guards, 2 expected)`);

  // ── 8) The build really writes the page. ──────────────────────────────────
  // The real vite.config.ts, not its text: the plugin must be in the plugin
  // array, before the public-page dev plugin (that one would rewrite the path
  // otherwise), and its closeBundle must write the page.
  // No `globalThis.__dirname` here: vite-plugin-pwa asks for it itself (see
  // tests/i18n-lazy-locales.smoke.mjs).
  console.log('8) Build');
  const konfig = await (await import('../vite.config.ts')).default({ command: 'build', mode: 'production' });
  const plugins = konfig.plugins.flat(3).filter(Boolean);
  const namen = plugins.map((p) => p.name);
  const hier = namen.indexOf('aregoland-al-id-regeln-seite');
  warnPoint(namen.includes('aregoland-public-page-dev'), '8 counter-probe: the plugin array of vite.config.ts is read');
  ok(hier !== -1, '8 the plugin is registered in vite.config.ts');
  ok(hier !== -1 && hier < namen.indexOf('aregoland-public-page-dev'),
    '8 and stands BEFORE oeffentlicheSeiteDevPlugin (that one would rewrite the path)');
  if (hier !== -1) {
    const plugin = plugins[hier];
    const ziel = mkdtempSync(join(tmpdir(), 'al-id-regeln-'));
    try {
      plugin.configResolved({ root: ziel, build: { outDir: 'dist' } });
      await plugin.closeBundle();
      const datei = join(ziel, 'dist', `${SEITEN_PFAD}.html`);
      ok(existsSync(datei) && readFileSync(datei, 'utf-8') === seite,
        `8 closeBundle writes ${SEITEN_PFAD}.html with the generated page`);
    } finally {
      rmSync(ziel, { recursive: true, force: true });
    }
  }
} catch (e) {
  console.error('FAIL (Ausnahme):', e.message);
  failed = true;
}

console.log(failed ? '\nROT' : '\nALL PASS');
process.exit(failed ? 1 : 0);
