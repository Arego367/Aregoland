// Smoke test 3510fl (3510fa piece 2) — a house call over two of the house's
// servers: who carries which participant, and the link between the servers.
//
// The server in a sub-process, fake SFU node daemons (node_auth with an SFU
// advert, they answer token and forward-token requests). Measured:
//   1. capacity 2, both servers able to forward: the first two participants
//      go to the call's server, the third to the second server; both servers
//      are linked (`node_call_link`, each naming the other)
//   2. a server that cannot forward yet (no forwarder): the call stays on one
//      server, overfull as before — no split, no link
//   3. the forwarder's token: the second server asks for one of the first's
//      room, the first is asked (for that node) and its answer reaches the
//      asker alone; a server without a link gets none
//   4. the second server goes: its participant is told to move, the first
//      server hears the link is gone
//   5. (3510fo) the moved participant's next token is for the remaining
//      server; the second server comes back: the next participant over
//      capacity goes to it, and the two are linked again
//   3b. (3510fn) mute and kick by the moderator reach BOTH servers of the
//      split call — the participant sits on one, its forwarded copy on the
//      other; no server of another house gets them
//
// Run: `node signaling-server/space-call-net.smoke.mjs`.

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
const TEST_DB = smokeDbPath('space-call-net-smoke.db');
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
  const frames = [];
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    frames.push(m);
    if (m.type === 'node_call_forward_token_request' && m.for_node_id) {
      // 3510fl: this server mints the forwarder's token of its own room.
      ws.send(JSON.stringify({ type: 'node_call_forward_token', request_id: m.request_id, url: sfu.url, token: `FWD-TOKEN-${node.id}-FOR-${m.for_node_id}` }));
      return;
    }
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
  return { ws, frames, node, relayedRequests, relayedKicks, relayedMutes, close: () => { try { ws.close(); } catch {} } };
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
  const founderIdentity = await generateIdentity();
  const FOUNDER = founderIdentity.deviceId;
  const pool = [];
  for (let i = 0; i < 12; i++) pool.push(await generateIdentity());
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([FOUNDER, ...pool.map((m) => m.deviceId)].map((id) => [id, 18]))),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  const daemons = [];
  const members = [];
  try {
    const deadline = Date.now() + 8000;
    let ready = false;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await sleep(100);
    }
    if (!ready) throw new Error('server not ready');
    const NET = gebundeneHausKennung(FOUNDER, 'net-3510fl');
    const ONE = gebundeneHausKennung(FOUNDER, 'one-3510fl');
    await online(TEST_PORT, { id: FOUNDER, jwk: founderIdentity.publicKeyJwk, priv: founderIdentity.privateKey }, { fsk: 18 });
    for (const h of [NET, ONE]) {
      await verankereHaus(BASE, h, FOUNDER, founderIdentity);
      await publiziereAnwesenheitsListe(BASE, h, FOUNDER, founderIdentity, pool.map((m) => m.deviceId));
    }
    const next = () => pool.shift();
    const S1 = { url: 'wss://one.example/sfu', threshold: 2, capacity: 2, forward: true };
    const S2 = { url: 'wss://two.example/sfu', threshold: 2, capacity: 2, forward: true };
    const n1 = await pairAndClaimNode({ spaceId: NET, founder: FOUNDER, founderIdentity, label: 'one' });
    const n2 = await pairAndClaimNode({ spaceId: NET, founder: FOUNDER, founderIdentity, label: 'two' });
    const d1 = await startFakeSfuDaemon(n1.identity, n1.node, S1);
    daemons.push(d1);
    await sleep(100);
    const d2 = await startFakeSfuDaemon(n2.identity, n2.node, S2);
    daemons.push(d2);
    await sleep(150);
    const tokenOf = async (m, rid) => {
      m.send({ type: 'space_call_sfu_token_request', spaceId: m.space, requestId: rid });
      for (let i = 0; i < 40; i++) { const t = m.log.find((x) => x.type === 'space_call_sfu_token' && x.requestId === rid); if (t) return t; await sleep(25); }
      return null;
    };
    const join = async (space) => { const m = openMember(space, next()); m.space = space; await m.waitJoined; members.push(m); return m; };

    await check('1. capacity 2: two on the call\'s server, the third on the second; the servers linked', async () => {
      const a = await join(NET), b = await join(NET), c = await join(NET);
      const [ta, tb, tc] = [await tokenOf(a, 'ra'), await tokenOf(b, 'rb'), await tokenOf(c, 'rc')];
      assertTrue(ta?.url === S1.url && tb?.url === S1.url, `a, b auf Server 1 erwartet, waren ${ta?.url} / ${tb?.url}`);
      assertTrue(tc?.url === S2.url, `c auf Server 2 erwartet, war ${tc?.url}`);
      await sleep(100);
      const l1 = d1.frames.find((f) => f.type === 'node_call_link');
      const l2 = d2.frames.find((f) => f.type === 'node_call_link');
      assertTrue(l1?.peer?.node_id === n2.node.id && l1.peer.url === S2.url, `Server 1 kennt Server 2 (${JSON.stringify(l1)})`);
      assertTrue(l2?.peer?.node_id === n1.node.id && l2.peer.url === S1.url && l2.room === `space-call:${NET}`, `Server 2 kennt Server 1 (${JSON.stringify(l2)})`);
    });

    await check('2. a server that cannot forward yet: no split, no link', async () => {
      const o1 = await pairAndClaimNode({ spaceId: ONE, founder: FOUNDER, founderIdentity, label: 'o1' });
      const o2 = await pairAndClaimNode({ spaceId: ONE, founder: FOUNDER, founderIdentity, label: 'o2' });
      const e1 = await startFakeSfuDaemon(o1.identity, o1.node, { ...S1, url: 'wss://o1.example/sfu', forward: false });
      daemons.push(e1);
      await sleep(100);
      const e2 = await startFakeSfuDaemon(o2.identity, o2.node, { ...S2, url: 'wss://o2.example/sfu', forward: false });
      daemons.push(e2);
      await sleep(150);
      const urls = [];
      for (const rid of ['x1', 'x2', 'x3']) urls.push((await tokenOf(await join(ONE), rid))?.url);
      assertTrue(urls.every((u) => u === 'wss://o1.example/sfu'), `alle auf einem Server erwartet, waren ${urls.join(', ')}`);
      assertTrue(!e1.frames.some((f) => f.type === 'node_call_link') && !e2.frames.some((f) => f.type === 'node_call_link'), 'kein Link');
      e1.ws.send(JSON.stringify({ type: 'node_call_forward_token_request', space_id: ONE, peer_node_id: o2.node.id, request_id: 'nl' }));
      await sleep(200);
      assertTrue(e1.frames.find((f) => f.type === 'node_call_forward_token' && f.request_id === 'nl')?.error === 'not_linked', 'ohne Link kein Token');
    });

    await check('3. the forwarder\'s token: asked of the linked server, the answer to the asker alone', async () => {
      d2.ws.send(JSON.stringify({ type: 'node_call_forward_token_request', space_id: NET, peer_node_id: n1.node.id, request_id: 'fw1' }));
      await sleep(300);
      const askAt1 = d1.frames.find((f) => f.type === 'node_call_forward_token_request');
      assertTrue(askAt1?.for_node_id === n2.node.id && askAt1.room === `space-call:${NET}`, `Server 1 gefragt, für Server 2 (${JSON.stringify(askAt1)})`);
      const got = d2.frames.find((f) => f.type === 'node_call_forward_token' && f.request_id === 'fw1');
      assertTrue(got?.token === `FWD-TOKEN-${n1.node.id}-FOR-${n2.node.id}` && got.url === S1.url && got.peer_node_id === n1.node.id, `Token bei Server 2 (${JSON.stringify(got)})`);
      assertTrue(!d1.frames.some((f) => f.type === 'node_call_forward_token'), 'Server 1 bekommt keine Antwort zurück');
    });

    await check('3b. mute and kick reach every server of the split call', async () => {
      const [a, b, c] = members;
      a.send({ type: 'space_call_mute_remote', spaceId: NET, targetId: c.identity.deviceId, track: 'audio' });
      a.send({ type: 'space_call_kick', spaceId: NET, targetId: b.identity.deviceId });
      await sleep(300);
      for (const [d, name] of [[d1, 'Server 1'], [d2, 'Server 2']]) {
        assertTrue(d.relayedMutes.some((m) => m.identity === c.identity.deviceId && m.track === 'audio'), `Mute erreicht ${name} (${JSON.stringify(d.relayedMutes)})`);
        assertTrue(d.relayedKicks.some((m) => m.identity === b.identity.deviceId), `Kick erreicht ${name} (${JSON.stringify(d.relayedKicks)})`);
      }
      const others = daemons.slice(2);
      assertTrue(others.every((d) => !d.relayedKicks.length && !d.relayedMutes.length), 'kein Server eines anderen Hauses');
    });

    await check('4. the second server goes: its participant moves, the first hears the link is gone', async () => {
      const c = members[2];
      d2.close();
      await sleep(400);
      const moved = c.log.find((m) => m.type === 'space_call_sfu_moved');
      assertTrue(moved?.sfuUrl === S1.url, `c soll umziehen (auf Server 1), war ${JSON.stringify(moved)}`);
      assertTrue(!members[0].log.some((m) => m.type === 'space_call_sfu_moved'), 'a (auf Server 1) bleibt, wo es ist');
      assertTrue(d1.frames.some((f) => f.type === 'node_call_unlink' && f.peer_node_id === n2.node.id), 'Server 1 hört, dass der Link weg ist');
    });
    await check('5. the moved one lands on the remaining server; the second comes back and is linked again', async () => {
      const c = members[2];
      const tc = await tokenOf(c, 'rc-moved');
      assertTrue(tc?.url === S1.url, `c nach dem Umzug auf Server 1 erwartet, war ${tc?.url}`);
      const linksBefore = d1.frames.filter((f) => f.type === 'node_call_link').length;
      const back = await startFakeSfuDaemon(n2.identity, n2.node, S2);
      daemons.push(back);
      await sleep(150);
      const e = await join(NET);
      const te = await tokenOf(e, 're');
      assertTrue(te?.url === S2.url, `e (über der Grenze) auf Server 2 erwartet, war ${te?.url}`);
      await sleep(100);
      assertTrue(d1.frames.filter((f) => f.type === 'node_call_link').length === linksBefore + 1, 'Server 1 wieder mit Server 2 verbunden');
      assertTrue(back.frames.some((f) => f.type === 'node_call_link' && f.peer?.node_id === n1.node.id), 'Server 2 kennt Server 1 wieder');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const m of members) m.close();
    for (const d of daemons) d.close();
    child.kill('SIGKILL');
  }
  console.log(failures === 0 ? '\nAlle Anruf-Netz-Checks bestanden.' : `\n${failures} Check(s) fehlgeschlagen.`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch(() => process.exit(1));
