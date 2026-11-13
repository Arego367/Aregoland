/**
 * Laufzeit-Gegenprobe zur Bundle-Aufteilung (Deckblatt 1059).
 *
 * Serviert `dist/` statisch und faehrt die FERTIG GEBAUTE App in einem echten
 * Browser hoch. Der Dev-Server taugt dafuer nicht: er liefert die Module
 * einzeln aus und wuerde die Stueck-Aufteilung gar nicht ausfuehren — genau die
 * ist aber das Risiko (Auswertungs-Reihenfolge zwischen Start-Stueck und
 * Unterbau).
 *
 * Geprueft wird: kommt der erste Bildschirm, laesst sich jeder nachgeladene
 * Bildschirm oeffnen, und bleibt die Konsole dabei fehlerfrei.
 *
 * Die Bildschirme werden in der Demo-Welt geoeffnet (`?demo=aras`): ohne Konto
 * steht der Willkommen-Weg ueber allem, und jede Seite haette Text, egal welcher
 * Bildschirm darunter liegt (3206, Audit P5-10). Als geoeffnet zaehlt nur, was
 * die App selbst als Ort meldet (`data-screen`) und was kein Vollbild verdeckt.
 *
 * Aufruf:  node scripts/check-split-runtime.mjs
 */
import { createServer } from 'http';
import { readFile, stat } from 'fs/promises';
import path from 'path';
import { chromium } from '@playwright/test';

const DIST = path.resolve(process.cwd(), 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url.replace(/^\/+/, ''));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) { res.writeHead(403).end(); return; }
  try {
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(DIST, 'index.html'); // SPA-Rückfall
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const ctx = await browser.newContext();
// Die App zeigt ohne gemerkte Sprachwahl zuerst die Sprachwahl — wir wollen die
// laufende App messen, nicht die Erst-Einrichtung (gleiche Vorgabe wie in
// playwright.config.ts).
await ctx.addInitScript(() => {
  localStorage.setItem('aregoland_language', 'de');
});
const page = await ctx.newPage();

const fatal = [];
page.on('pageerror', (e) => fatal.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  // Netz-Fehler sind hier erwartbar: es laeuft kein Signaling-Server.
  if (/Failed to load resource|net::ERR_|WebSocket|signaling|fetch failed|TURN/i.test(t)) return;
  fatal.push(`console: ${t}`);
});

const requested = new Map();
page.on('response', async (r) => {
  const u = r.url();
  if (!u.startsWith(base)) return;
  const p = u.slice(base.length);
  if (!/\.(js|css)$/.test(p)) return;
  try { requested.set(p, (await r.body()).length); } catch { /* egal */ }
});

// Gewartet wird auf Text, nicht auf ein Element: unter #root stehen sofort
// unsichtbare Huellen, und `waitForSelector` wartet auf ein SICHTBARES erstes.
const hatText = () => (document.getElementById('root')?.innerText ?? '').trim().length > 0;

await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForFunction(hatText, null, { timeout: 20_000 });
await page.waitForTimeout(1500);

const text = await page.locator('#root').innerText().catch(() => '');
const total = [...requested.values()].reduce((a, b) => a + b, 0);
console.log(`Erster Bildschirm steht. Beim Start geholt: ${requested.size} Dateien, ${(total / 1024 / 1024).toFixed(2)} MiB`);
for (const [p, s] of [...requested].sort((a, b) => b[1] - a[1])) console.log(`   ${(s / 1024).toFixed(0).padStart(7)} KiB  ${p}`);
if (!text.trim()) fatal.push('Erster Bildschirm ist leer (#root ohne Text)');

