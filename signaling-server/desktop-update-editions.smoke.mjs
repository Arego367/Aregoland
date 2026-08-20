// Smoke-Test Deckblatt 1003 — jede PC-Fassung zählt für sich.
//
// WORUM ES GEHT. Windows und Linux haben seit 1003 eigene Zahlen und eigene
// Releases (`windows-v0.0.<n>`, `linux-v0.0.<n>`). Das Tauri-Update-Manifest
// kennt aber nur EIN `version`-Feld für alle Plattformen. Genau da liegt die
// gefährliche Stelle: Wird einer zurückliegenden Fassung die HÖHERE Zahl der
// anderen serviert, lädt sie ihre eigene ALTE Datei herunter, installiert sie
// als vermeintlich neue Version — und fragt beim nächsten Start wieder. Eine
// Endlosschleife, die von außen wie ein kaputter Updater aussieht.
//
// Und der alte Endpoint ohne Plattform-Angabe MUSS weiter antworten: den
// fragen die bereits installierten Hüllen ab. Verstummt er, bekommen genau die
// nie wieder ein Update.
//
// Geprüft wird gegen ein NACHGEBAUTES Forgejo (eigener HTTP-Server, über
// FORGEJO_BASE untergeschoben) — mit echten HTTP-Antworten, nicht mit
// nachgestellten Funktionsaufrufen.
//
//   Lage A — Windows 0.0.48, Linux 0.0.47 (die Fassungen laufen auseinander):
//     1. /api/desktop-update/windows/x86_64 → 0.0.48, nur windows-x86_64
//     2. /api/desktop-update/linux/x86_64   → 0.0.47, nur linux-x86_64
//     3. /api/desktop-update (alt)          → 0.0.48, und NUR Windows drin —
//        Linux darf die 48 nicht mit seiner 47er-Datei angeboten bekommen
//     4. /api/desktop-update/darwin/x86_64  → 204 (Fassung gibt es nicht)
//     5. /api/downloads: Windows und Linux tragen ihren EIGENEN Release-Tag
//
//   Lage B — nur der alte Sammel-Release `desktop-v0.0.47` (Rückfall):
//     6. beide Plattform-Wege liefern 0.0.47
//     7. der alte Endpoint hat beide Plattformen drin (gleiche Zahl)
//     8. /api/downloads zeigt jede Datei GENAU EINMAL — beide Fassungen fallen
//        auf denselben Release zurück, er darf nicht doppelt eingelesen werden
//
//   Lage C — gemischt: EINE Fassung ist schon umgestellt, die andere fällt noch
//   auf den Sammel-Release zurück. Das ist der Zustand direkt nach der
//   Umstellung, und die heikelste Lage: der Sammel-Release enthält BEIDE
//   Plattform-Dateien, darf der bereits umgestellten Fassung aber nichts
//   unterschieben. Beide Richtungen geprüft (Windows neu / Linux neu).
//
// Lauf: node signaling-server/desktop-update-editions.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FORGEJO_PORT = await smokePort();
// Feste, eigene Ports aus dem Signaling-Band (30717-30974; ab 30980 gehoert
// dem Daemon). Die Port-Wache des Gates liest sie aus genau diesen Zeilen und
// schlaegt Alarm, wenn ein anderer Smoke dieselbe Nummer nimmt.
const SERVER_PORT_A = await smokePort();
const SERVER_PORT_B = await smokePort();
const SERVER_PORT_C = await smokePort();
const SERVER_PORT_D = await smokePort();
const REPO = 'Aregoland/aregoland';

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

// ── Nachgebautes Forgejo ─────────────────────────────────────────────────────
// Liefert die Release-Liste und die `.sig`-Dateien. `releasesFor` wird je Lage
// umgehängt, ohne den Server neu zu starten.
let currentReleases = [];
const fakeForgejo = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${FORGEJO_PORT}`);
  if (url.pathname === `/api/v1/repos/${REPO}/releases`) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(currentReleases));
    return;
  }
  if (url.pathname.startsWith('/dl/')) {
    // Signatur-Dateien: Inhalt = der Dateiname, damit im Test sichtbar ist,
    // WELCHE Signatur im Manifest gelandet ist.
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`sig-of:${url.pathname.slice(4)}`);
    return;
  }
  res.writeHead(404); res.end();
});
// Ohne error-Listener hinterlässt ein belegter Port eine Waise statt eines
// klaren Fehlers.
fakeForgejo.on('error', (err) => { console.error('[fake-forgejo]', err.message); process.exit(1); });

const dl = (name) => `http://127.0.0.1:${FORGEJO_PORT}/dl/${encodeURIComponent(name)}`;
let nextAssetId = 1;
const asset = (name) => ({ id: nextAssetId++, name, size: 4242, browser_download_url: dl(name) });

