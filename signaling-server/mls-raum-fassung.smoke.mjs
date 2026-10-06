// Cover sheets 1658 and 2107 — how many a house room holds.
//
// 1658 found `space-mls:` in the rest branch of the `join` limit, holding TWO
// lines while `space-chat:`/`space-meta:` of the same house held 500 (Tester
// 1665: device 1 and 2 got in, 3, 4 and 5 got `close 1008 Room full`). The
// repair put it into the 500 branch, and this run measured "the same as
// `space-meta:`".
//
// 2107 found the 500 itself wrong for this room. The three house rooms do not
// fill from the same pot: `space-mls:` holds one PERMANENT line per member
// device (`use-mls-commit-receiver.ts`), the other two hold whoever is looking.
// And MLS engages at `DEFAULT_MLS_THRESHOLD_MEMBERS` = 1000 members — so the
// first house that ever used MLS stood at a room of 500 with at least 1000
// devices. Device 501 got `1008` (driven, 2107a), and that line never came in.
// The number is derived now, at the `join` branch in `server.js`
// (`HAUS_RAUM_GERAETE_MAX`, reasoning there, not here).
//
// ── WHAT THIS RUN MEASURES ───────────────────────────────────────────────
//
//  Half 1  The smallest MLS house gets in WHOLE. As many proven member devices
//          as the MLS threshold, plus the founder, all join `space-mls:` of one
//          house, and every line is still standing afterwards. The count is READ
//          from `src/app/lib/mls/threshold.ts`, not typed here: whoever raises
//          the threshold raises this run with it, and a capacity below it is a
//          built-in barrier against the very houses MLS exists for.
//  Half 2  The line stays whole. Without `mux` (like the real client) a full
//          room cuts the whole line with `1008` rather than refusing the join —
//          that is the damage, so it is measured, not only "joined".
//  Half 3  `space-mls:` carries no presence (2107, P9 — nobody reads it). The
//          join was O(room) because of it. `joined` without `peers`, and no
//          `peer_joined` at the members already in; `space-meta:` beside it is
//          the anchor that presence as such still works, so a silent server
//          cannot pass for a quiet room.
//  Half 4  The control from 1658: five devices, same outcome at `space-meta:`.
//  Half 5  A `resync-tree` goes to the device it names, not to the house — the
//          one large frame of this room (2107, fan-out).
//
// ── WHAT IT DOES NOT MEASURE, and that belongs written down ──────────────
//
// It drives the smallest MLS house, not the largest house. The derived
// capacity is 5001 devices; a mutant at 1001…5000 stays green here. The full
// 5001 was driven once under the production cap (numbers below) — 3+ minutes,
// too long for the gate every seat waits on. What guards the upper part is that
// the limit and the membership list cap are ONE constant (`HAUS_LISTE_MAX`).
//
// WHERE IT RUNS: in the deploy gate, by itself — `tests/core-flows-gate.sh`
// collects every `signaling-server/*.smoke.mjs` in phase 1b.
//
// Run:  node signaling-server/mls-raum-fassung.smoke.mjs

import { unlinkSync, existsSync, readFileSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('mls-raum-fassung.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// The MLS threshold, read where the app reads it. Loud if the line moved: a
// silent fallback number would measure the writer's guess again.
const THRESHOLD = (() => {
  const src = readFileSync(new URL('../src/app/lib/mls/threshold.ts', import.meta.url), 'utf8');
  const m = /export const DEFAULT_MLS_THRESHOLD_MEMBERS\s*=\s*(\d+)\s*;/.exec(src);
  if (!m) { console.error('DEFAULT_MLS_THRESHOLD_MEMBERS not found in threshold.ts — run aborted.'); process.exit(1); }
  return Number(m[1]);
})();
const CONTROL = 5; // 1658 measured with five

// Before the server import: the manual FSK clearance is read ONCE at start,
// and without a level the anchor path refuses to create the house.
const gruender = await makeIdentity();
const geraete = [];
for (let i = 0; i < THRESHOLD; i++) geraete.push(await makeIdentity());

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
// 2945o: the anchored house is gated by its level ({18}) — the member devices
// need a level too, or the house rooms would cut them for their age.
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries([gruender, ...geraete].map((x) => [x.id, 18])));

await import('./server.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server not listening — run aborted.'); process.exit(1); }
}

const HAUS = gebundeneHausKennung(gruender.id, '2107-haus');
const CALL_ACL_CHANNEL = '__call__';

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

