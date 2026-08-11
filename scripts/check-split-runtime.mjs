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
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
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

await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForSelector('#root *', { timeout: 20_000 });
await page.waitForTimeout(1500);

const text = await page.locator('#root').innerText().catch(() => '');
const total = [...requested.values()].reduce((a, b) => a + b, 0);
console.log(`Erster Bildschirm steht. Beim Start geholt: ${requested.size} Dateien, ${(total / 1024 / 1024).toFixed(2)} MiB`);
for (const [p, s] of [...requested].sort((a, b) => b[1] - a[1])) console.log(`   ${(s / 1024).toFixed(0).padStart(7)} KiB  ${p}`);
if (!text.trim()) fatal.push('Erster Bildschirm ist leer (#root ohne Text)');

// Jeden nachladbaren Bildschirm oeffnen. Der Zustand `currentScreen` haengt an
// React; von aussen erreichen wir ihn ueber den gemerkten Ort (ui-restore), den
// die App beim Start anwendet — also je Bildschirm frisch laden.
const screens = ['menschen', 'calendar', 'spaces', 'cloud', 'kreis', 'world', 'discover', 'diary', 'weather', 'money', 'settings', 'help', 'profile'];
let ok = 0;
for (const screen of screens) {
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((s) => {
    localStorage.setItem('aregoland_language', 'de');
    localStorage.setItem('aregoland_last_spot', JSON.stringify({ screen: s, at: Date.now() }));
  }, screen);
  try {
    await p.goto(base, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('#root *', { timeout: 20_000 });
    await p.waitForTimeout(1200);
    const body = (await p.locator('#root').innerText().catch(() => '')).trim();
    if (errs.length) fatal.push(`${screen}: ${errs[0]}`);
    else if (!body) fatal.push(`${screen}: Bildschirm bleibt leer`);
    else ok++;
  } catch (e) {
    fatal.push(`${screen}: ${e.message}`);
  }
  await p.close();
}
console.log(`Bildschirme geoeffnet: ${ok}/${screens.length}`);

// ── Greift das Vorabholen? (Deckblatt 1059, Schritt E Punkt 3) ─────────────
// Der Bildschirm, auf dem der Nutzer landet, soll schon geholt werden, BEVOR
// React zum ersten Mal malt — sonst sieht er direkt beim Start einen
// Ladezustand. Geprueft am gemerkten Ort; die anderen zwei Wege (Einstellung,
// angetippte Meldung) laufen durch dieselbe Funktion.
for (const [quelle, setup] of [
  ['gemerkter Ort', (s) => { localStorage.setItem('aregoland_last_spot', JSON.stringify({ screen: s, at: Date.now() })); }],
  ['Einstellung',   (s) => { localStorage.setItem('aregoland_start_screen', s); }],
]) {
  const p = await ctx.newPage();
  await p.addInitScript((s) => {
    localStorage.setItem('aregoland_language', 'de');
    // Zeitpunkt des ersten Malens festhalten. Bewusst per rAF-Schleife statt
    // MutationObserver: das Init-Skript laeuft, bevor es ueberhaupt ein
    // documentElement zum Beobachten gibt.
    const sieheNach = () => {
      const root = document.getElementById('root');
      if (root && root.firstChild) { window.__ersterFrame = performance.now(); return; }
      requestAnimationFrame(sieheNach);
    };
    requestAnimationFrame(sieheNach);
  }, null);
  await p.addInitScript(setup, 'spaces');
  await p.goto(base, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#root *', { timeout: 20_000 });
  await p.waitForTimeout(1500);
  const mess = await p.evaluate(() => {
    const treffer = performance.getEntriesByType('resource').find((e) => /SpacesScreen-.*\.js$/.test(e.name));
    return { start: treffer?.startTime ?? null, frame: window.__ersterFrame ?? null };
  });
  await p.close();
  if (mess.start === null) { fatal.push(`Vorabholen (${quelle}): Bildschirm-Stueck wurde gar nicht geholt`); continue; }
  if (mess.frame === null) { fatal.push(`Vorabholen (${quelle}): erster Frame nicht messbar`); continue; }
  const vorher = mess.start < mess.frame;
  console.log(`Vorabholen ueber ${quelle}: Stueck ab ${mess.start.toFixed(0)} ms, erster Frame ${mess.frame.toFixed(0)} ms -> ${vorher ? 'VORHER (gut)' : 'ZU SPAET'}`);
  if (!vorher) fatal.push(`Vorabholen (${quelle}): Stueck startet erst NACH dem ersten Malen`);
}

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

  const p = await ctx.newPage();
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
    await p.waitForSelector('#root *', { timeout: 20_000 });
    await p.waitForTimeout(2500);
    text = (await p.locator('#root').innerText().catch(() => '')).trim();
  } catch (e) { errs.push(e.message); }
  await p.close();

  console.log(`   abgewiesen: ${abgewiesen.length} Datei(en)${abgewiesen.length ? ' — z.B. ' + abgewiesen.slice(0, 4).join(', ') : ''}`);
  if (!text) fatal.push('Offline-Probe: der erste Bildschirm bleibt leer — der Vorrat reicht nicht zum Starten');
  else console.log(`   erster Bildschirm steht (${text.split('\n')[0].slice(0, 40)}…)`);
  if (errs.length) console.log(`   Hinweis — Meldungen beim Start: ${errs.slice(0, 3).join(' | ').slice(0, 200)}`);
}

