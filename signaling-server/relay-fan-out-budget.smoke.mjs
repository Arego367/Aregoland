// Cover sheet 2298 — the relay carries only what the container can hold.
//
// A fan-out writes one frame into every recipient's socket, and every socket
// holds its copy until the peer has read it. Nothing bounded that: 128 KB to
// the 5000 member devices of one house got the server OOM-killed (2107a,
// 2298a), and with it every line of every person. The bound is
// `FanOutBudget` in `websocket-server.js`; its numbers are derived at
// `RELAY_IN_FLIGHT_MAX` in `server.js`.
//
// ── WHAT THIS RUN MEASURES ───────────────────────────────────────────────
//
// The real `server.js`, spawned twice with small budgets (env), a real house
// with every device proven and listed, every frame into `space-mls:`.
//
//  Half 1  A frame that does not fit at once still reaches EVERY recipient
//          (frame × recipients is several times the in-flight bound).
//  Half 2  Order: frames sent back to back arrive in the order sent, at every
//          recipient — also the ones that had to wait. MLS relies on it.
//  Half 3  A line that stops reading: everything behind it waits instead of
//          growing, a frame that cannot even wait is refused WHOLE — the
//          sender is told why (`relay_refused`, `busy`), and nobody gets it.
//          Once the line reads again, every frame that was accepted arrives,
//          in order, and the refused one never.
//  Half 4  A line that stays behind more than it may is cut with 1013, and
//          the others keep receiving everything.
//
// The raw client below speaks RFC 6455 by hand because it has to do what no
// platform client does: stop reading, and with it stop answering pings.
//
// WHAT IT DOES NOT MEASURE: memory. That the numbers fit the container is a
// property of the container and was measured in the rig of 2298a under the
// production cap (numbers at the foot).
//
// Run:  node signaling-server/relay-fan-out-budget.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { connect } from 'net';
import { randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;
const JSON_H = { 'Content-Type': 'application/json' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const FRAME_KB = 20;
const pad = 'A'.repeat(FRAME_KB * 1024);

/** A real server of its own, with the budget given here. */
// 2945o: `geraete` get a level too — every anchored house is gated by its
// level ({18}), and the members would otherwise be cut for their age.
async function starteServer(label, budget, gruender, geraete = []) {
  const port = await smokePort(`relay-fan-out-budget-${label}`);
  const db = smokeDbPath(`relay-fan-out-budget-${label}.db`);
  for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const kind = spawn(process.execPath, [new URL('./server.js', import.meta.url).pathname], {
    env: {
      ...process.env, DB_PATH: db, PORT: String(port), NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([gruender, ...geraete].map((x) => [x.id, 18]))),
      RELAY_IN_FLIGHT_MAX: String(budget.inFlight), RELAY_HELD_MAX: String(budget.held),
      RELAY_PEER_MAX: String(budget.peer),
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await warte(100);
  }
  return {
    port, base, ws: `ws://127.0.0.1:${port}/ws-signal`,
    stop: () => { try { kind.kill('SIGKILL'); } catch {} for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} } },
  };
}

/** Anchor the house and list every device, through the real signed endpoints. */
async function hausAnlegen(srv, gruender, geraete) {
  let token = null;
  const gws = await online(srv.port, gruender, { onAuthOk: (m) => { token = m.session_token; } });
  const haus = gebundeneHausKennung(gruender.id, '2298-haus');
  const ts = Date.now();
  const r1 = await fetch(`${srv.base}/spaces/${encodeURIComponent(haus)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${haus}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  const acls = [{ channel_id: '__call__', reader_ids: geraete.map(x => x.id) }];
  const version = Date.now();
  const ts2 = Date.now();
  const r2 = await fetch(`${srv.base}/space-channel-acl`, {
    method: 'POST', headers: { ...JSON_H, 'x-session-token': token ?? '' },
    body: JSON.stringify({
      space_id: haus, gruender_id: gruender.id, version, timestamp: ts2, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${haus}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r1.status !== 200 || r2.status !== 200) {
    console.error(`house setup: anchor ${r1.status}, list ${r2.status} — run aborted.`);
    process.exit(1);
  }
  return { haus, gws };
}

// 2955bs: the auth proof is bound to the line (auth_v 3) — built on the open
// socket (`lineProof`), or from the nonce the hand-made line asked for.
async function authFrame(ws, who, nonce = null) {
  return { type: 'auth', ...(await lineProof(ws, who, 'auth', { nonce })) };
}

/** A platform client (answers pings by itself): records every commit epoch. */
async function mitglied(srv, room, who) {
  return new Promise((fertig) => {
    const ws = new WebSocket(srv.ws);
    const z = { ws, joined: false, epochs: [], refused: [], accepted: [], closeCode: null };
    const frist = setTimeout(() => fertig(z), 5000);
    ws.on('open', async () => { try { ws.send(JSON.stringify(await authFrame(ws, who))); } catch {} });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      if (m.type === 'auth_ok') { ws.send(JSON.stringify({ type: 'join', roomId: room })); return; }
      if (m.type === 'joined') { z.joined = true; clearTimeout(frist); fertig(z); return; }
      if (m.type === 'relay_refused') { z.refused.push(m); return; }
      if (m.type === 'relay_accepted') { z.accepted.push(m); return; }
      if (m.kind === 'commit') z.epochs.push(m.epoch);
    });
    ws.on('close', (c) => { z.closeCode = c; });
    ws.on('error', () => {});
  });
}

/** A hand-made line that joins and then STOPS READING — no pongs either. */
async function stockendeLeitung(srv, room, who) {
  const sock = connect(srv.port, '127.0.0.1');
  const z = { sock, joined: false, epochs: [], closeCode: null, ended: false };
  let buf = Buffer.alloc(0);
  let handshaken = false;
  const sende = (obj, opcode = 0x1) => {
    const payload = Buffer.isBuffer(obj) ? obj : Buffer.from(JSON.stringify(obj));
    const len = payload.length;
    const head = len < 126 ? Buffer.from([0x80 | opcode, 0x80 | len])
      : Buffer.concat([Buffer.from([0x81, 0x80 | 126]), Buffer.from([len >> 8, len & 0xff])]);
    const mask = randomBytes(4);
    const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
    sock.write(Buffer.concat([head, mask, masked]));
  };
  const lies = () => {
    for (;;) {
      if (!handshaken) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        handshaken = true;
        buf = buf.subarray(end + 4);
        sende({ type: 'auth_challenge_request' }); // 2955bs: nonce of this line first
        continue;
      }
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + len) return;
      const payload = buf.subarray(off, off + len);
      buf = buf.subarray(off + len);
      if (op === 0x8) { z.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005; continue; }
      // Once it reads again it behaves: a pong for every ping (RFC 6455 §5.5.2).
      if (op === 0x9) { sende(Buffer.from(payload), 0xa); continue; }
      if (op !== 0x1) continue;
      let m; try { m = JSON.parse(payload.toString()); } catch { continue; }
      if (m.type === 'auth_challenge') authFrame(null, who, m.nonce).then(sende);
      else if (m.type === 'auth_ok') sende({ type: 'join', roomId: room });
      else if (m.type === 'joined') z.joined = true;
      else if (m.kind === 'commit') z.epochs.push(m.epoch);
    }
  };
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); lies(); });
  sock.on('close', () => { z.ended = true; });
  sock.on('error', () => {});
  sock.write(`GET /ws-signal HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
    + `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  const deadline = Date.now() + 5000;
  while (!z.joined && Date.now() < deadline) await warte(20);
  sock.pause();
  z.weiter = () => sock.resume();
  return z;
}

const commit = (epoch, gruender, kb = FRAME_KB, ack = undefined) => JSON.stringify({
  algo: 'mls-rfc9420-v1', kind: 'commit', msg: kb === FRAME_KB ? pad : 'A'.repeat(kb * 1024), epoch,
  senderRegistrationId: 1, senderDeviceId: gruender.id, ...(ack ? { ack } : {}),
});
const inOrdnung = (list, erwartet) => list.length === erwartet.length && list.every((e, i) => e === erwartet[i]);

// ═════ Server A: in flight 64 KB, waiting 200 KB, a line may be 10 MB behind ═════
{
  const MITGLIEDER = 12;
  const gruender = await makeIdentity();
  const geraete = [];
  for (let i = 0; i < MITGLIEDER + 1; i++) geraete.push(await makeIdentity());
  const srv = await starteServer('a', { inFlight: 64 * 1024, held: 200 * 1024, peer: 10 * 1024 * 1024 }, gruender, geraete);
  const { haus, gws } = await hausAnlegen(srv, gruender, geraete);
  const MLS = `space-mls:${haus}`;
  const sender = await mitglied(srv, MLS, gruender);
  const leute = [];
  for (let i = 0; i < MITGLIEDER; i++) leute.push(await mitglied(srv, MLS, geraete[i]));
  expect(sender.joined && leute.every(z => z.joined), `setup: sender and ${MITGLIEDER} members in space-mls:`);

  // Half 1 + 2: 6 frames × 12 recipients × 20 KB = 1.4 MB against 64 KB in flight.
  for (let e = 1; e <= 6; e++) sender.ws.send(commit(e, gruender));
  const soll = [1, 2, 3, 4, 5, 6];
  { const dl = Date.now() + 10000; while (Date.now() < dl && !leute.every(z => z.epochs.length >= 6)) await warte(50); }
  expect(leute.every(z => z.epochs.length === 6),
    `Half 1: every member got all 6 frames although they were ${Math.round(6 * MITGLIEDER * FRAME_KB / 64)}× the in-flight bound (got ${leute.map(z => z.epochs.length).join(',')})`);
  expect(leute.every(z => inOrdnung(z.epochs, soll)), 'Half 2: every member got them in the order sent');
  expect(sender.refused.length === 0, `Half 1: nothing was refused while it could wait (refused ${sender.refused.length})`);
  expect(sender.accepted.length === 0, 'Half 1: a sender that does not ask gets no answer frame');
  // The answer a sender asks for (`ack`, what `publishMlsBroadcast` sends).
  sender.ws.send(commit(7, gruender, 1, 'frage-7'));
  { const dl = Date.now() + 3000; while (Date.now() < dl && sender.accepted.length === 0) await warte(20); }
  expect(sender.accepted.length === 1 && sender.accepted[0].ack === 'frage-7' && sender.accepted[0].room === MLS
    && !('recipients' in sender.accepted[0]),
    `Half 1: asked, the sender is told the frame was taken — its own ack, its room, no head count (${JSON.stringify(sender.accepted[0] ?? null)})`);

  // Half 3: one line stops reading.
  const stau = await stockendeLeitung(srv, MLS, geraete[MITGLIEDER]);
  expect(stau.joined, 'Half 3 setup: the stalled line is in the room');
  for (const z of leute) z.epochs = [];
  sender.refused = [];
  // Mixed sizes first: three frames fill the stalled line's share (60 of 64 KB
  // in flight), a 30 KB frame then has to wait everywhere — and a 1 KB frame
  // right behind it would FIT into the 4 KB left. It must wait behind the
  // large one all the same, or it overtakes it at every member.
  const gesendet = [];
  for (const [ep, kb] of [[100, FRAME_KB], [101, FRAME_KB], [102, FRAME_KB]]) {
    sender.ws.send(commit(ep, gruender, kb)); gesendet.push(ep); await warte(150);
  }
  sender.ws.send(commit(103, gruender, 30)); gesendet.push(103); await warte(150);
  sender.ws.send(commit(104, gruender, 1)); gesendet.push(104); await warte(150);
  let e = 105;
  while (sender.refused.length === 0 && e < 140) {
    sender.ws.send(commit(e, gruender, FRAME_KB, `frage-${e}`));
    gesendet.push(e);
    e++;
    await warte(40);
  }
  const abgelehnt = sender.refused[0];
  const abgelehntEpoch = gesendet[gesendet.length - 1];
  expect(abgelehnt?.type === 'relay_refused' && abgelehnt.reason === 'busy' && abgelehnt.room === MLS
    && abgelehnt.ack === `frage-${gesendet[gesendet.length - 1]}`,
    `Half 3: the sender is told why — relay_refused/busy for its room (got ${JSON.stringify(abgelehnt ?? null)} after ${gesendet.length} frames)`);
  const angenommen = gesendet.slice(0, -1);
  expect(angenommen.length >= 2 && leute.every(z => z.epochs.length < angenommen.length),
    `Half 3: behind the stalled line the others WAIT — nobody has all ${angenommen.length} accepted frames yet (max ${Math.max(...leute.map(z => z.epochs.length))})`);
  stau.weiter();
  { const dl = Date.now() + 10000; while (Date.now() < dl && !leute.every(z => z.epochs.length >= angenommen.length)) await warte(50); }
  await warte(300);
  expect(leute.every(z => inOrdnung(z.epochs, angenommen)),
    `Half 3: once it reads again, every member gets every accepted frame, in order, and the refused one never (${leute.filter(z => inOrdnung(z.epochs, angenommen)).length} of ${MITGLIEDER})`);
  expect(leute.every(z => z.epochs.indexOf(103) < z.epochs.indexOf(104)),
    'Half 2: a small frame that would fit does not overtake a large one waiting ahead of it');
  expect(inOrdnung(stau.epochs.filter(x => x >= 100), angenommen),
    'Half 3: the stalled line itself gets them all, in order, without the refused one');
  expect(![...leute.flatMap(z => z.epochs), ...stau.epochs].includes(abgelehntEpoch),
    `Half 3: the refused frame (epoch ${abgelehntEpoch}) reached nobody — all or nothing`);
  // ANCHOR: the relay works again for the sender after the refusal.
  for (const z of leute) z.epochs = [];
  sender.ws.send(commit(500, gruender));
  { const dl = Date.now() + 5000; while (Date.now() < dl && !leute.every(z => z.epochs.includes(500))) await warte(50); }
  expect(leute.every(z => z.epochs.includes(500)), 'Half 3 ANCHOR: after the stall the next frame reaches everybody');

  for (const z of [sender, ...leute]) { try { z.ws.close(); } catch {} }
  try { stau.sock.destroy(); gws.close(); } catch {}
  srv.stop();
}

// ═════ Server B: in flight 1 MB, waiting 1 MB, a line may be 100 KB behind ═════
{
  const MITGLIEDER = 4;
  const gruender = await makeIdentity();
  const geraete = [];
  for (let i = 0; i < MITGLIEDER + 1; i++) geraete.push(await makeIdentity());
  const srv = await starteServer('b', { inFlight: 1024 * 1024, held: 1024 * 1024, peer: 100 * 1024 }, gruender, geraete);
  const { haus, gws } = await hausAnlegen(srv, gruender, geraete);
  const MLS = `space-mls:${haus}`;
  const sender = await mitglied(srv, MLS, gruender);
  const leute = [];
  for (let i = 0; i < MITGLIEDER; i++) leute.push(await mitglied(srv, MLS, geraete[i]));
  const stau = await stockendeLeitung(srv, MLS, geraete[MITGLIEDER]);
  expect(stau.joined && leute.every(z => z.joined), 'Half 4 setup: members and the stalled line are in');
  const soll = [];
  for (let e = 1; e <= 10; e++) { sender.ws.send(commit(e, gruender)); soll.push(e); await warte(20); }
  { const dl = Date.now() + 10000; while (Date.now() < dl && !leute.every(z => z.epochs.length >= 10)) await warte(50); }
  stau.weiter();
  { const dl = Date.now() + 5000; while (Date.now() < dl && !stau.ended) await warte(50); }
  expect(stau.closeCode === 1013,
    `Half 4: the line that stayed ${Math.round(10 * FRAME_KB)} KB behind is cut with 1013 (close ${stau.closeCode}, ended ${stau.ended})`);
  expect(stau.epochs.length < 10, `Half 4: it did not get everything (${stau.epochs.length} of 10) — it was cut, not waited for`);
  expect(leute.every(z => inOrdnung(z.epochs, soll)),
    `Half 4: every other member got all 10, in order (${leute.filter(z => inOrdnung(z.epochs, soll)).length} of ${MITGLIEDER})`);
  expect(sender.refused.length === 0, 'Half 4: nothing refused — the slow line is cut, the others are not punished');

  for (const z of [sender, ...leute]) { try { z.ws.close(); } catch {} }
  try { stau.sock.destroy(); gws.close(); } catch {}
  srv.stop();
}

console.log(`\n${ok} ok, ${fail} failed`);

// ── RELIABILITY — measured, not estimated ────────────────────────────────
//
// Measured against `0148dafe` + the change of cover sheet 2298, workstation,
// Node v22.22.1, ~15 s per run:
//
//   * Against the WHOLE state: 19 checks, 3 of 3 runs green. Phase 1b as a
//     whole (the change sits in the frame reader every server smoke uses):
//     163 of 163 green (one port collision in a parallel run, green alone).
//   * Against the BROKEN state — every mutant proven in the tree before the run
//     and the reset checked with `diff`, 2 runs each:
//       - no in-flight bound (every frame straight out)              → 5 red
//       - bytes released when WRITTEN instead of when READ (pong)    → 7 red
//       - a frame that fits overtakes a waiting queue                → 2 red
//       - a slow line is never cut                                   → 2 red
//       - the refusal's reason not sent to the sender                → 3 red
//       - `relay_accepted` not sent to a sender that asks            → 1 red
//       - a refused frame still sent to the lines that had room      → 0 red ⚠
//     The ⚠ is an equivalent mutant, not a gap: frames only have to wait when
//     the in-flight budget is full, and then no line has room either — the
//     "partial" send it adds never finds a target.
//
// WHAT THE CONTAINER CARRIES — the rig of 2298a (outside the gate; proven
// member devices in one `space-mls:`, `server.js` in its own process under
// `systemd-run --scope -p MemoryMax=… -p MemorySwapMax=0 -p CPUQuota=…`), with
// the derived numbers, not the small ones of this run:
//   * prod cap, 2 GiB / 200 %: three 2.4 MB commits back to back to 5000
//     devices → 5000 of 5000, 122 s, peak 851 MB; one 14 MB frame to 1000
//     devices → 1000 of 1000, peak 339 MB. Bound taken out (env 10^15): the
//     first 2.4 MB commit OOM-killed the server after 384 deliveries.
//   * 128 MB / 50 %: 128 KB, 256 KB, 1 MB → 5000 of 5000. Bound taken out:
//     128 KB OOM-killed after 582 — the finding of the cover sheet.
process.exit(fail === 0 ? 0 : 1);