// Anchor + member list through their real, signed endpoints. Every device
// stands in the list — since 1535 the join asks for MEMBERSHIP, so a
// non-member would stay out for a different reason and this run would not
// measure the capacity at all. The list is larger than 8 KiB, so it goes with
// the founder's session token (`CHANNEL_ACL_MAX_BODY_BYTES`), like the app.
let sessionToken = null;
const gruenderWs = await online(TEST_PORT, gruender, { onAuthOk: (m) => { sessionToken = m.session_token; } });
{
  const ts = Date.now();
  const r1 = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${HAUS}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r1.status !== 200) { console.error(`anchor: ${r1.status}`); process.exit(1); }
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: geraete.map(x => x.id) }];
  const version = Date.now();
  const ts2 = Date.now();
  const r2 = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: { ...JSON_H, 'x-session-token': sessionToken ?? '' },
    body: JSON.stringify({
      space_id: HAUS, gruender_id: gruender.id, version, timestamp: ts2, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${HAUS}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r2.status !== 200) { console.error(`member list: ${r2.status}`); process.exit(1); }
}

// One join on a fresh line that stays OPEN afterwards — otherwise the room
// would be empty again after every attempt and the capacity never reached.
// Without `mux`, like the real client. `auth` before `join`, `join` only after
// `auth_ok`. 2955bs: the proof is bound to THIS line (auth_v 3), so it is
// built inside the `open` handler, on `ws` — the listener is registered
// synchronously, so a fast `open` cannot slip past it.
async function beitreten(roomId, who) {
  return new Promise((fertig) => {
    const ws = new WebSocket(WS_URL);
    const erg = { ws, joined: false, hasPeers: false, closeCode: null, rejected: null, rahmen: [] };
    let raus = false;
    const schluss = () => { if (raus) return; raus = true; clearTimeout(frist); fertig(erg); };
    const frist = setTimeout(schluss, 5000);
    ws.on('open', async () => {
      try { ws.send(JSON.stringify({ type: 'auth', ...(await lineProof(ws, who, 'auth')) })); } catch {}
    });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      if (m.type === 'auth_challenge') return; // 2955bs: the nonce answer is not a room frame
      erg.rahmen.push(m.type ?? m.kind);
      if (m.type === 'auth_ok') { try { ws.send(JSON.stringify({ type: 'join', roomId })); } catch {} return; }
      if (m.type === 'joined') { erg.joined = true; erg.hasPeers = 'peers' in m; schluss(); return; }
      if (m.type === 'join_rejected') { erg.rejected = m.reason ?? 'unknown'; schluss(); return; }
    });
    ws.on('close', (code) => { erg.closeCode = code; schluss(); });
    ws.on('error', () => { schluss(); });
  });
}

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const MLS  = `space-mls:${HAUS}`;
const META = `space-meta:${HAUS}`;

// ── Half 1 + 2: the smallest MLS house gets in whole ─────────────────────
const t0 = Date.now();
const mls = [];
for (const g of geraete) mls.push(await beitreten(MLS, g));
mls.push(await beitreten(MLS, gruender));
const draussen = mls.filter(z => !z.joined);
const gekappt = mls.filter(z => z.closeCode !== null || z.ws.readyState !== 1);
expect(draussen.length === 0,
  `Half 1: all ${THRESHOLD} member devices + founder are in space-mls: `
  + `(out: ${draussen.length}${draussen.length ? `, first at device ${mls.indexOf(draussen[0]) + 1}` : ''})`);
expect(gekappt.length === 0,
  `Half 2: every MLS line is still standing (cut: ${gekappt.length}`
  + `${gekappt.length ? `, close ${[...new Set(gekappt.map(z => z.closeCode))].join('/')}` : ''})`);
console.log(`  (${mls.length} joins in ${Date.now() - t0} ms)`);

// ── Half 3: no presence at space-mls:, presence at space-meta: ───────────
await warte(300);
expect(mls.every(z => !z.joined || z.hasPeers === false),
  'Half 3: `joined` at space-mls: carries no `peers`');
const mlsPeerFrames = mls.reduce((a, z) => a + z.rahmen.filter(t => t === 'peer_joined' || t === 'peer_left').length, 0);
expect(mlsPeerFrames === 0, `Half 3: no peer_joined/peer_left at space-mls: (measured ${mlsPeerFrames})`);

