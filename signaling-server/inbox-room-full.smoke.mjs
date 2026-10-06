// Smoke-Test Deckblatt 1822 — Füller halten niemanden aus einem Inbox-Raum.
//
// DER BEFUND (gemessen). Der Raum `inbox:<id>` fasste höchstens 50 Leitungen, und
// dem Beitritt steht kein Riegel entgegen (jeder Absender muss beitreten). 50
// anonyme Leitungen traten `inbox:<opfer>` bei; danach meldete sich das Opfer an
// wie die App (`auth` und `join` ohne Warten) und bekam `1008 Room full` — die
// GANZE Leitung zu, samt der nachgewiesenen Sitzung. Bei 48 Füllern kam es
// hinein. Absender kamen ebenso wenig hinein. Ohne Konto, ohne Nachweis, so
// lange der Angreifer will.
//
// DIE BAUFORM, DIE DAS UNMÖGLICH MACHT. Seit 1315 wird im Inbox-Raum nur an eine
// Leitung zugestellt, die die Kennung nachgewiesen hat. Die Raum-Menge wird darum
// nur noch von diesen Leitungen besetzt; ein Absender bekommt mit dem Beitritt
// das Recht zu senden, aber keinen Platz. Füller besetzen also nichts, was der
// Inhaber oder ein anderer Absender bräuchte. Der Inhaber nimmt seinen Platz
// dann, wenn sein Nachweis steht — beim Beitritt oder danach —, ohne dass der
// Beitritt auf den Nachweis wartet.
//
// Die Halte:
//   1. 50 anonyme Füller sitzen im Raum; das Opfer meldet sich in App-Reihenfolge
//      an, bekommt `joined`, die Leitung bleibt offen, und seine Post kommt an.
//      (Das ist der Befund selbst — vor dem Umbau: `1008 Room full`.)
//   2. Ein Absender kommt trotz der Füller hinein und stellt zu — derselbe Weg
//      wie `relayToInbox` (anonyme Leitung, Beitritt, Rahmen ohne `room`).
//   3. Füller sind nicht gedeckelt: auch der 51. bis 60. bekommt `joined`. Ein
//      Deckel nur für Absender wäre wieder ein Raum, den man füllen kann.
//   4. Die Füller bekommen nichts (1315 hält weiter).
//   5. Der Inhaber tritt erst NACH `auth_ok` bei (Nachweis steht beim Beitritt)
//      — auch dieser Weg sitzt trotz Füllern.
//   6. Der Nest-Knoten weist die Kennung im `join` nach, ohne Anmeldung
//      (`buildInboxListenJoin`, echter Daemon-Code) — auch er sitzt trotz Füllern.
//   7. Die Plätze der Kennung selbst bleiben gedeckelt: nach 50 nachgewiesenen
//      Leitungen derselben Kennung bekommt die 51. `1008 Room full`. Nur wer den
//      Schlüssel hält, kann diesen Deckel erreichen — und sperrt damit nur sich.
//      Davor ein Anker, dass die 50 wirklich sitzen (die 50. bekommt Post).
//   8. Eine bloß BEHAUPTETE Kennung (unsigniert) nimmt keinen Platz der Kennung:
//      sie kommt über den Deckel aus 7 hinweg als Absender hinein, statt
//      abgewiesen zu werden, und bekommt nichts.
//
// Lauf: node signaling-server/inbox-room-full.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, resolve, join } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signWsAuth, askLineNonce } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk as deriveNestDeviceId } from '../daemon/nest/account-crypto.js';
import { buildInboxListenJoin } from '../daemon/nest/account-pairing.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('inbox-room-full.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const FUELLER = Number(process.env.FUELLER ?? 50);

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

/** Die Kennung so geschrieben, wie die App sie heute erzeugt: reines Hex, klein. */
function appForm(identity) {
  return { ...identity, id: identity.id.replace(/^AC-/i, '').replace(/-/g, '').toLowerCase() };
}

const sockets = [];

/** Eine offene Leitung, die ALLE Rahmen und ihr Schließen mitschreibt. */
async function open() {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  const c = { ws, frames, closed: null };
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    frames.push(m);
  });
  ws.on('close', (code, reason) => { c.closed = { code, reason: String(reason ?? '') }; });
  c.waitFor = (pred, ms = 2000) => new Promise((resolve) => {
    const hit = frames.find(pred);
    if (hit) { resolve(hit); return; }
    const timer = setTimeout(() => { ws.off('message', onMsg); resolve(null); }, ms);
    const onMsg = (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (pred(m)) { clearTimeout(timer); ws.off('message', onMsg); resolve(m); }
    };
    ws.on('message', onMsg);
  });
  return c;
}

