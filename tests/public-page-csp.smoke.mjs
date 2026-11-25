#!/usr/bin/env node
// Bilder und Videos der öffentlichen Haus-Seite dürfen nicht an einer
// Content-Security-Policy hängen bleiben (3312ae/3312ao, card 0.1.102 piece 6).
//
// Die Seite zeigt freigegebene Dateien als Raster und Spieler. Sie kommen aus
// dem Speicher des HAUSES (`public_url`, jede https-Adresse, die S3/WebDAV des
// Gründers liefert — keine feste Liste). Eine Policy mit `img-src 'self'` auf
// der Seite würde jedes Bild und jeden Film still blockieren: kein Bau bricht
// ab, die Seite zeigt nur leere Kacheln.
//
// GEMESSEN 16.10.2026: die Seite trägt heute gar keine Policy. Sie wird nur aus
// dem Wurzel-Block (`server_name aregoland.eu aregoland.de aregoland.com` in
// `deploy/nginx/aregoland.conf`) und aus der Vorlage für eigene Haus-Adressen
// (damals `deploy/space-domains/seite.conf.vorlage`, mit 3400eo entfernt: eine
// Haus-Seite liegt seither auf dem Knoten ihres Hauses) ausgeliefert; `app-csp.conf`
// hängt nur an den `app.`- und `dev.`-Blöcken, die `public.html` nicht
// ausliefern (`curl -I https://aregoland.de/` ohne CSP-Kopf,
// `https://dev.aregoland.eu/<kürzel>` 404).
//
// Seit 3401 trägt die Seite eine EIGENE Policy (`snippets/public-csp.conf`):
// Skripte nur vom eigenen Host, Abrufe nur vom eigenen Host — Bilder und Filme
// bleiben für `https:` offen; dass sie erst nach einem Tipp laden, macht die
// Seite selbst (card 0.1.102 piece 6).
//
// Zugesichert wird darum die REGEL: jeder Block, der `public.html` ausliefert,
// trägt eine Policy, und jede davon öffnet `img-src` und `media-src` für
// `https:` (direkt oder über `default-src`). Dasselbe für ein
// `<meta http-equiv>` in `public.html`.
// Gegenprobe im Lauf selbst: die Prüfung lehnt die App-Policy ab, sonst prüfte
// sie nichts.
//
// Lauf: node tests/public-page-csp.smoke.mjs

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname, basename } from 'path';
import { fileURLToPath } from 'url';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SNIPPETS = resolve(WURZEL, 'deploy', 'nginx', 'snippets');

let ok = 0, schlecht = 0;
function check(bedingung, text) {
  if (bedingung) { ok++; console.log(`✓ ${text}`); }
  else { schlecht++; console.error(`✗ ${text}`); }
}

