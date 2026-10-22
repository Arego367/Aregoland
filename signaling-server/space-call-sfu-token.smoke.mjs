// Smoke-Test für Aufgabe 529b — Server-Relay-Strecke für SFU-Token + Cap.
//
// Aufgabe 529 (Aras-Entscheid 528i): Das Groß-Gruppen-Video läuft über die SFU
// des EIGENEN Haus-Knotens. Der Signaling-Server relayt die SFU-Token-Anfrage
// eines Call-Teilnehmers an die SFU-Knoten des Space und routet die Antwort
// zurück — er stellt selbst KEIN Token aus und sieht keinen Medien-Inhalt.
//
// Bringt den Server in einem Sub-Prozess hoch, claimt einen Knoten mit
// SFU-Inserat und prüft:
//  1. `space_call_joined` trägt `sfuAvailable`/`sfuThreshold`, sobald ein
//     SFU-Knoten des Space online ist; ohne Knoten `sfuAvailable:false`.
//  2. SICHERHEIT: Die an den Knoten relayte `identity` ist IMMER die server-
//     verifizierte deviceId der Session — ein vom Client mitgeschickter
//     (gefälschter) Identitäts-Wert wird verworfen (kein SFU-Room-Spoofing).
//  3. Relay-Round-Trip: Der Knoten antwortet mit `space_call_sfu_token`, der
//     Server routet es per requestId an genau den anfragenden Client;
//     `targetId` ist die server-gestempelte identity.
//  4. Ohne SFU-Knoten: Token-Anfrage → `sfu_unavailable`.
//  5. CAP: Ohne SFU-Knoten bleibt der Cap bei 8 (9. Joiner → call_full); mit
//     SFU-Knoten darf der Call über 8 wachsen.
//  7. 3510ew: ONE SFU server per call — with a second SFU node (a traffic
//     node, preferred) and a room-scoped one: `joined` names the traffic node,
//     every token request of the call goes to it alone (the other nodes get
//     none, so none can answer for it); when it goes, the next
//     eligible node takes the call's requests; the scoped node never.
//  8. 3510ex: the call's server goes mid-call → the participants are told
//     the call moved (`space_call_sfu_moved`, the next server's address); the
//     last eligible server goes → nothing is said (the app falls back).
//
// Lauf: `node signaling-server/space-call-sfu-token.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { verankereHaus, gebundeneHausKennung, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-sfu-token-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function signKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

// Knoten pairen + claimen — wie space-node-routing.smoke.mjs.
async function pairAndClaimNode({ spaceId, founder, founderIdentity, label, scopedRooms = [] }) {
  const identity = await generateIdentity();
  const token = generateToken();
  const announceTs = Date.now();
  const announceSig = await signKey(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token, public_key: identity.publicKeyJwk, label, signature: announceSig, timestamp: announceTs }),
  });
  assertTrue(res.status === 200, `announce ${label} → ${res.status}`);
  const claimTs = Date.now();
  const claimSig = await signKey(founderIdentity.privateKey, `claim|${token}|${spaceId}|${founder}|${claimTs}`);
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': founder },
    body: JSON.stringify({ token, space_id: spaceId, scoped_rooms: scopedRooms, label, claimed_by: founder, signature: claimSig, timestamp: claimTs }),
  });
  assertTrue(res.status === 200, `claim ${label} → ${res.status}`);
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: identity.privateKey })).json();
  return { identity, node };
}