// ── Half 4: the 1658 control at space-meta: ──────────────────────────────
const meta = [];
for (let i = 0; i < CONTROL; i++) meta.push(await beitreten(META, geraete[i]));
await warte(300);
for (let i = 0; i < CONTROL; i++) {
  expect(meta[i].joined === true && mls[i].joined === true,
    `Half 4: device ${i + 1} in at both house rooms (mls=${mls[i].joined ? 'in' : 'out'}, meta=${meta[i].joined ? 'in' : 'out'})`);
}
expect(meta[0].hasPeers === true && meta[0].rahmen.includes('peer_joined'),
  'Half 3 ANCHOR: presence as such still works — space-meta: counts and reports arrivals');

// ── Half 5: a `resync-tree` reaches its target, not the house ───────────
//
// The one large frame of this room. Anchor beside it: a `commit` from the
// same line reaches every other device — otherwise "nobody got the tree"
// could just be a silent room.
{
  const zaehle = (kind) => mls.map(z => z.rahmen.filter(t => t === kind).length);
  const frame = (kind, extra = {}) => JSON.stringify({
    algo: 'mls-rfc9420-v1', kind, msg: 'AAAA', epoch: 7,
    senderRegistrationId: 1, senderDeviceId: geraete[0].id, ...extra,
  });
  mls[0].ws.send(frame('commit'));
  mls[0].ws.send(frame('resync-tree', { targetDeviceId: geraete[1].id }));
  await warte(1500);
  const commits = zaehle('commit');
  const trees = zaehle('resync-tree');
  const commitAn = commits.filter((n, i) => i !== 0 && n === 1).length;
  expect(commitAn === mls.length - 1,
    `Half 5 ANCHOR: the commit reached every other device (${commitAn} of ${mls.length - 1})`);
  expect(trees[1] === 1, `Half 5: the resync-tree reached its target (measured ${trees[1]})`);
  const fremd = trees.reduce((a, n, i) => a + (i === 1 ? 0 : n), 0);
  expect(fremd === 0, `Half 5: the resync-tree reached nobody else (measured ${fremd})`);
}

// ── End ──────────────────────────────────────────────────────────────────
for (const z of [...mls, ...meta]) { try { z.ws.close(); } catch {} }
try { gruenderWs.close(); } catch {}
await warte(200);

console.log(`\n${ok} ok, ${fail} failed`);

// ── RELIABILITY — measured, not estimated ────────────────────────────────
//
// Measured against `902de515` + the change of cover sheet 2107, on the
// workstation (Node v22.22.1), ~13 s per run:
//
//   * Against the WHOLE state: 3 of 3 runs green, 13 checks each. Phase 1b as
//     a whole (the change sits in `db.js`, the frame path and the `join`
//     branch, so it can hit any server smoke): 161 of 161 green.
//   * Against the BROKEN state — every mutant proven in the tree before the
//     run and the reset checked with `diff`, 3 runs each, 13 checks:
//       - house-room limit back to 500 (the finding)          → 3 red
//       - `space-mls:` out of the house bracket               → 6 red
//       - the `space-mls:` line out of `raumAnwesenheit`      → 2 red
//       - `resync-tree` fanned out to the room again          → 1 red
//       - `HAUS_LISTE_MAX` without the +1                     → 0 red  ⚠
//       - relay framing per recipient again (no `PreparedFrame`) → 0 red ⚠
//     The first ⚠ is the upper part of the capacity (see head). The second
//     is a memory property: it only shows as an OOM kill under the
//     production cap with a large fan-out, which this run neither has nor
//     should have — measured in the rig below instead.
//
// THE FULL CAPACITY, driven once (rig outside the gate, cover sheet 2107a),
// server in its own process under the production cap — `systemd-run --scope
// -p MemoryMax=128M -p MemorySwapMax=0 -p CPUQuota=50%`:
//   * 5000 listed member devices + founder: 5001 of 5001 in, no line cut; a
//     second line of a device already present got in as well.
//   * Join cost flat: 11–13 ms server CPU per join from the first to the
//     5000th (before 2107: 30 ms at 100, 111 ms at 500, growing with the
//     room — 20 of 30 s profile time in the presence recount).
//   * RSS +32 MB for 5001 lines, heap 3.9 KB per line after GC.
//   * Commit to 5000 devices: 1 KB and 64 KB delivered 5000 of 5000, ~0.8 s
//     server CPU, ~1.6 s until the last arrived. 128 KB: the server was
//     OOM-killed — frame size × recipients no longer fits, however it is
//     framed. Before `PreparedFrame` 64 KB already killed it.
//   * `resync-tree` to its target: 256 KB and 2 MB delivered, 1.2 s for 2 MB.
process.exit(fail === 0 ? 0 : 1);