/**
 * Anmelden. `identity` signiert (Nachweis); ohne ist die Kennung nur behauptet.
 * `eigeneInbox`: in der Reihenfolge von `use-inbox-listener.ts` — `auth` und
 * `join inbox:<me>` unmittelbar hintereinander, ohne auf `auth_ok` zu warten.
 */
async function anmelden(deviceId, { identity = null, eigeneInbox = false } = {}) {
  const c = await open();
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden (auth_v 3) — die
  // Nonce-Frage läuft vor `auth`, die App-Reihenfolge `auth` + `join` bleibt.
  const proof = identity ? await signWsAuth(identity, c.ws) : {};
  c.ws.send(JSON.stringify({ type: 'auth', deviceId, hideOnlineStatus: true, watchIds: [], ...proof }));
  if (eigeneInbox) c.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${deviceId}` }));
  c.authOk = await c.waitFor((m) => m.type === 'auth_ok');
  if (eigeneInbox) c.joined = await c.waitFor((m) => m.type === 'joined' && m.room === `inbox:${deviceId}`);
  return c;
}

async function beitreten(c, roomId, extra = {}) {
  c.ws.send(JSON.stringify({ type: 'join', roomId, ...extra }));
  return c.waitFor((m) => m.type === 'joined' && m.room === roomId);
}

/** Wie `relayToInbox`: eigene, nie angemeldete Leitung, Beitritt, Rahmen ohne `room`. */
async function absender(zielId) {
  const c = await open();
  c.joined = await beitreten(c, `inbox:${zielId}`);
  c.senden = (marker) => c.ws.send(JSON.stringify({ type: 'child_pull_contact_revokes', probe: marker }));
  return c;
}

/** `n` anonyme Füller in `inbox:<zielId>`; gibt die Zahl der `joined` zurück. */
async function fuellen(zielId, n) {
  const leitungen = await Promise.all(Array.from({ length: n }, () => absender(zielId)));
  return { leitungen, drin: leitungen.filter((c) => c.joined).length };
}

const bekam = (c, marker) => c.frames.filter((f) => f.type === 'child_pull_contact_revokes' && f.probe === marker).length;

/** Senden, bis es ankommt — wie `relayToInbox`. Nur für Anker, nie vor einer Abwesenheits-Prüfung. */
async function zustellenBis(sender, marker, empfaenger, versuche = 15) {
  for (let i = 0; i < versuche; i++) {
    sender.senden(marker);
    if (await empfaenger.waitFor((f) => f.type === 'child_pull_contact_revokes' && f.probe === marker, 200)) return true;
  }
  return false;
}

function closeAll() { for (const ws of sockets) { try { ws.close(); } catch {} } }
const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));

let failed = false;
let nestDir = null;
try {
  await waitForReady();
  console.log('server ready');

  // ── 1: der Befund — Füller zuerst, dann das Opfer wie die App ─────────────
  console.log(`--- ${FUELLER} Füller, dann das Opfer in App-Reihenfolge ---`);
  const opfer = appForm(await makeIdentity());
  const f1 = await fuellen(opfer.id, FUELLER);
  assertEq(f1.drin, FUELLER, 'Vorbedingung: alle Füller sitzen im Raum des Opfers');
  const victim = await anmelden(opfer.id, { identity: opfer, eigeneInbox: true });
  assertEq(victim.authOk?.proven, true, 'Halt 1 (vor dem Umbau: Leitung gekappt): das Opfer ist angemeldet und nachgewiesen');
  await settle(300);
  assertTrue(victim.joined, 'Halt 1a: das Opfer kommt in seinen eigenen Inbox-Raum');
  assertEq(victim.closed, null, 'Halt 1b: die Leitung des Opfers bleibt offen');

  // ── 2 + 1c: ein Absender kommt trotzdem hinein und stellt zu ─────────────
  const s1 = await absender(opfer.id);
  assertTrue(s1.joined, 'Halt 2a: ein Absender kommt trotz der Füller hinein');
  assertEq(s1.closed, null, 'Halt 2b: die Leitung des Absenders bleibt offen');
  assertTrue(await zustellenBis(s1, 'A1', victim), 'Halt 1c/2c: die Post des Absenders kommt beim Opfer an');

  // ── 3: Füller sind nicht gedeckelt ────────────────────────────────────────
  const f2 = await fuellen(opfer.id, 10);
  assertEq(f2.drin, 10, 'Halt 3: auch Füller 51–60 kommen hinein');

  // ── 4: die Füller bekommen nichts ─────────────────────────────────────────
  s1.senden('A2');
  await settle();
  assertEq(bekam(victim, 'A2'), 1, 'Anker: das Opfer bekommt A2');
  assertEq([...f1.leitungen, ...f2.leitungen].reduce((n, c) => n + bekam(c, 'A2'), 0), 0,
    'Halt 4: kein Füller bekommt A2');

  // ── 5: Inhaber tritt erst nach `auth_ok` bei ──────────────────────────────
  console.log('--- Inhaber tritt nach auth_ok bei ---');
  const spaet = appForm(await makeIdentity());
  await fuellen(spaet.id, FUELLER);
  const spaetLeitung = await anmelden(spaet.id, { identity: spaet });
  assertEq(spaetLeitung.authOk?.proven, true, 'Vorbedingung: nachgewiesen, bevor er beitritt');
  assertTrue(await beitreten(spaetLeitung, `inbox:${spaet.id}`), 'Halt 5a: er kommt hinein');
  const s5 = await absender(spaet.id);
  assertTrue(await zustellenBis(s5, 'B1', spaetLeitung), 'Halt 5b: seine Post kommt an');

  // ── 6: Nest-Knoten mit Nachweis im `join` ─────────────────────────────────
  console.log('--- Nest-Knoten mit Nachweis im join ---');
  nestDir = mkdtempSync(join(tmpdir(), 'nest-1822-'));
  const nest = await loadOrCreateIdentity(nestDir);
  const nestId = await deriveNestDeviceId(nest.publicKeyJwk);
  await fuellen(nestId, FUELLER);
  const nestLeitung = await open();
  // 2955bs: der Nachweis im `join` ist an die Nonce DIESER Leitung gebunden.
  const nestJoin = await buildInboxListenJoin({
    deviceId: nestId, publicKeyJwk: nest.publicKeyJwk, privateKeyJwk: nest.privateKeyJwk,
    nonce: await askLineNonce(nestLeitung.ws),
  });
  nestLeitung.ws.send(JSON.stringify(nestJoin));
  assertTrue(await nestLeitung.waitFor((m) => m.type === 'joined' && m.room === nestJoin.roomId),
    'Halt 6a: der Nest-Knoten kommt hinein');
  const s6 = await absender(nestId);
  assertTrue(await zustellenBis(s6, 'C1', nestLeitung), 'Halt 6b: sein Anker kommt an');
  assertEq(nestLeitung.closed, null, 'Halt 6c: seine Leitung bleibt offen');

  // ── 7: die Plätze der Kennung selbst bleiben gedeckelt ────────────────────
  console.log('--- 51 nachgewiesene Leitungen derselben Kennung ---');
  const viel = appForm(await makeIdentity());
  const eigene = [];
  for (let i = 0; i < 50; i++) {
    const c = await anmelden(viel.id, { identity: viel });
    assertTrue(await beitreten(c, `inbox:${viel.id}`), `Vorbedingung: eigene Leitung ${i + 1} tritt bei`);
    eigene.push(c);
  }
  const s7 = await absender(viel.id);
  assertTrue(await zustellenBis(s7, 'D1', eigene[49]), 'Anker: die 50. eigene Leitung sitzt (bekommt Post)');
  const einzuviel = await anmelden(viel.id, { identity: viel });
  einzuviel.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${viel.id}` }));
  await settle();
  assertEq(einzuviel.closed?.code, 1008, 'Halt 7: die 51. eigene Leitung bekommt 1008');

  // ── 8: eine bloß behauptete Kennung nimmt keinen dieser Plätze ────────────
  const behauptet = await anmelden(viel.id);
  assertEq(behauptet.authOk?.proven, false, 'Vorbedingung: unsigniert');
  assertTrue(await beitreten(behauptet, `inbox:${viel.id}`), 'Halt 8a: sie kommt als Absender hinein');
  assertEq(behauptet.closed, null, 'Halt 8b: ihre Leitung bleibt offen');
  s7.senden('D2');
  await settle();
  assertEq(bekam(eigene[0], 'D2'), 1, 'Anker: eine eigene Leitung bekommt D2');
  assertEq(bekam(behauptet, 'D2'), 0, 'Halt 8c: die behauptete Kennung bekommt nichts');
} catch (e) {
  failed = true;
  console.error(e.message);
  for (const [stream, text] of childOutput.slice(-30)) {
    process.stderr.write(`[server ${stream}] ${text}`);
  }
} finally {
  closeAll();
  if (nestDir) { try { rmSync(nestDir, { recursive: true, force: true }); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(failed ? 'inbox-room-full: FAIL' : 'inbox-room-full: OK');
process.exit(failed ? 1 : 0);
