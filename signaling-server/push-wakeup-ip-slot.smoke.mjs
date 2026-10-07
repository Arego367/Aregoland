// 1845e — die zweite Bremse an /push/wakeup und /push/call: je Client-IP.
//
// Der Befund (1845d): der Absender-Topf zaehlt nach Arego-ID, und eine Arego-ID
// kostet nichts. 100 frisch erzeugte Absender von EINER Maschine hatten
// hundertmal ihre fuenf Weckrufe auf dasselbe Geraet — 500 kamen an. Die Bremse
// verbot die Flut, sie machte sie nicht unmoeglich (S12).
//
// Gebaut ist darum ein ZWEITER Schluessel: die Client-IP aus `callerIp` (1845h),
// 240 je 60 s, zusaetzlich zum Absender-Topf. KEIN Topf je Ziel — begruendet am
// Topf in server.js und in der Karte.
//
// Geprueft, jeder Fall auf einem EIGENEN Server (sonst teilen sich zwei Faelle
// ein 60-s-Fenster und der zweite misst die Reste des ersten):
//   1. Der Angriff: 50 Absender x 5 Weckrufe an EIN Ziel, alle von einer IP
//      → 240 durch, 10 abgewiesen. OHNE den Umbau kaemen alle 250 durch.
//   2. Der ehrliche Fan-out: dieselben 250 Weckrufe von 50 VERSCHIEDENEN IPs
//      → alle 250 durch. Die neue Bremse darf das grosse Haus nicht kosten.
//   3. Die NAT-Schule: 100 Geraete hinter EINER IP im Normalmass (je 2)
//      → keine Abweisung. Das ist der Massstab, an dem die 240 gewaehlt sind;
//      schlaegt es hier an, ist die Zahl falsch.
//   4. Die REIHENFOLGE, der eigentliche Kern: der Absender-Topf steht vor dem
//      IP-Topf, also zaehlt in den IP-Topf nur, was ein Absender durchbekommt.
//      Ein Geraet feuert 100 gleichzeitig (5 kommen durch) — danach muessen von
//      derselben IP noch 235 weitere durchgehen, nicht bloss 140. Sonst frisst
//      der Fan-out EINES Geraets das Kontingent der ganzen Schule.
//   5. Dasselbe wie 1 an /push/call.
//   6. Wer NUR das eigene Geraet weckt, bekommt keinen IP-Topf: /push/sync-wakeup
//      laesst 250 von einer IP durch, und der Test-Weckruf geht auch dann noch,
//      wenn der Weckruf-Topf derselben IP schon leer ist. Seit 1883 sind die 50
//      Absender Geraete DESSELBEN Kontos — ein Fremder kaeme dort gar nicht mehr
//      bis zum Topf (sync-wakeup-auth.smoke.mjs). Der Fall misst damit genau das,
//      was er im Titel sagt: der EIGENE Fan-out bleibt ungebremst.
//
// GEGENGEPROBT, sonst heisst gruen hier nichts:
//   * Beide IP-Toepfe ausgebaut (Absender-Toepfe unveraendert) → rot in Punkt 1
//     mit 250 statt 240, also genau der Zahl aus dem Befund. Die Punkte 2, 3 und
//     6 bleiben dabei gruen — sie sind die Gegenrichtung und sollen es.
//   * IP-Topf VOR den Absender-Topf gezogen (der naheliegende Fehlbau) → rot in
//     Punkt 4 mit 233 statt 235. Der Wert des Fehlbaus haengt am Zufall der
//     Ankunftszeit: die billige Vorpruefung vor dem `await` faengt den Grossteil
//     des Schubs schon ab, es rutschen nur ein paar Anfragen bis zur Platz-Nahme
//     durch. Der GESUNDE Wert ist dagegen fest — in den IP-Topf zaehlen genau die
//     5, die `takeRateSlot` durchlaesst (3 von 3 Laeufen: 235; der Pruefer hat
//     es unabhaengig noch einmal dreimal gefahren, ebenfalls dreimal 235). Die
//     Zusicherung flackert also nicht, nur der Abstand zum Fehlbau ist mal
//     groesser, mal kleiner.
//
// DIE GRENZE VON PUNKT 4, ausdruecklich, damit sie niemand spaeter fuer mehr
// nimmt, als sie ist: dieser Punkt sichert die GESUNDE Richtung fest und die
// kranke nur wahrscheinlich. Ein Fehlbau, bei dem zufaellig genau 5 Anfragen bis
// zur Platz-Nahme durchrutschen, ergaebe ebenfalls 235 und kaeme durch. Das
// laesst sich hier nicht abstellen — wieviele Anfragen die billige Vorpruefung
// vor dem `await` passieren, entscheidet die Ankunftszeit und nicht der Test.
// Wer die Reihenfolge umbaut, verlaesst sich darum nicht auf diesen Punkt
// allein, sondern liest sie im Code nach.
//
// NICHT gefahren: /push/reminders. Der Endpunkt prueft mit `verifyEcdsaSignature`
// und verlangt dafuer eine per WebSocket angemeldete Identitaet — hier waere das
// halbe Anmelde-Geruest noetig, um eine Abwesenheit zu zeigen. Er hat keinen
// IP-Topf, weil keiner eingebaut wurde (er weckt nur das eigene Geraet). Der
// Pruefer hat die Abwesenheit einmalig gemessen (10 angemeldete Geraete x 30
// Abgleiche von EINER Adresse, alle 300 angenommen) — eine Messung von damals,
// keine stehende Wache: baut jemand dort einen IP-Topf ein, faellt es hier nicht
// auf.
//
// Run: node signaling-server/push-wakeup-ip-slot.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const IP_MAX = 240;   // je Client-IP und 60 s, an /push/wakeup wie an /push/call
const SENDER_MAX = 5; // je Arego-ID und 60 s (Bestand)

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
const count = (statuses, s) => statuses.filter((x) => x === s).length;