/** Kommentare weg, damit ein auskommentiertes `include` nicht zählt. */
const ohneKommentare = (text) => text.split('\n').map((z) => z.replace(/#.*$/, '')).join('\n');

/** Die `server { … }`-Blöcke einer Datei, per Klammer-Zählung. */
function serverBloecke(text) {
  const bloecke = [];
  const re = /(^|\n)\s*server\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    let tiefe = 0, i = text.indexOf('{', m.index);
    const start = i;
    for (; i < text.length; i++) {
      if (text[i] === '{') tiefe++;
      else if (text[i] === '}' && --tiefe === 0) break;
    }
    bloecke.push(text.slice(start, i + 1));
    re.lastIndex = i;
  }
  return bloecke;
}

/**
 * 3398h: the `location { … }` bodies of a server block, and what stands
 * outside them. nginx sets a policy per location (an `add_header` in a
 * location replaces the server's), so what counts for the page is the
 * location that serves `public.html` plus anything at server level — not an
 * app location beside it (dev serves the app AND, under `/haus/`, the page).
 */
function locationTeile(block) {
  const orte = [];
  let aussen = '';
  // A quoted regex may hold braces (`{1,38}`, as the short-name location had).
  const re = /\blocation\b(?:[^{;"]|"[^"]*")*\{/g;
  let letztes = 0, m;
  while ((m = re.exec(block))) {
    let tiefe = 0, i = m.index + m[0].length - 1;
    for (; i < block.length; i++) {
      if (block[i] === '{') tiefe++;
      else if (block[i] === '}' && --tiefe === 0) break;
    }
    aussen += block.slice(letztes, m.index);
    orte.push(block.slice(m.index, i + 1));
    letztes = i + 1;
    re.lastIndex = i + 1;
  }
  aussen += block.slice(letztes);
  return { orte, aussen };
}

/** Alle Policies, die in einem Block stehen — direkt oder über ein Snippet aus dem Repo. */
function policies(block) {
  const out = [];
  for (const m of block.matchAll(/add_header\s+Content-Security-Policy\s+"([^"]*)"/g)) out.push(m[1]);
  for (const m of block.matchAll(/include\s+([^;\s]+)\s*;/g)) {
    const datei = resolve(SNIPPETS, basename(m[1]));
    if (!existsSync(datei)) continue; // letsencrypt u. ä. liegen nicht im Repo und setzen keine Policy
    const inhalt = ohneKommentare(readFileSync(datei, 'utf8'));
    for (const p of inhalt.matchAll(/add_header\s+Content-Security-Policy\s+"([^"]*)"/g)) out.push(p[1]);
  }
  return out;
}

/** Lässt diese Policy https-Bilder UND https-Filme zu? */
function oeffnetHttps(policy) {
  const direktiven = Object.fromEntries(policy.split(';').map((d) => d.trim()).filter(Boolean)
    .map((d) => { const [name, ...werte] = d.split(/\s+/); return [name.toLowerCase(), werte]; }));
  const erlaubt = (art) => {
    const werte = direktiven[art] ?? direktiven['default-src'];
    if (!werte) return true; // keine Regel für diese Art = nichts gesperrt
    return werte.includes('https:') || werte.includes('*');
  };
  return erlaubt('img-src') && erlaubt('media-src');
}

/**
 * 5202by: may the page compile its core page module (`aregoland_page`, 4458k —
 * the contact e-mail's `mailto:` and the „Seite melden" window)? Only with
 * `'wasm-unsafe-eval'` in script-src (or default-src without a script-src).
 */
function kompiliertWasm(policy) {
  const direktiven = Object.fromEntries(policy.split(';').map((d) => d.trim()).filter(Boolean)
    .map((d) => { const [name, ...werte] = d.split(/\s+/); return [name.toLowerCase(), werte]; }));
  const werte = direktiven['script-src'] ?? direktiven['default-src'];
  if (!werte) return true;
  return werte.includes("'wasm-unsafe-eval'") || werte.includes("'unsafe-eval'");
}

// ── Gegenprobe: das Seiten-Modul braucht 'wasm-unsafe-eval' ──────────────────
check(!kompiliertWasm("default-src 'self'; script-src 'self'; img-src 'self' https:"), "Gegenprobe: script-src 'self' allein kompiliert das Seiten-Modul nicht (6:P47)");
check(kompiliertWasm("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'"), "Gegenprobe: mit 'wasm-unsafe-eval' kompiliert es");

// ── Gegenprobe: die Prüfung muss die App-Policy ablehnen ──────────────────────
{
  const app = ohneKommentare(readFileSync(resolve(SNIPPETS, 'app-csp.conf'), 'utf8'));
  const p = [...app.matchAll(/add_header\s+Content-Security-Policy\s+"([^"]*)"/g)].map((m) => m[1]);
  check(p.length === 1, 'Vorbedingung: app-csp.conf trägt genau eine Policy');
  check(p.length === 1 && !oeffnetHttps(p[0]), 'Gegenprobe: die App-Policy (img-src/media-src ohne https:) fällt durch');
  check(oeffnetHttps("default-src 'self'; img-src 'self' https:; media-src 'self' https:"), 'Gegenprobe: eine Policy mit https: geht durch');
}
// 3398h: the location cut must still see a policy at server level and in the
// page's own location — else it would check nothing.
{
  const appInclude = 'include /root/Aregoland/deploy/nginx/snippets/app-csp.conf;';
  const aufServer = `{ ${appInclude} location ^~ /haus/ { try_files /public.html =404; } }`;
  const t1 = locationTeile(aufServer);
  check(![...policies(t1.aussen), ...t1.orte.filter((o) => o.includes('public.html')).flatMap(policies)].every(oeffnetHttps),
    'Gegenprobe: die App-Policy auf Server-Ebene trifft auch die Seite');
  const imOrt = `{ location ^~ /haus/ { ${appInclude} try_files /public.html =404; } location / { try_files $uri =404; } }`;
  const t2 = locationTeile(imOrt);
  check(![...policies(t2.aussen), ...t2.orte.filter((o) => o.includes('public.html')).flatMap(policies)].every(oeffnetHttps),
    'Gegenprobe: die App-Policy im Ort der Seite fällt durch');
}

// ── Jeder Block, der public.html ausliefert ───────────────────────────────────
const quellen = [
  ['deploy/nginx/aregoland.conf', resolve(WURZEL, 'deploy', 'nginx', 'aregoland.conf')],
];
let seitenBloecke = 0;
for (const [name, pfad] of quellen) {
  const text = ohneKommentare(readFileSync(pfad, 'utf8'));
  for (const block of serverBloecke(text)) {
    if (!block.includes('public.html')) continue;
    seitenBloecke++;
    const kopf = (block.match(/server_name\s+([^;]+);/) ?? [, '?'])[1].trim();
    const { orte, aussen } = locationTeile(block);
    const ps = [...policies(aussen), ...orte.filter((o) => o.includes('public.html')).flatMap(policies)];
    check(ps.every(oeffnetHttps),
      `${name} (${kopf}): ${ps.length === 0 ? 'keine Policy' : 'jede Policy öffnet img-src und media-src für https:'}`);
    // 5202by: und jede lässt das Seiten-Modul kompilieren (sonst bleibt die E-Mail Text).
    check(ps.every(kompiliertWasm),
      `${name} (${kopf}): ${ps.length === 0 ? 'keine Policy' : "jede Policy lässt das Seiten-Modul kompilieren ('wasm-unsafe-eval')"}`);
    // 3401: jeder Ort, der die Seite ausliefert, trägt die Policy der Seite.
    // Ein `rewrite … /public.html last` liefert nichts selbst aus; der Ort,
    // in dem es landet, zählt.
    for (const ort of orte.filter((o) => /try_files[^;]*public\.html|location\s*=\s*\/public\.html/.test(o))) {
      const eigene = policies(ort);
      check(eigene.length > 0 || policies(aussen).length > 0,
        `${name} (${kopf}): ${(ort.match(/location[^{]*/) ?? ['?'])[0].trim()} trägt eine Policy`);
    }
  }
}
check(seitenBloecke >= 2, `die Seite wird aus ${seitenBloecke} Blöcken ausgeliefert (Wurzel + Spielwiese unter /haus/) — gefunden, nicht übersehen`);

// ── public.html selbst ────────────────────────────────────────────────────────
{
  const html = readFileSync(resolve(WURZEL, 'public.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const meta = [...html.matchAll(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*content=["']([^"']*)["']/gi)].map((m) => m[1]);
  check(meta.every(oeffnetHttps), `public.html: ${meta.length === 0 ? 'keine Policy im Kopf' : 'die Policy im Kopf öffnet https:'}`);
}

console.log(`\n${ok} ok, ${schlecht} fehlgeschlagen`);
process.exit(schlecht === 0 ? 0 : 1);