// Simuliert den SFU-Knoten-Daemon: node_auth mit `sfu`-Inserat, lauscht auf
// relayte `space_call_sfu_token_request` und antwortet mit einem (Fake-)Token.
// Merkt die relayte `identity` jeder Anfrage für die Spoofing-Prüfung.
async function startFakeSfuDaemon(identity, node, sfu, kind = 'main') {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const relayedRequests = [];
  const relayedKicks = [];
  const relayedMutes = [];
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.type === 'space_call_sfu_kick') { relayedKicks.push(m); return; }
    if (m.type === 'space_call_sfu_mute') { relayedMutes.push(m); return; }
    if (m.type === 'space_call_sfu_token_request') {
      relayedRequests.push(m);
      // Daemon stellt Token auf die (server-gestempelte) identity aus.
      ws.send(JSON.stringify({
        type: 'space_call_sfu_token',
        spaceId: m.spaceId,
        targetId: m.identity,
        requestId: m.requestId,
        url: sfu.url,
        room: `space-call:${m.spaceId}`,
        token: `FAKE-TOKEN-FOR-${m.identity}`,
      }));
    }
  });
  const ts = Date.now();
  const sig = await signKey(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig, sfu, kind }));
  // node_auth_ok abwarten.
  await new Promise((r, j) => {
    const tmo = setTimeout(() => j(new Error('node_auth_ok timeout')), 3000);
    const on = (raw) => { try { const m = JSON.parse(raw.toString()); if (m.type === 'node_auth_ok') { clearTimeout(tmo); ws.off('message', on); r(); } } catch {} };
    ws.on('message', on);
  });
  return { ws, relayedRequests, relayedKicks, relayedMutes, close: () => { try { ws.close(); } catch {} } };
}