async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// Mirrors sendWakeup / sendSyncWakeup (2955 B/C): the v2 string names
// the route and, for /push/wakeup, covers kind, test and delay_ms.
async function signPair(sender, targetId, extra = {}, route = 'push-wakeup') {
  const timestamp = new Date().toISOString();
  const kind = 'message';
  const fields = route === 'push-wakeup'
    ? [sender.id, targetId, timestamp, kind, extra.test === true ? '1' : '0', String(Math.floor(Number(extra.delay_ms)) || 0)]
    : [sender.id, targetId, timestamp];
  return {
    device_id: sender.id, target_device_id: targetId, kind, public_key_jwk: sender.jwk, sig_v: 2,
    signature: await sign(sender, `aregoland/${route}/v2|${fields.join('|')}`), timestamp, ...extra,
  };
}
// Mirrors sendCallPush (v2): id, target, room, callType, ts.
async function signCall(caller, targetId, room) {
  const timestamp = new Date().toISOString();
  return {
    device_id: caller.id, target_device_id: targetId, room, permit: null, public_key_jwk: caller.jwk, sig_v: 2,
    signature: await sign(caller, `aregoland/push-call/v2|${caller.id}|${targetId}|${room}|audio|${timestamp}`), timestamp,
  };
}


// One server per case. The 60 s windows must not carry over between cases.
async function withServer(label, fn) {
  const port = await smokePort();
  const db = smokeDbPath(`push-wakeup-ip-slot-${label}.db`);
  const base = `http://127.0.0.1:${port}`;
  for (const p of [db, db + '-wal', db + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [];
  child.stdout.on('data', (b) => out.push(['out', b.toString()]));
  child.stderr.on('data', (b) => out.push(['err', b.toString()]));
  let exited = null;
  child.on('exit', (code, signal) => { exited = { code, signal }; });
  // `ip` is what nginx would deposit as X-Real-IP — callerIp reads that first.
  const post = async (path, body, ip) => {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(ip ? { 'X-Real-IP': ip } : {}) },
      body: JSON.stringify(body),
    });
    return r.status;
  };
  try {
    const deadline = Date.now() + 8000;
    for (;;) {
      if (exited) throw new Error(`server exited at start (code=${exited.code}, signal=${exited.signal})`);
      if (Date.now() > deadline) throw new Error('server not ready');
      try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    await fn(post);
  } catch (e) {
    for (const [s, l] of out.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw e;
  } finally {
    child.kill('SIGKILL');
    for (const p of [db, db + '-wal', db + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }
}

// n senders, each firing `per` wakeups at `target`. Bodies are signed up front
// and then fired together, so the server sees them concurrently.
async function fanOut(post, path, senders, target, per, ipFor) {
  const bodies = [];
  for (const [i, s] of senders.entries()) {
    for (let k = 0; k < per; k++) {
      bodies.push([
        path === '/push/call' ? await signCall(s, target.id, `room-1845e-${i}-${k}`)
          : await signPair(s, target.id, {}, path === '/push/sync-wakeup' ? 'push-sync-wakeup' : 'push-wakeup'),
        ipFor(i),
      ]);
    }
  }
  return Promise.all(bodies.map(([b, ip]) => post(path, b, ip)));
}

let failed = false;
try {
  const target = await makeIdentityWide();

  // 1) Der Angriff aus 1845d: viele wegwerfbare Kennungen, EINE Maschine.
  await withServer('attack', async (post) => {
    const senders = await Promise.all(Array.from({ length: 50 }, () => makeIdentityWide()));
    const st = await fanOut(post, '/push/wakeup', senders, target, SENDER_MAX, () => '198.51.100.7');
    assertEq(st.length, 250, '1 requests fired');
    assertEq(count(st, 200), IP_MAX, '1 one IP, 50 fresh senders accepted');
    assertEq(count(st, 429), 250 - IP_MAX, '1 one IP, 50 fresh senders rejected');
  });

  // 2) Der ehrliche Fan-out: dieselbe Menge, aber echt verschiedene Herkunft.
  await withServer('fanout', async (post) => {
    const senders = await Promise.all(Array.from({ length: 50 }, () => makeIdentityWide()));
    const st = await fanOut(post, '/push/wakeup', senders, target, SENDER_MAX, (i) => `203.0.113.${i + 1}`);
    assertEq(count(st, 200), 250, '2 fifty separate IPs accepted');
    assertEq(count(st, 429), 0, '2 fifty separate IPs rejected');
  });

  // 3) Die NAT-Schule — der Massstab, an dem die Zahl gewaehlt ist.
  await withServer('school', async (post) => {
    const senders = await Promise.all(Array.from({ length: 100 }, () => makeIdentityWide()));
    const st = await fanOut(post, '/push/wakeup', senders, target, 2, () => '198.51.100.99');
    assertEq(count(st, 200), 200, '3 NAT school of 100 devices accepted');
    assertEq(count(st, 429), 0, '3 NAT school of 100 devices rejected');
  });

  // 4) Die Reihenfolge: ein Schub eines Geraets darf die IP nicht leerfressen.
  await withServer('order', async (post) => {
    const IP = '198.51.100.55';
    const loud = await makeIdentityWide();
    const targets = await Promise.all(Array.from({ length: 100 }, () => makeIdentityWide()));
    const burst = await Promise.all(targets.map((t) => signPair(loud, t.id)));
    const burstSt = await Promise.all(burst.map((b) => post('/push/wakeup', b, IP)));
    assertEq(count(burstSt, 200), SENDER_MAX, '4 single device burst accepted');
    assertEq(count(burstSt, 429), 100 - SENDER_MAX, '4 single device burst rejected');
    // Nur die 5 durchgekommenen duerfen den IP-Topf belastet haben, nicht alle 100.
    const rest = await Promise.all(Array.from({ length: 47 }, () => makeIdentityWide()));
    const restSt = await fanOut(post, '/push/wakeup', rest, target, SENDER_MAX, () => IP);
    assertEq(count(restSt, 200), 235, '4 neighbours after the burst accepted');
    assertEq(count(restSt, 429), 0, '4 neighbours after the burst rejected');
    // 5 + 235 = 240, der Topf ist jetzt genau leer.
    const over = await makeIdentityWide();
    assertEq(await post('/push/wakeup', await signPair(over, target.id), IP), 429, '4 one past the cap');
  });

  // 5) Dasselbe am Anruf-Push.
  await withServer('call', async (post) => {
    const callers = await Promise.all(Array.from({ length: 50 }, () => makeIdentityWide()));
    const st = await fanOut(post, '/push/call', callers, target, SENDER_MAX, () => '198.51.100.8');
    assertEq(count(st, 200), IP_MAX, '5 call, one IP, 50 fresh callers accepted');
    assertEq(count(st, 429), 250 - IP_MAX, '5 call, one IP, 50 fresh callers rejected');
  });

  // 6) Wer nur sich selbst weckt, bekommt keinen IP-Topf.
  await withServer('self', async (post) => {
    const IP = '198.51.100.9';
    const senders = await Promise.all(Array.from({ length: 50 }, () => makeIdentityWide()));
    // 1883: Der stille Abgleich-Weckruf trifft nur EIGENE Geraete. Ein Konto mit
    // 51 Geraeten ist der einzige ehrliche Weg, 250 davon auf ein Ziel zu
    // schicken — genau der Fan-out, den die IP-Bremse nicht kosten darf.
    const SELF_HASH = 'eudi-hash-1845e-eigener-fanout';
    for (const d of [target, ...senders]) {
      const st = await post('/identity/link', await signIdentityLink(d, SELF_HASH), IP);
      if (st !== 200) throw new Error(`FAIL 6 setup: link ${d.id} → ${st}`);
    }
    const st = await fanOut(post, '/push/sync-wakeup', senders, target, SENDER_MAX, () => IP);
    assertEq(count(st, 200), 250, '6 sync-wakeup, one IP, 50 senders accepted');
    assertEq(count(st, 429), 0, '6 sync-wakeup, one IP, 50 senders rejected');
    // Weckruf-Topf derselben IP leerfahren ...
    const floods = await Promise.all(Array.from({ length: 48 }, () => makeIdentityWide()));
    const floodSt = await fanOut(post, '/push/wakeup', floods, target, SENDER_MAX, () => IP);
    assertEq(count(floodSt, 200), IP_MAX, '6 wakeup pot drained');
    // ... der Test-Weckruf ans EIGENE Geraet geht trotzdem, er hat seinen eigenen Topf.
    const self = await makeIdentityWide();
    const selfTest = await signPair(self, self.id, { test: true });
    assertEq(await post('/push/wakeup', selfTest, IP), 200, '6 own test wakeup past a drained IP pot');
  });

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
