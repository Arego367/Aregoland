// 5674 — the cover of a child's place on its line (`daemon/nest/nest-line.js`,
// server side `signaling-server/line-cover.js`).
//
// Held here:
//   [core] a line with `cover` asks for it in its `auth`; a line without does not
//   [core] a `cover` frame from the server is answered a moment later by ONE
//          frame out, padded to COVER_ANSWER_BYTES — the size of a padded join
//   [core] a room's `join` on a cover line goes out padded to the same size,
//          its fields kept (the server's proof check reads only them)
//   [core] the cover frame never reaches the place's handlers; a line without
//          cover does not answer one
//   [core] other frames go out as they are
//
// Runs as:  node tests/nest-line-cover.smoke.mjs

import { EventEmitter } from 'node:events';
import { startNestLine, padLineFrame, COVER_ANSWER_BYTES } from '../daemon/nest/nest-line.js';
import { buildRoomJoin } from '../daemon/nest/nest-mesh.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk } from '../daemon/nest/account-crypto.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const dir = mkdtempSync(join(tmpdir(), 'nest-line-cover-'));
const identity = await loadOrCreateIdentity(dir);
const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);
const bytes = (t) => Buffer.byteLength(t);

// ── the pad ─────────────────────────────────────────────────────────────────
{
  const join0 = JSON.stringify(await buildRoomJoin({ deviceId, identity, roomId: `ncl:${'a'.repeat(64)}`, nonce: 'n-1' }));
  ok(bytes(join0) < COVER_ANSWER_BYTES, `[core] a pair room's join (${bytes(join0)} B) fits one bucket`);
  const p = padLineFrame(join0);
  ok(bytes(p) === COVER_ANSWER_BYTES, '[core] padded to one bucket');
  const back = JSON.parse(p);
  ok(back.binding === JSON.parse(join0).binding && back.roomId === JSON.parse(join0).roomId, '[core] …its fields kept');
  ok(bytes(padLineFrame('{"type":"cover"}')) === COVER_ANSWER_BYTES, '[core] a cover answer is the same size');
  ok(bytes(padLineFrame(JSON.stringify({ d: 'x'.repeat(1500) }))) === 2 * COVER_ANSWER_BYTES, '[core] a bigger frame goes to the next multiple');
}

// ── the line against a stand-in server ──────────────────────────────────────
const sockets = [];
class FakeWs extends EventEmitter {
  constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.emit('open'); }, 1); }
  send(text) {
    const msg = JSON.parse(text);
    this.sent.push({ msg, text });
    if (msg.type === 'auth_challenge_request') setTimeout(() => this.emit('message', JSON.stringify({ type: 'auth_challenge', nonce: 'nonce-x' })), 1);
    if (msg.type === 'auth') setTimeout(() => this.emit('message', JSON.stringify({ type: 'auth_ok', proven: true })), 1);
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.emit('close'), 1); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(cover) {
  sockets.length = 0;
  const got = [];
  const line = startNestLine({ wsUrl: 'wss://test', deviceId, identity, onMessage: (m) => got.push(m), WebSocketImpl: FakeWs, cover, coverDelay: () => 20 });
  await wait(60);
  const ws = sockets[0];
  return { line, ws, got };
}

{
  const { line, ws, got } = await run(true);
  ok(line.isOnline(), 'cover line online');
  const auth = ws.sent.find((s) => s.msg.type === 'auth');
  ok(auth?.msg.cover === true, '[core] the cover line asks for cover in its auth');
  const n0 = ws.sent.length;
  ws.emit('message', JSON.stringify({ type: 'cover', _pad: 'x'.repeat(2000) }));
  await wait(5);
  ok(ws.sent.length === n0, '[core] the answer is not at once');
  await wait(40);
  const answers = ws.sent.slice(n0);
  ok(answers.length === 1 && answers[0].msg.type === 'cover', '[core] one cover frame goes out after the delay');
  ok(answers[0] && bytes(answers[0].text) === COVER_ANSWER_BYTES, '[core] …padded to the answer size');
  ok(!got.some((m) => m.type === 'cover'), '[core] the cover frame never reaches the place\'s handlers');
  const j = await buildRoomJoin({ deviceId, identity, roomId: `ncl:${'b'.repeat(64)}`, nonce: 'nonce-x' });
  line.send(j);
  const sj = ws.sent[ws.sent.length - 1];
  ok(sj.msg.type === 'join' && bytes(sj.text) === COVER_ANSWER_BYTES, '[core] a join goes out as big as a cover answer');
  ok(sj.msg.binding === j.binding && sj.msg.signature === j.signature, '[core] …with its proof fields unchanged');
  line.send({ type: 'offer', sdp: 'v=0', room: 'ncl:x' });
  const so = ws.sent[ws.sent.length - 1];
  ok(so.msg._pad === undefined, '[core] other frames go out as they are');
  line.close();
}
{
  const { line, ws, got } = await run(false);
  const auth = ws.sent.find((s) => s.msg.type === 'auth');
  ok(auth && auth.msg.cover === undefined, '[core] a line without cover does not ask');
  const n0 = ws.sent.length;
  ws.emit('message', JSON.stringify({ type: 'cover' }));
  await wait(60);
  ok(ws.sent.length === n0, '[core] …and answers no cover frame');
  ok(!got.some((m) => m.type === 'cover'), '[core] …nor hands it on');
  line.send({ type: 'join', roomId: 'ncl:y' });
  ok(ws.sent[ws.sent.length - 1].msg._pad === undefined, '[core] …and pads no join');
  line.close();
}

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