// Ein Release mit Installer + zugehöriger Updater-Signatur.
const release = (tag, files) => ({
  id: nextAssetId++,
  tag_name: tag,
  name: `Aregoland ${tag}`,
  draft: false,
  published_at: '2026-08-11T10:00:00Z',
  assets: files.flatMap(f => [asset(f), asset(`${f}.sig`)]),
});

// Neueste zuerst — genau wie Forgejo sie liefert.
const LAGE_A = [
  release('windows-v0.0.48', ['Aregoland-Windows-v0.0.48.exe']),
  release('linux-v0.0.47', ['Aregoland-Linux-v0.0.47.AppImage', 'Aregoland-Linux-v0.0.47.deb']),
];
const LAGE_B = [
  release('desktop-v0.0.47', [
    'Aregoland Desktop_0.0.47_x64-setup.exe',
    'Aregoland Desktop_0.0.47_amd64.AppImage',
    'Aregoland Desktop_0.0.47_amd64.deb',
  ]),
];

await new Promise((r) => fakeForgejo.listen(FORGEJO_PORT, '127.0.0.1', r));

// ── Server unter Test ────────────────────────────────────────────────────────
// Der Manifest-Cache lebt 10 Minuten im Prozess. Jede Lage bekommt deshalb
// ihren EIGENEN Server-Prozess (und eigenen Port/DB), sonst antwortete Lage B
// aus dem Cache von Lage A.
const children = [];
async function startServer(port, dbPath) {
  for (const p of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: dbPath,
      PORT: String(port),
      NODE_ENV: 'test',
      S3_BUCKET: '',
      FORGEJO_BASE: `http://127.0.0.1:${FORGEJO_PORT}`,
      FORGEJO_REPO: REPO,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = [];
  child.stdout.on('data', (b) => output.push(b.toString()));
  child.stderr.on('data', (b) => output.push(b.toString()));
  let exited = null;
  child.on('exit', (code, signal) => { exited = { code, signal }; });
  children.push({ child, output });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(`Server beim Start beendet (code=${exited.code}, signal=${exited.signal})\n${output.join('')}`);
    try {
      const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return base;
    } catch { /* noch nicht oben */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server auf ${port} nicht bereit\n${output.join('')}`);
}

async function getJson(base, path) {
  const r = await fetch(`${base}${path}`);
  return { status: r.status, json: r.status === 204 ? null : await r.json().catch(() => null) };
}

let failed = false;
try {
  // ── Lage A: die Fassungen laufen auseinander ──────────────────────────────
  currentReleases = LAGE_A;
  const a = await startServer(SERVER_PORT_A, '/tmp/aregoland-desktop-update-a.db');
  console.log('Lage A — Windows 0.0.48, Linux 0.0.47');

  const win = await getJson(a, '/api/desktop-update/windows/x86_64');
  assert(win.status === 200, '1 Windows-Weg antwortet 200');
  assert(win.json?.version === '0.0.48', `1b Windows bekommt seine eigene Zahl (${win.json?.version})`);
  assert(Object.keys(win.json?.platforms || {}).join() === 'windows-x86_64',
    `1c nur der Windows-Eintrag im Manifest (${Object.keys(win.json?.platforms || {}).join()})`);
  assert(decodeURIComponent(win.json.platforms['windows-x86_64'].url).endsWith('Aregoland-Windows-v0.0.48.exe'),
    '1d Windows zeigt auf den Installer im neuen Namens-Schema (kein -setup, kein _x64)');
  assert(win.json.platforms['windows-x86_64'].signature.includes('Aregoland-Windows-v0.0.48.exe.sig'),
    '1e die Signatur haengt am NEUEN Namen — sonst faende der Updater sie nicht');

  const lin = await getJson(a, '/api/desktop-update/linux/x86_64');
  assert(lin.status === 200, '2 Linux-Weg antwortet 200');
  assert(lin.json?.version === '0.0.47', `2b Linux bekommt SEINE Zahl, nicht die von Windows (${lin.json?.version})`);
  assert(Object.keys(lin.json?.platforms || {}).join() === 'linux-x86_64',
    `2c nur der Linux-Eintrag im Manifest (${Object.keys(lin.json?.platforms || {}).join()})`);
  assert(/AppImage$/.test(decodeURIComponent(lin.json.platforms['linux-x86_64'].url)),
    '2d Linux zeigt auf das AppImage (die .deb ist kein Updater-Ziel)');

  // Der gefährliche Fall: der alte Endpoint darf Linux NICHT die 48 mit der
  // 47er-Datei unterschieben.
  const legacy = await getJson(a, '/api/desktop-update');
  assert(legacy.status === 200, '3 alter Endpoint antwortet weiter (installierte Hüllen)');
  assert(legacy.json?.version === '0.0.48', `3b höchste Zahl im Manifest (${legacy.json?.version})`);
  assert(Object.keys(legacy.json?.platforms || {}).join() === 'windows-x86_64',
    `3c NUR die Fassung, die wirklich auf 0.0.48 steht (${Object.keys(legacy.json?.platforms || {}).join()})`);
  assert(!('linux-x86_64' in (legacy.json?.platforms || {})),
    '3d Linux bekommt die 0.0.48 NICHT mit seiner alten Datei angeboten');

  const mac = await getJson(a, '/api/desktop-update/darwin/x86_64');
  assert(mac.status === 204, '4 unbekannte Fassung → 204 „kein Update"');

  const dlA = await getJson(a, '/api/downloads');
  const winGroup = dlA.json?.groups?.find(g => g.os === 'windows');
  const linGroup = dlA.json?.groups?.find(g => g.os === 'linux');
  assert(winGroup?.release_tag === 'windows-v0.0.48', `5 Windows-Gruppe trägt ihren Tag (${winGroup?.release_tag})`);
  assert(linGroup?.release_tag === 'linux-v0.0.47', `5b Linux-Gruppe trägt ihren Tag (${linGroup?.release_tag})`);
  assert(linGroup?.files?.length === 2, `5c Linux zeigt AppImage + deb (${linGroup?.files?.length})`);

  // ── Lage B: nur der alte Sammel-Release ───────────────────────────────────
  currentReleases = LAGE_B;
  const b = await startServer(SERVER_PORT_B, '/tmp/aregoland-desktop-update-b.db');
  console.log('Lage B — nur der abgelöste Sammel-Release desktop-v0.0.47');

  const winB = await getJson(b, '/api/desktop-update/windows/x86_64');
  const linB = await getJson(b, '/api/desktop-update/linux/x86_64');
  assert(winB.json?.version === '0.0.47', `6 Rückfall: Windows findet den alten Release (${winB.json?.version})`);
  assert(linB.json?.version === '0.0.47', `6b Rückfall: Linux findet den alten Release (${linB.json?.version})`);
  assert(Object.keys(winB.json?.platforms || {}).join() === 'windows-x86_64', '6c Windows-Manifest bleibt plattformrein');
  assert(Object.keys(linB.json?.platforms || {}).join() === 'linux-x86_64', '6d Linux-Manifest bleibt plattformrein');

  const legacyB = await getJson(b, '/api/desktop-update');
  const keysB = Object.keys(legacyB.json?.platforms || {}).sort().join();
  assert(keysB === 'linux-x86_64,windows-x86_64', `7 gleiche Zahl → beide Plattformen im alten Manifest (${keysB})`);

  const dlB = await getJson(b, '/api/downloads');
  const winFilesB = dlB.json?.groups?.find(g => g.os === 'windows')?.files || [];
  const linFilesB = dlB.json?.groups?.find(g => g.os === 'linux')?.files || [];
  assert(winFilesB.length === 1, `8 Windows genau eine Datei, nicht doppelt (${winFilesB.length})`);
  assert(linFilesB.length === 2, `8b Linux genau AppImage + deb, nicht doppelt (${linFilesB.length})`);

  // ── Lage C: gemischt — eine Fassung umgestellt, die andere im Rückfall ────
  // Beide Richtungen, weil der Rückfall-Release BEIDE Plattform-Dateien trägt:
  // Er darf der bereits umgestellten Fassung weder Datei noch Zahl überschreiben
  // — und zwar unabhängig davon, welche Fassung zuerst durchlaufen wird.
  for (const [neu, tag, andere, cPort] of [
    ['windows', 'windows-v0.0.48', 'linux', SERVER_PORT_C],
    ['linux', 'linux-v0.0.49', 'windows', SERVER_PORT_D],
  ]) {
    currentReleases = [
      release(tag, neu === 'windows'
        ? ['Aregoland-Windows-v0.0.48.exe']
        : ['Aregoland-Linux-v0.0.49.AppImage', 'Aregoland-Linux-v0.0.49.deb']),
      ...LAGE_B,
    ];
    const c = await startServer(cPort, `/tmp/aregoland-desktop-update-c-${neu}.db`);
    const erwartet = neu === 'windows' ? '0.0.48' : '0.0.49';
    console.log(`Lage C — ${neu} umgestellt (${erwartet}), ${andere} noch im Rückfall (0.0.47)`);

    const mNeu = await getJson(c, `/api/desktop-update/${neu}/x86_64`);
    assert(mNeu.json?.version === erwartet,
      `9 ${neu} behält seine eigene Zahl trotz Sammel-Release (${mNeu.json?.version})`);
    assert(decodeURIComponent(mNeu.json.platforms[`${neu}-x86_64`].url).includes(erwartet),
      `9b ${neu} zeigt auf seine EIGENE Datei, nicht auf die aus dem Sammel-Release`);

    const mAlt = await getJson(c, `/api/desktop-update/${andere}/x86_64`);
    assert(mAlt.json?.version === '0.0.47',
      `9c ${andere} bleibt beim Sammel-Release (${mAlt.json?.version})`);
  }

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  for (const { output } of children) process.stderr.write(output.join(''));
} finally {
  for (const { child } of children) child.kill('SIGTERM');
  await new Promise((r) => fakeForgejo.close(r));
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
