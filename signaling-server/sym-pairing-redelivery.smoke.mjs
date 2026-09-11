// Smoke-Test für Aufgabe 448bw / 448cp — Sym-Pairing-Zustell-Kontrakt, auf dem
// der aktive Nachzustell-Retry (`retrySymPairingDelivery`) aufsetzt.
//
// Hintergrund (448bw, Wurzel-Korrektur 448cp): Der Reverse-`sym_pairing` braucht
// einen klaren Server-Kontrakt, damit der Client-Retry weiß, WANN er greifen muss.
// Der Tester (448cm) hat diesen Transport-Kontrakt de-facto von Hand gefahren —
// dieser Test schreibt ihn als dauerhaftes Netz fest (Audit-Test-Lücke 448bn/be,
// Punkt C). Geprüft wird ausschließlich die Server-Seite (`deliverLiveOnly` über
// `/sym-pairing/:target`); die zeitliche Staffelung des Client-Retrys
// (0/1.5/4/9/16/22 s) ist Browser-/Modul-Logik und in 448cm separat verifiziert.
//
// Der Kontrakt — und damit die in 448cp korrigierte Begründung — ist:
//   1. Ziel OFFLINE → 202 `delivered:false`. GENAU dieser Fall (Offline-/
//      Reconnect-Fenster: Inbox-Socket des Ziels im Einlöse-Moment kurz weg)
//      löst den 448bw-Retry aus. Der erste Versand bliebe sonst „angenommen,
//      aber nie zugestellt".
//   2. Ziel ONLINE, aber Status VERSTECKT (App-Standard) → 202 `delivered:true`
//      UND der `sym_pairing`-Envelope kommt am Ziel-Socket an. Seit Aufgabe 1332
//      steht ein online Ziel auch bei verstecktem Status in `onlineUsers`
//      (siehe 4.20) — ein bloß verstecktes Ziel ist KEIN `delivered:false`-Fall.
//      Das ist die Korrektur aus 448cp: die alte Begründung „online+versteckt →
//      nicht zugestellt" stimmt am aktuellen Server nicht mehr.
//   3. Re-POST nach Online-Gehen (was der Retry tut) → erneut `delivered:true` +
//      Envelope. Idempotent — der Empfänger dedupliziert über die Nonce.
//
// 1377f — DER KONTRAKT HAT SICH GEÄNDERT, und zwar mit Absicht. Bei live-only
// (372) heißt „zugestellt" dasselbe wie „ist gerade am Gerät"; das darf der
// Server nur noch einem Absender sagen, für den er einen GRUND kennt. Beim
// Einlösen eines QR/Kurzcodes kennt er keinen (1377h Zeile 4): die Code-Zeile
// ist beim Einlösen gelöscht. Darum jetzt:
//   1. Ziel OFFLINE → 202 `delivered:null` — keine Auskunft.
//   2. Ziel ONLINE+versteckt → 202 `delivered:null` — und der Envelope kommt
//      trotzdem an (Zustellung ja, Auskunft nein).
//   3. Re-POST (was der Retry tut) → wieder zugestellt, wieder `null`. Der
//      Client-Retry läuft darum bei `null` genauso wie früher bei `false`.
//   4. Sobald das ZIEL den Kontakt hat (es sitzt im Paar-Raum), hat der Server
//      einen Grund → `delivered:true`. Das ist zugleich der Abschluss, an dem
//      die App ihren Auftrag schließt (`onPairPeerPresent`).
//
// Lauf: `node signaling-server/sym-pairing-redelivery.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('sym-pairing-redelivery-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// ContactSharePayload, wie der Client ihn baut — der Server liest deviceId +
// publicKeyJwk daraus und prüft den Eigentümer-Nachweis (306) dagegen.
function encodeSharePayload(identity) {
  const share = {
    v: 1,
    deviceId: identity.id,
    displayName: 'Smoke',
    publicKeyJwk: identity.jwk,
    exp: Date.now() + 86_400_000,
    n: `smoke-nonce-${identity.id.slice(-6)}`,
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}

// Schickt einen gültig signierten /sym-pairing-POST von `sender` an `targetId`.
async function postSymPairing(sender, targetId, payload) {
  const ts = Date.now();
  const canonical = `sym-pairing|${sender.id}|${targetId}|${ts}`;
  const signature = await signCanonical(sender.priv, canonical);
  const res = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(targetId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload, signature, timestamp: ts }),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Wartet, bis der Ziel-Socket einen `sym_pairing`-Envelope empfängt (oder Timeout).
function waitForEnvelope(ws, timeoutMs = 3000) {
  return new Promise((resolveEnv) => {
    const timer = setTimeout(() => { ws.off('message', onMsg); resolveEnv(null); }, timeoutMs);
    function onMsg(m) {
      let parsed;
      try { parsed = JSON.parse(m.toString()); } catch { return; }
      if (parsed && parsed.type === 'sym_pairing') {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolveEnv(parsed);
      }
    }
    ws.on('message', onMsg);
  });
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    // Alice = Einlöser/Sender (Code-Geber im realen Flow), Bob = Code-Geber/Ziel
    // des Reverse-sym_pairing. Alice muss online sein, damit der Server ihre
    // signierten HTTP-Anfragen gegen den live bewiesenen Schlüssel prüfen kann (374).
    const alice = await makeIdentity();
    const bob = await makeIdentity();
    const payload = encodeSharePayload(alice);
    sockets.push(await online(TEST_PORT, alice));

    await check('Ziel OFFLINE → 202 delivered:null (ohne Grund keine Auskunft; löst den 448bw-Retry aus)', async () => {
      const { status, data } = await postSymPairing(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, null, 'delivered (ohne Grund)');
      assertEq(data.buffered, false, 'buffered (live-only, 371d)');
    });

    // Bob geht online — Status VERSTECKT (App-Standard). Seit 1332 steht er
    // trotzdem in onlineUsers (4.20), also greift die Live-Zustellung.
    const bobWs = await online(TEST_PORT, bob, { hideOnlineStatus: true });
    sockets.push(bobWs);

    await check('Ziel ONLINE+versteckt → 202 delivered:null, UND der Envelope kommt an (Zustellung ja, Auskunft nein)', async () => {
      const envelopePromise = waitForEnvelope(bobWs);
      const { status, data } = await postSymPairing(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, null, 'delivered (online, aber ohne Grund — dieselbe Antwort wie offline)');
      const envelope = await envelopePromise;
      assertTrue(envelope !== null, 'sym_pairing-Envelope am Ziel-Socket empfangen');
      assertEq(envelope.type, 'sym_pairing', 'envelope.type');
      assertEq(envelope.payload, payload, 'envelope.payload == gesendeter Payload');
    });

    await check('Re-POST nach Online-Gehen → wieder zugestellt, wieder null (Retry-Nachzustellung)', async () => {
      const envelopePromise = waitForEnvelope(bobWs);
      const { status, data } = await postSymPairing(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, null, 'delivered (weiter ohne Grund)');
      const envelope = await envelopePromise;
      assertTrue(envelope !== null, 'Nachzustellungs-Envelope am Ziel-Socket empfangen');
      assertEq(envelope.payload, payload, 'envelope.payload == gesendeter Payload');
    });

    // 1377f: Bob hat Alice jetzt als Kontakt — seine App tritt dem Paar-Raum bei.
    await check('Ziel sitzt im Paar-Raum (hat den Kontakt) → delivered:true', async () => {
      const raum = [alice.id, bob.id].sort().join(':');
      const joined = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Aufbau: keine Quittung für den Paar-Raum')), 3000);
        bobWs.on('message', (m) => {
          try {
            const msg = JSON.parse(m.toString());
            if (msg.room === raum && msg.type === 'joined') { clearTimeout(t); res(); }
          } catch {}
        });
      });
      bobWs.send(JSON.stringify({ type: 'join', roomId: raum, mux: true }));
      await joined;
      const { status, data } = await postSymPairing(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, true, 'delivered (Grund: Paar-Raum)');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