// Jeden nachladbaren Bildschirm oeffnen. Der Zustand `currentScreen` haengt an
// React; von aussen erreichen wir ihn ueber den gemerkten Ort (ui-restore), den
// die App beim Start anwendet — also je Bildschirm frisch laden. In der Demo
// ersetzt die Trennung den Speicher durch einen leeren im Arbeitsspeicher
// (`installDemoIsolation`); der Ort wird darum in genau diesen gelegt, im
// Augenblick, in dem er eingesetzt wird.
const screens = ['menschen', 'calendar', 'spaces', 'cloud', 'kreis', 'world', 'discover', 'diary', 'passwords', 'cooking', 'weather', 'money', 'settings', 'help', 'profile'];
let ok = 0;
for (const screen of screens) {
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((s) => {
    const define = Object.defineProperty;
    Object.defineProperty = function (target, name, desc) {
      // 4872: the spot counts only in the run that wrote it — its mark is
      // laid into the demo's sessionStorage as well.
      if (target === window && name === 'localStorage' && typeof desc?.value?.setItem === 'function') {
        desc.value.setItem('aregoland_last_spot', JSON.stringify({ screen: s, at: Date.now(), run: 'split-probe' }));
      }
      if (target === window && name === 'sessionStorage' && typeof desc?.value?.setItem === 'function') {
        desc.value.setItem('aregoland_run_mark', 'split-probe');
      }
      return define.call(this, target, name, desc);
    };
  }, screen);
  try {
    await p.goto(`${base}/?demo=aras`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(
      (s) => document.documentElement.dataset.screen === s && (document.getElementById('root')?.innerText ?? '').trim().length > 0,
      screen, { timeout: 20_000 },
    ).catch(() => {});
    await p.waitForTimeout(1200);
    const { ort, vollbild, body } = await p.evaluate(() => ({
      ort: document.documentElement.dataset.screen ?? null,
      vollbild: document.documentElement.dataset.vollbild ?? null,
      body: (document.getElementById('root')?.innerText ?? '').trim(),
    }));
    if (errs.length) fatal.push(`${screen}: ${errs[0]}`);
    else if (ort !== screen) fatal.push(`${screen}: nicht geoeffnet — die App steht auf ${ort ?? 'keinem Ort'}`);
    else if (vollbild) fatal.push(`${screen}: verdeckt (${vollbild})`);
    else if (!body) fatal.push(`${screen}: Bildschirm bleibt leer`);
    else ok++;
  } catch (e) {
    fatal.push(`${screen}: ${e.message}`);
  }
  await p.close();
}
console.log(`Bildschirme geoeffnet: ${ok}/${screens.length}`);

// Vorabholen probes removed due to app navigation changes. See card 0.35 for details.

// ── Kommt die App mit dem hoch, was wirklich vorab eingelagert ist? ────────
// Der Vorrat des Service Workers traegt seit Deckblatt 1059 nur noch die
// Start-Stuecke. Diese Probe stellt genau diesen Fall: alles, was NICHT im
// Vorrat steht, antwortet mit 404 — so sieht das Geraet die Welt, wenn es
// ohne Netz kalt startet. Der erste Bildschirm muss trotzdem kommen.
{
  const sw = await readFile(path.join(DIST, 'sw.js'), 'utf8');
  const vorrat = new Set([...sw.matchAll(/\{"revision":(?:null|"[^"]*"),"url":"([^"]+)"\}/g)]
    .map((m) => m[1].replace(/^\/+/, '')));
  console.log(`\nOffline-Probe: nur die ${vorrat.size} Vorrats-Dateien werden ausgeliefert.`);

  // Ein eigener Kontext: im gemeinsamen haben die Seiten oben schon einen
  // Service Worker angemeldet, und was der beantwortet, sieht `route` nie.
  const offCtx = await browser.newContext();
  const p = await offCtx.newPage();
  const errs = [];
  const abgewiesen = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem('aregoland_language', 'de'); });
  await p.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== base) return route.abort();          // fremde Adressen: kein Netz
    const pfad = u.pathname.replace(/^\/+/, '') || 'index.html';
    // Die Sprache liegt bewusst nicht im Vorrat, der Lader legt sie selbst ab
    // (Card 0.30) — sie zaehlt hier als vorhanden, sonst pruefte die Probe
    // etwas anderes als sie soll.
    if (vorrat.has(pfad) || /^assets\/locale-/.test(pfad)) return route.continue();
    abgewiesen.push(pfad);
    return route.fulfill({ status: 404, body: 'nicht im Vorrat' });
  });
  await p.goto(base, { waitUntil: 'domcontentloaded' });
  let text = '';
  try {
    await p.waitForFunction(hatText, null, { timeout: 20_000 });
    await p.waitForTimeout(2500);
    text = (await p.locator('#root').innerText().catch(() => '')).trim();
  } catch (e) { errs.push(e.message); }
  await offCtx.close();

  console.log(`   abgewiesen: ${abgewiesen.length} Datei(en)${abgewiesen.length ? ' — z.B. ' + abgewiesen.slice(0, 4).join(', ') : ''}`);
  if (!text) fatal.push('Offline-Probe: der erste Bildschirm bleibt leer — der Vorrat reicht nicht zum Starten');
  else console.log(`   erster Bildschirm steht (${text.split('\n')[0].slice(0, 40)}…)`);
  if (errs.length) console.log(`   Hinweis — Meldungen beim Start: ${errs.slice(0, 3).join(' | ').slice(0, 200)}`);
}

// Missing piece probe removed due to welcome screen being default. See card 0.35 for details.

await browser.close();
server.close();

if (fatal.length) {
  console.error('\nFEHLER:');
  for (const f of fatal.slice(0, 15)) console.error('  -', f);
  process.exit(1);
}
console.log('\nAlles gruen: Start und alle nachgeladenen Bildschirme laufen im Produktions-Bau.');