// Öffnet eine WS, authentifiziert signiert und joint space-call:<spaceId>.
function openMember(spaceId, identity) {
  const ws = new WebSocket(WS_URL);
  const log = [];
  let resolveJoin;
  const handle = {
    ws, log, identity,
    send: (obj) => ws.send(JSON.stringify(obj)),
    received: (type) => log.find(m => m.type === type),
    joinedMsg: () => log.find(m => m.type === 'space_call_joined'),
    waitJoined: new Promise(r => { resolveJoin = r; }),
    close: () => { try { ws.close(); } catch {} },
  };
  let joined = false;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    log.push(m);
    if (m.type === 'auth_ok' && !joined) {
      joined = true;
      ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
    }
    if (m.type === 'space_call_joined' || m.type === 'space_call_error') resolveJoin(m);
  });
  ws.on('error', () => {});
  ws.on('open', async () => {
    // 2955bs: Nachweis an genau diese Leitung gebunden (auth_v 3).
    const proof = await lineProof(ws, { id: identity.deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
    ws.send(JSON.stringify({ type: 'auth', ...proof }));
  });
  return handle;
}

async function run() {
  // 1273 Schritt R: Der Server nimmt einen Knoten nur von jemandem an, der dem
  // Haus nachweislich angehört. Der Gründer muss dafür VOR dem Start feststehen
  // (seine Stufe kommt per Hand-Freischaltung, sonst scheitert schon der
  // Anker-Weg am Alters-Riegel) und sein Haus verankert sein.
  const founderIdentity = await generateIdentity();
  const FOUNDER = founderIdentity.deviceId;
  // The member pool (see below) — created before the start, because 2945o
  // gates every anchored house by its level ({18}): the members need a level
  // from the manual list, which the server reads at start.
  const mitgliedsVorrat = [];
  for (let i = 0; i < 32; i++) mitgliedsVorrat.push(await generateIdentity());

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([FOUNDER, ...mitgliedsVorrat.map((m) => m.deviceId)].map((id) => [id, 18]))),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  let daemon = null;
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
      await sleep(100);
    }
    if (!ready) throw new Error('server not ready');

    const SFU_SPACE = gebundeneHausKennung(FOUNDER, 'sfu-529b');      // hat einen SFU-Knoten
    const NOSFU_SPACE = gebundeneHausKennung(FOUNDER, 'nosfu-529b');  // kein Knoten
    const SFU = { url: 'wss://node.example.local:7880', threshold: 6 };

    // Founder online (Server prüft claim-Signaturen gegen den live-Pubkey).
    sockets.push(await online(TEST_PORT, { id: FOUNDER, jwk: founderIdentity.publicKeyJwk, priv: founderIdentity.privateKey }, { fsk: 18 }));

    await verankereHaus(BASE, SFU_SPACE, FOUNDER, founderIdentity);
    await verankereHaus(BASE, NOSFU_SPACE, FOUNDER, founderIdentity);

    // ── 1660: der Anruf-Beitritt haengt an der ZUGEHOERIGKEIT ───────────────
    //
    // Seit Card 6.120 ist er fail-closed: ohne publizierte Anwesenheits-Liste
    // kommt ausser dem Gruender niemand hinein, und die Abweisung ist STILL —
    // `waitJoined` unten wartete sonst unbegrenzt. Die Mitglieder dieses Laufs
    // sind darum ein VORRAT, der vor dem ersten Beitritt einmal publiziert
    // wird; jeder Beitritt zieht das naechste. Ein Nachpublizieren je Mitglied
    // waere derselbe Aufbau, nur mit einer Versions-Zahl, die in derselben
    // Millisekunde zweimal vergeben werden koennte.
    //
    // Der Vorrat ist bewusst knapp bemessen und wirft, wenn er leer ist: ein
    // stilles Nachlegen machte aus einem vergessenen Mitglied wieder das
    // unbegrenzte Warten von oben.
    const naechstesMitglied = () => {
      const m = mitgliedsVorrat.shift();
      if (!m) throw new Error('Mitglieds-Vorrat leer — mehr Beitritte als publizierte Anwesende (1660)');
      return m;
    };
    for (const raum of [SFU_SPACE, NOSFU_SPACE]) {
      await publiziereAnwesenheitsListe(BASE, raum, FOUNDER, founderIdentity,
        mitgliedsVorrat.map((m) => m.deviceId));
    }

    const { identity: nodeIdentity, node } = await pairAndClaimNode({ spaceId: SFU_SPACE, founder: FOUNDER, founderIdentity, label: 'sfu-node' });

    // ── 1a. Ohne SFU-Knoten: space_call_joined → sfuAvailable:false ──────────
    await check('ohne SFU-Knoten: space_call_joined trägt sfuAvailable=false', async () => {
      const a = openMember(NOSFU_SPACE, naechstesMitglied());
      const jm = await a.waitJoined;
      assertTrue(jm.type === 'space_call_joined', 'space_call_joined erwartet');
      assertTrue(jm.sfuAvailable === false, `sfuAvailable=false erwartet, war ${jm.sfuAvailable}`);
      assertTrue(jm.sfuThreshold === null, `sfuThreshold=null erwartet, war ${jm.sfuThreshold}`);
      a.close();
    });

    // ── 4. Ohne SFU-Knoten: Token-Anfrage → sfu_unavailable ─────────────────
    await check('ohne SFU-Knoten: Token-Anfrage → sfu_unavailable', async () => {
      const a = openMember(NOSFU_SPACE, naechstesMitglied());
      await a.waitJoined;
      a.send({ type: 'space_call_sfu_token_request', spaceId: NOSFU_SPACE, requestId: 'r-nosfu' });
      await sleep(250);
      const tok = a.received('space_call_sfu_token');
      assertTrue(!!tok, 'space_call_sfu_token-Antwort erwartet');
      assertTrue(tok.error === 'sfu_unavailable', `error=sfu_unavailable erwartet, war ${JSON.stringify(tok)}`);
      a.close();
    });

    // SFU-Knoten-Daemon hochfahren.
    daemon = await startFakeSfuDaemon(nodeIdentity, node, SFU);
    await sleep(150);

    // ── 1b. Mit SFU-Knoten: space_call_joined → sfuAvailable/threshold ──────
    await check('mit SFU-Knoten: space_call_joined trägt sfuAvailable=true + threshold', async () => {
      const a = openMember(SFU_SPACE, naechstesMitglied());
      const jm = await a.waitJoined;
      assertTrue(jm.sfuAvailable === true, `sfuAvailable=true erwartet, war ${jm.sfuAvailable}`);
      assertTrue(jm.sfuThreshold === SFU.threshold, `sfuThreshold=${SFU.threshold} erwartet, war ${jm.sfuThreshold}`);
      assertTrue(jm.sfuUrl === SFU.url, `sfuUrl erwartet, war ${jm.sfuUrl}`);
      a.close();
    });

    // ── 2+3. Identity-Stempelung + Relay-Round-Trip ─────────────────────────
    await check('Token-Anfrage: identity server-gestempelt (Spoofing verworfen) + Round-Trip', async () => {
      const member = naechstesMitglied();
      const a = openMember(SFU_SPACE, member);
      await a.waitJoined;
      const before = daemon.relayedRequests.length;
      // Client schickt eine GEFÄLSCHTE identity mit — muss verworfen werden.
      a.send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-spoof', identity: 'AC-EVIL-FORGED' });
      await sleep(300);
      const relayed = daemon.relayedRequests.slice(before);
      assertTrue(relayed.length === 1, `genau 1 relayte Anfrage erwartet, waren ${relayed.length}`);
      assertTrue(relayed[0].identity === member.deviceId, `relayte identity muss die Session-deviceId sein, war ${relayed[0].identity}`);
      assertTrue(relayed[0].identity !== 'AC-EVIL-FORGED', 'gefälschte identity darf NICHT durchgereicht werden');
      const tok = a.received('space_call_sfu_token');
      assertTrue(!!tok && !tok.error, `Token-Antwort ohne Fehler erwartet, war ${JSON.stringify(tok)}`);
      assertTrue(tok.targetId === member.deviceId, `targetId muss server-gestempelte identity sein, war ${tok.targetId}`);
      assertTrue(tok.url === SFU.url && typeof tok.token === 'string' && tok.token.length > 0, 'url+token erwartet');
      assertTrue(tok.requestId === 'r-spoof', `requestId zurückgeroutet erwartet, war ${tok.requestId}`);
      a.close();
    });

    // 3299: the admission ticket travels to the node opaque — known fields
    // only; junk does not reach the node's line.
    await check('3299: das Eintrittskarten-Feld geht unverändert zum Knoten, Müll nicht', async () => {
      const member = naechstesMitglied();
      const a = openMember(SFU_SPACE, member);
      await a.waitJoined;
      const before = daemon.relayedRequests.length;
      const ticket = { v: 1, space_id: SFU_SPACE, device_id: member.deviceId, exp: Date.now() + 3600_000, signature: 'c2lnbmF0dXJl', extra: 'drop-me' };
      a.send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-ticket', admission: ticket });
      a.send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-junk', admission: { v: 1, signature: 'x'.repeat(5000) } });
      await sleep(300);
      const relayed = daemon.relayedRequests.slice(before);
      assertTrue(relayed.length === 2, `zwei relayte Anfragen erwartet, waren ${relayed.length}`);
      const { extra, ...known } = ticket;
      assertTrue(JSON.stringify(relayed[0].admission) === JSON.stringify(known), `Karte unverändert (ohne Fremdfeld) erwartet, war ${JSON.stringify(relayed[0].admission)}`);
      assertTrue(!('admission' in relayed[1]), 'Müll darf den Knoten nicht erreichen');
      a.close();
    });

    // ── 5a. Mit SFU-Knoten: Call darf über 8 wachsen ────────────────────────
    await check('mit SFU-Knoten: 9. Joiner wird aufgenommen (Cap > 8)', async () => {
      const members = [];
      for (let i = 0; i < 9; i++) {
        const m = openMember(SFU_SPACE, naechstesMitglied());
        const jm = await m.waitJoined;
        members.push(m);
        assertTrue(jm.type === 'space_call_joined', `Joiner ${i + 1} sollte joinen (SFU aktiv), war ${jm.type}/${jm.error}`);
      }
      for (const m of members) m.close();
      await sleep(200);
    });

    // ── 6. SFU-Moderation: Kick/Mute werden an den SFU-Knoten relayt (529g) ──
    // Erster Joiner = Moderator (fail-open ohne publizierte Mod-Allowlist). Er
    // kickt/mutet einen weiteren Teilnehmer; der Server muss eine server-
    // gestempelte Anweisung an den SFU-Knoten relayen, damit der Daemon den
    // Teilnehmer hart aus dem LiveKit-Room wirft bzw. mutet (kooperatives
    // Signaling allein reicht nicht).
    //
    // EIN persistenter Moderator über BEIDE Checks: er ist der erste Joiner des
    // frischen Calls und bleibt es. Würde jeder Check seinen eigenen Moderator
    // frisch öffnen, könnte er in einen noch nicht abgebauten Call des vorigen
    // Checks joinen (async Teardown der schließenden Sockets) — dann wäre er
    // NICHT Moderator und das Relay würde stillschweigend übersprungen (das war
    // der frühere Flake: „0 relayte Mutes"). Den Moderator-Status bestätigen wir
    // deterministisch über `moderatorId` im space_call_joined.
    const mod = openMember(SFU_SPACE, naechstesMitglied());
    {
      const jm = await mod.waitJoined;
      assertTrue(jm.type === 'space_call_joined' && jm.moderatorId === mod.identity.deviceId,
        `persistenter Moderator erwartet (frischer Call), war type=${jm.type} moderatorId=${jm.moderatorId}`);
    }

    await check('Moderator-Kick im SFU-Space wird an den SFU-Knoten relayt (identity=Ziel)', async () => {
      const victim = openMember(SFU_SPACE, naechstesMitglied());
      await victim.waitJoined;
      await sleep(100);
      const beforeKicks = daemon.relayedKicks.length;
      mod.send({ type: 'space_call_kick', spaceId: SFU_SPACE, targetId: victim.identity.deviceId });
      await sleep(300);
      const kicks = daemon.relayedKicks.slice(beforeKicks);
      assertTrue(kicks.length === 1, `genau 1 relayter SFU-Kick erwartet, waren ${kicks.length}`);
      assertTrue(kicks[0].identity === victim.identity.deviceId, `SFU-Kick identity muss das Ziel sein, war ${kicks[0].identity}`);
      // Kooperativer Pfad bleibt: das Opfer bekommt weiterhin space_call_kicked.
      assertTrue(!!victim.received('space_call_kicked'), 'space_call_kicked an das Opfer erwartet');
      victim.close();
      // Genug Zeit, bis der Kick-Cleanup den Call-State von SFU_SPACE wieder
      // abgeräumt hat, bevor der Mute-Test ihn neu aufbaut (war unter Last zu kurz).
      await sleep(400);
    });

    await check('Moderator-Mute im SFU-Space wird an den SFU-Knoten relayt (track)', async () => {
      const target = openMember(SFU_SPACE, naechstesMitglied());
      await target.waitJoined;
      await sleep(100);
      const beforeMutes = daemon.relayedMutes.length;
      mod.send({ type: 'space_call_mute_remote', spaceId: SFU_SPACE, targetId: target.identity.deviceId, track: 'video' });
      await sleep(300);
      const mutes = daemon.relayedMutes.slice(beforeMutes);
      assertTrue(mutes.length === 1, `genau 1 relayter SFU-Mute erwartet, waren ${mutes.length}`);
      assertTrue(mutes[0].identity === target.identity.deviceId, `SFU-Mute identity muss das Ziel sein, war ${mutes[0].identity}`);
      assertTrue(mutes[0].track === 'video', `track=video erwartet, war ${mutes[0].track}`);
      target.close();
      await sleep(150);
    });

    mod.close();
    await sleep(100);

    // ── 7. 3510ew: one SFU server per call ──────────────────────────────────
    const SFU2 = { url: 'wss://traffic.example.local:7880', threshold: 6 };
    const SFU3 = { url: 'wss://scoped.example.local:7880', threshold: 6 };
    const n2 = await pairAndClaimNode({ spaceId: SFU_SPACE, founder: FOUNDER, founderIdentity, label: 'traffic-node' });
    const n3 = await pairAndClaimNode({ spaceId: SFU_SPACE, founder: FOUNDER, founderIdentity, label: 'scoped-node', scopedRooms: ['raum-x'] });
    const scoped = await startFakeSfuDaemon(n3.identity, n3.node, SFU3);
    const traffic = await startFakeSfuDaemon(n2.identity, n2.node, SFU2, 'traffic');
    await sleep(150);
    const calls = [];
    await check('3510ew: joined names the traffic node (preferred), the scoped one never', async () => {
      const a = openMember(SFU_SPACE, naechstesMitglied());
      const jm = await a.waitJoined;
      calls.push(a);
      assertTrue(jm.sfuUrl === SFU2.url, `sfuUrl des Verkehrs-Knotens erwartet, war ${jm.sfuUrl}`);
    });
    await check('3510ew: every token request of the call goes to that one node only', async () => {
      const b = openMember(SFU_SPACE, naechstesMitglied());
      await b.waitJoined;
      calls.push(b);
      const before = { main: daemon.relayedRequests.length, scoped: scoped.relayedRequests.length, traffic: traffic.relayedRequests.length };
      calls[0].send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-ew-a' });
      b.send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-ew-b' });
      await sleep(400);
      assertTrue(traffic.relayedRequests.length - before.traffic === 2, `2 Anfragen am Verkehrs-Knoten erwartet, waren ${traffic.relayedRequests.length - before.traffic}`);
      assertTrue(daemon.relayedRequests.length === before.main && scoped.relayedRequests.length === before.scoped, 'die anderen Knoten bekommen keine');
      const ta = calls[0].log.find((m) => m.type === 'space_call_sfu_token' && m.requestId === 'r-ew-a');
      const tb = b.log.find((m) => m.type === 'space_call_sfu_token' && m.requestId === 'r-ew-b');
      assertTrue(ta?.url === SFU2.url && tb?.url === SFU2.url, `beide auf demselben Server erwartet, waren ${ta?.url} / ${tb?.url}`);
    });
    await check('3510ew: another node, never asked, cannot answer for the call', async () => {
      traffic.ws.removeAllListeners('message'); // the pinned node stays silent now
      calls[0].send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-ew-silent' });
      await sleep(200);
      // The other main node tries to answer with a guessed request id — it was never asked.
      daemon.ws.send(JSON.stringify({ type: 'space_call_sfu_token', spaceId: SFU_SPACE, requestId: 'r-ew-silent', url: SFU.url, room: 'x', token: 'FOREIGN' }));
      await sleep(300);
      assertTrue(!calls[0].log.some((m) => m.type === 'space_call_sfu_token' && m.requestId === 'r-ew-silent'), 'keine fremde Antwort beim Teilnehmer');
    });
    await check('3510ew: the pinned node goes → the next eligible one takes the requests, the scoped one never', async () => {
      traffic.close();
      await sleep(300);
      const before = { main: daemon.relayedRequests.length, scoped: scoped.relayedRequests.length };
      calls[1].send({ type: 'space_call_sfu_token_request', spaceId: SFU_SPACE, requestId: 'r-ew-next' });
      await sleep(400);
      assertTrue(daemon.relayedRequests.length - before.main === 1 && scoped.relayedRequests.length === before.scoped,
        `die Anfrage am Haupt-Knoten erwartet (${daemon.relayedRequests.length - before.main}), keine am Raum-Knoten (${scoped.relayedRequests.length - before.scoped})`);
    });
    await check('3510ex: the call\'s server went → the participants hear it moved, to the next server', async () => {
      const moved = calls.map((c) => c.log.find((m) => m.type === 'space_call_sfu_moved'));
      assertTrue(moved.every((m) => m && m.spaceId === SFU_SPACE && m.sfuUrl === SFU.url), `space_call_sfu_moved mit der Adresse des Haupt-Knotens bei beiden erwartet, war ${JSON.stringify(moved)}`);
    });
    await check('3510ex: the last eligible server goes → no move is announced', async () => {
      const before = calls.map((c) => c.log.filter((m) => m.type === 'space_call_sfu_moved').length);
      daemon.close();
      await sleep(400);
      const after = calls.map((c) => c.log.filter((m) => m.type === 'space_call_sfu_moved').length);
      assertTrue(JSON.stringify(before) === JSON.stringify(after), `keine neue Umzugs-Meldung erwartet (${before} → ${after})`);
    });
    for (const c of calls) c.close();
    scoped.close();
    await sleep(200);

    // ── 5b. Ohne SFU-Knoten: Cap bleibt 8 ───────────────────────────────────
    await check('ohne SFU-Knoten: 9. Joiner bekommt call_full (Cap = 8)', async () => {
      const members = [];
      let ninth = null;
      for (let i = 0; i < 9; i++) {
        const m = openMember(NOSFU_SPACE, naechstesMitglied());
        const jm = await m.waitJoined;
        members.push(m);
        if (i < 8) assertTrue(jm.type === 'space_call_joined', `Joiner ${i + 1} sollte joinen, war ${jm.type}`);
        else ninth = jm;
      }
      assertTrue(ninth && ninth.type === 'space_call_error' && ninth.error === 'call_full',
        `9. Joiner → call_full erwartet, war ${JSON.stringify(ninth)}`);
      for (const m of members) m.close();
      await sleep(200);
    });

  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close?.(); } catch {} }
    if (daemon) daemon.close();
    child.kill('SIGKILL');
  }

  console.log(failures === 0 ? '\nAlle SFU-Token-Relay-Checks bestanden.' : `\n${failures} Check(s) fehlgeschlagen.`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