// ── Was passiert, wenn ein Stueck nach einem Update weg ist? ───────────────
// Der Fall, den der Vorrats-Umbau erst moeglich macht: Der Server hat nach
// einem Deploy nur noch die NEUEN Dateinamen, die laufende Seite kennt die
// ALTEN — am Live-Server nachgemessen antwortet er darauf mit 404. Erwartet:
// genau EIN frischer Start (der holt normalerweise die neuen Namen), und wenn
// es dann immer noch fehlt, ein Satz mit Knopf statt einer kaputten Seite.
{
  const p = await ctx.newPage();
  let navigationen = 0;
  let entwicklerSeite = false;
  p.on('framenavigated', (f) => { if (f === p.mainFrame()) navigationen++; });
  p.on('pageerror', () => { /* erwartet: das Stueck fehlt ja wirklich */ });
  await p.addInitScript(() => {
    localStorage.setItem('aregoland_language', 'de');
    localStorage.setItem('aregoland_last_spot', JSON.stringify({ screen: 'spaces', at: Date.now() }));
  });
  await p.route('**/assets/SpacesScreen-*.js', (route) => route.fulfill({ status: 404, body: 'weg' }));
  await p.goto(base, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6000);
  const text = (await p.locator('#root').innerText().catch(() => '')).trim();
  entwicklerSeite = /Fehler beim Rendern/.test(text);
  const knopf = await p.getByRole('button', { name: 'Neu laden' }).count().catch(() => 0);
  await p.close();

  console.log(`\nFehlendes Stueck: ${navigationen} Seitenaufrufe (1 Start + 1 Selbstheilung erwartet), Knopf da: ${knopf > 0}`);
  if (entwicklerSeite) fatal.push('Fehlendes Stueck: der Nutzer sieht die Entwickler-Fehlerseite statt einer Erklaerung');
  else if (!knopf) fatal.push(`Fehlendes Stueck: weder Erklaerung noch Knopf — auf dem Schirm steht: ${text.slice(0, 80)}`);
  if (navigationen > 3) fatal.push(`Fehlendes Stueck: ${navigationen} Seitenaufrufe — das sieht nach einer Neulade-Schleife aus`);
}

await browser.close();
server.close();

if (fatal.length) {
  console.error('\nFEHLER:');
  for (const f of fatal.slice(0, 15)) console.error('  -', f);
  process.exit(1);
}
console.log('\nAlles gruen: Start und alle nachgeladenen Bildschirme laufen im Produktions-Bau.');
