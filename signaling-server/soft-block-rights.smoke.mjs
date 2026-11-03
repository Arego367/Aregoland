// Who may set and lift a soft block (2912v, round-2 audit 2912t, part 3).
//
// THE HOLE: `POST /soft-block` and `POST /soft-block/<id>/revoke` only checked
// that the caller owns HIS OWN id (signature). Any account could block any
// other account in any house for up to 90 days (`/space-sync` then answers
// `soft_blocked`), and the blocked person — who sees the block's `id` in
// `GET /soft-blocks` — could lift his own block.
//
// The rule, as at the house ban (1286): setting and lifting belong to the
// FOUNDER of the house the block names, read from what the server keeps about
// the house (`getSpaceFounderId`), never from the call.
//
// Checked:
//   1. Stranger blocks the victim in the house → 403 not_space_founder, no row. [core]
//   2. Founder blocks → 200; a replay of the same set call gives the same block
//      (`existing`), not a second row.
//   3. Over-long reason → 400 field_too_long.
//   4. The victim lifts his own block with the id he is shown → 403, block stays. [core]
//   5. Stranger lifts → 403.
//   6. Founder lifts → 200, status revoked.
//
// 2912am: the right to block is a role permission the founder hands out (off by
// default, for the admin role too). The server knows no roles: the founder's
// client publishes the holders' devices under the reserved list `__moderate__`
// (`POST /space-channel-acl`), and the two routes allow founder OR a caller on
// that list. FAIL CLOSED: no list → the founder alone.
//   7. No list published: the would-be holder and an admin both → 403. [core]
//   8. Founder publishes `__moderate__` = [holder] → 200.
//   9. Holder blocks → 200; admin not on the list → 403. [core]
//  10. Holder may not block the founder → 403 target_is_founder.
//  11. Holder lifts the block → 200; admin not on the list lifts → 403 first.
//  12. Founder republishes WITHOUT the list → holder 403 again (fail-closed). [core]
//  13. Founder still blocks and lifts with no list.
// 3301 (U1b): with `space_id`, `GET /soft-blocks` shows a member's ACTIVE
// blocks in that house to whoever may moderate it (the founder checks them
// before the member continues under another identity):
//   2b. founder → the victim's block there; stranger → nothing; without
//       `space_id` → nothing (counters only); another house → nothing. [core]
// 3005: a holder blocked in the house lifted his own block with the right the
// block was meant to hold back. 4012x (CEO on 4012w): a soft block takes
// writing (or the call), never moderation — but nobody blocks or bans himself,
// and no holder lifts the block that lies on him:
//  11b. Founder blocks the holder → holder lifts his own block → 403 own_block,
//       and he still blocks others while it stands; founder lifts it. [core]
//  11c. Holder blocks or bans himself → 403 target_is_self, no row; a self-set
//       row left from before 4012x is no block — not listed, not counted. [core]
// 3408: the stage suggestion (`suggestion`, the 30/90-day counters) counts the
// blocks of ONE house and goes only to who may moderate it — before, it counted
// every house and went to any signed caller:
//  14. victim blocked in two houses → each founder with its `space_id` counts
//      only its own house; a stranger, a founder of another house and a call
//      without `space_id` get the neutral first stage. [core]
// 3398c: the reason a founder types about a member is not ours to read —
//  15. an old-form call with a readable reason → the block stands, the reason
//      is in no row and no answer; a v3 call with a sealed reason → only the
//      sealed form lies in the row, goes back as `reason_sealed`, never as
//      `reason`; a "sealed" reason without the PWCv1 prefix → 400. [core]
//
// Run: node signaling-server/soft-block-rights.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('soft-block-rights-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const childOutput = [];
let childExit = null;
let child = null;

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function json(r) { return { status: r.status, data: await r.json().catch(() => ({})) }; }

async function setSoftBlock(caller, spaceId, targetId, { reason = 'Smoke', ts = Date.now() } = {}) {
  const scope = 'space-post';
  // 2957g: the bare form is refused — v2 signs duration_days and the reason.
  const signature = await signCanonical(caller.priv, `soft-block-set:v2|${caller.id}|${targetId}|${scope}|${spaceId}|3|${encodeURIComponent(reason)}|${ts}`);
  return json(await fetch(`${BASE}/soft-block`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({
      device_id: targetId, scope, scope_target: spaceId, reason, duration_days: 3,
      set_by: caller.id, signature, timestamp: ts, set_by_public_key_jwk: caller.jwk,
    }),
  }));
}
async function listBlocks(caller, targetId, spaceId) {
  const ts = Date.now();
  const signature = await signCanonical(caller.priv, `soft-blocks-list|${caller.id}|${targetId}|${ts}`);
  const q = new URLSearchParams({ device_id: targetId, ...(spaceId ? { space_id: spaceId } : {}) });
  return json(await fetch(`${BASE}/soft-blocks?${q}`, {
    headers: {
      'x-aregoland-id': caller.id, 'x-aregoland-signature': signature,
      'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(caller.jwk),
    },
  }));
}
async function revokeSoftBlock(caller, blockId) {
  const ts = Date.now();
  const signature = await signCanonical(caller.priv, `soft-block-revoke|${caller.id}|${blockId}|${ts}`);
  return json(await fetch(`${BASE}/soft-block/${encodeURIComponent(blockId)}/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({ revoked_by: caller.id, signature, timestamp: ts, revoked_by_public_key_jwk: caller.jwk }),
  }));
}

// The founder's publish of the reader lists (same hash/canonical as server.js
// `canonicalAclsHash` and the client `publishSpaceChannelAcl`).
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return Buffer.from(digest).toString('hex');
}
let aclVersion = Date.now() - 10_000;
async function publishAcl(founder, spaceId, acls) {
  const ts = Date.now();
  const version = ++aclVersion;
  const hash = await canonicalAclsHashHex(acls);
  const signature = await signCanonical(founder.priv, `space-channel-acl|${spaceId}|${founder.id}|${version}|${hash}|${ts}`);
  return json(await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ space_id: spaceId, gruender_id: founder.id, version, timestamp: ts, acls, signature, gruender_public_key_jwk: founder.jwk }),
  }));
}

function withDb(fn) {
  const raw = new Database(TEST_DB);
  try {
    raw.pragma('journal_mode = WAL');
    raw.pragma('busy_timeout = 5000');
    return fn(raw);
  } finally {
    raw.close();
  }
}
function recordFounder(spaceId, founderId) {
  const now = new Date().toISOString();
  withDb((raw) => raw.prepare(
    `INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(space_id) DO UPDATE SET gruender_id = excluded.gruender_id, updated_at = excluded.updated_at`,
  ).run(spaceId, founderId, now, now));
}
function reasonRows(targetId) {
  return withDb((raw) => raw.prepare(`SELECT reason FROM aregoland_soft_blocks WHERE device_id = ?`).all(targetId).map((r) => r.reason));
}
async function setSealedSoftBlock(caller, spaceId, targetId, sealed, ts = Date.now()) {
  const scope = 'space-post';
  const signature = await signCanonical(caller.priv, `soft-block-set:v3|${caller.id}|${targetId}|${scope}|${spaceId}|3|${sealed}|${ts}`);
  return json(await fetch(`${BASE}/soft-block`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({
      device_id: targetId, scope, scope_target: spaceId, reason_sealed: sealed, duration_days: 3,
      set_by: caller.id, signature, timestamp: ts, set_by_public_key_jwk: caller.jwk,
    }),
  }));
}
function blockRows(targetId) {
  return withDb((raw) => raw.prepare(`SELECT id, status FROM aregoland_soft_blocks WHERE device_id = ?`).all(targetId));
}

const sockets = [];

async function run() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    await waitForReady();
    const founder = await makeIdentity();
    const victim = await makeIdentity();
    const stranger = await makeIdentity();
    const spaceId = gebundeneHausKennung(founder.id, 'soft-block-rights-2912v');
    recordFounder(spaceId, founder.id);
    const holder = await makeIdentity();
    const admin = await makeIdentity();
    for (const id of [founder, victim, stranger, holder, admin]) sockets.push(await online(TEST_PORT, id, { fsk: 18 }));

    let blockId = null;

    await check('1. stranger blocks in a foreign house → 403, no row [core]', async () => {
      const r = await setSoftBlock(stranger, spaceId, victim.id);
      assertEq(r.status, 403, 'status');
      assertEq(r.data.error, 'not_space_founder', 'error');
      assertEq(blockRows(victim.id).length, 0, 'rows');
    });

    await check('2. founder blocks → 200; the replayed call returns the same block', async () => {
      const ts = Date.now();
      const r = await setSoftBlock(founder, spaceId, victim.id, { ts });
      assertEq(r.status, 200, 'status');
      blockId = r.data.block?.id;
      if (!blockId) throw new Error('no block id');
      const again = await setSoftBlock(founder, spaceId, victim.id, { ts });
      assertEq(again.status, 200, 'replay status');
      assertEq(again.data.existing, true, 'replay existing');
      assertEq(again.data.block?.id, blockId, 'replay id');
      assertEq(blockRows(victim.id).length, 1, 'rows');
    });

    await check('2b. the founder sees the active block in his house, nobody else and nowhere else [core]', async () => {
      const mine = await listBlocks(founder, victim.id, spaceId);
      assertEq(mine.status, 200, 'founder status');
      assertEq(mine.data.blocks?.length, 1, 'founder sees one block');
      assertEq(mine.data.blocks?.[0]?.scope_target, spaceId, 'its house');
      const strangers = await listBlocks(stranger, victim.id, spaceId);
      assertEq(strangers.data.blocks?.length, 0, 'stranger sees none');
      const noSpace = await listBlocks(founder, victim.id, null);
      assertEq(noSpace.data.blocks?.length, 0, 'without space_id none');
      const other = await listBlocks(founder, victim.id, gebundeneHausKennung(stranger.id, 'other-house-3301'));
      assertEq(other.data.blocks?.length, 0, 'another house none');
    });

    await check('3. reason over 500 chars → 400 field_too_long', async () => {
      const r = await setSoftBlock(founder, spaceId, stranger.id, { reason: 'x'.repeat(501) });
      assertEq(r.status, 400, 'status');
      assertEq(r.data.error, 'field_too_long', 'error');
    });

    await check('4. victim lifts his own block → 403, block stays active [core]', async () => {
      const r = await revokeSoftBlock(victim, blockId);
      assertEq(r.status, 403, 'status');
      assertEq(r.data.error, 'not_space_founder', 'error');
      assertEq(blockRows(victim.id)[0]?.status, 'active', 'status in db');
    });

    await check('5. stranger lifts → 403', async () => {
      const r = await revokeSoftBlock(stranger, blockId);
      assertEq(r.status, 403, 'status');
      assertEq(blockRows(victim.id)[0]?.status, 'active', 'status in db');
    });

    await check('6. founder lifts → 200 revoked', async () => {
      const r = await revokeSoftBlock(founder, blockId);
      assertEq(r.status, 200, 'status');
      assertEq(r.data.status, 'revoked', 'answer');
      assertEq(blockRows(victim.id)[0]?.status, 'revoked', 'status in db');
    });

    // 2912am: the role permission, through the founder-published list.
    const activeRows = (id) => blockRows(id).filter(r => r.status === 'active');

    await check('7. no list published: holder and admin → 403 (founder only) [core]', async () => {
      for (const who of [holder, admin]) {
        const r = await setSoftBlock(who, spaceId, victim.id);
        assertEq(r.status, 403, 'status');
        assertEq(r.data.error, 'not_space_founder', 'error');
      }
      assertEq(activeRows(victim.id).length, 0, 'active rows');
    });

    await check('8. founder publishes __moderate__ = [holder] → 200', async () => {
      const r = await publishAcl(founder, spaceId, [
        { channel_id: '__call__', reader_ids: [holder.id, admin.id, victim.id] },
        { channel_id: '__moderate__', reader_ids: [holder.id] },
      ]);
      assertEq(r.status, 200, 'status');
    });

    let holderBlockId = null;
    await check('9. holder blocks → 200; admin not on the list → 403 [core]', async () => {
      const a = await setSoftBlock(admin, spaceId, victim.id);
      assertEq(a.status, 403, 'admin status');
      const r = await setSoftBlock(holder, spaceId, victim.id);
      assertEq(r.status, 200, 'holder status');
      holderBlockId = r.data.block?.id;
      if (!holderBlockId) throw new Error('no block id');
      assertEq(activeRows(victim.id).length, 1, 'active rows');
    });

    await check('10. holder may not block the founder → 403 target_is_founder', async () => {
      const r = await setSoftBlock(holder, spaceId, founder.id);
      assertEq(r.status, 403, 'status');
      assertEq(r.data.error, 'target_is_founder', 'error');
      assertEq(blockRows(founder.id).length, 0, 'rows');
    });

    await check('11. admin not on the list lifts → 403; holder lifts → 200', async () => {
      const a = await revokeSoftBlock(admin, holderBlockId);
      assertEq(a.status, 403, 'admin status');
      assertEq(activeRows(victim.id).length, 1, 'still active');
      const r = await revokeSoftBlock(holder, holderBlockId);
      assertEq(r.status, 200, 'holder status');
      assertEq(activeRows(victim.id).length, 0, 'active rows');
    });

    await check('11b. holder blocked in the house cannot lift his own block, still moderates [core]', async () => {
      const f = await setSoftBlock(founder, spaceId, holder.id);
      assertEq(f.status, 200, 'founder blocks holder');
      const own = f.data.block?.id;
      const r = await revokeSoftBlock(holder, own);
      assertEq(r.status, 403, 'self lift');
      assertEq(r.data.error, 'own_block', 'self lift error');
      assertEq(activeRows(holder.id).length, 1, 'own block still active');
      const s2 = await setSoftBlock(holder, spaceId, victim.id);
      assertEq(s2.status, 200, 'blocked holder still blocks');
      const l2 = await revokeSoftBlock(holder, s2.data.block?.id);
      assertEq(l2.status, 200, 'blocked holder still lifts');
      const l = await revokeSoftBlock(founder, own);
      assertEq(l.status, 200, 'founder lifts');
      assertEq(activeRows(holder.id).length, 0, 'holder free');
    });

    await check('11c. nobody blocks himself; a stuck self-set block is none [core]', async () => {
      for (const who of [holder, founder]) {
        const r = await setSoftBlock(who, spaceId, who.id);
        assertEq(r.status, 403, 'self block status');
        assertEq(r.data.error, 'target_is_self', 'self block error');
        assertEq(activeRows(who.id).length, 0, 'no self row');
      }
      // A row as a client before 4012x could leave it: set by the holder on himself.
      const now = new Date();
      withDb((raw) => raw.prepare(
        `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
         VALUES (?, ?, 'space-post', ?, '', ?, ?, ?, 'active')`,
      ).run('stuck-self-4012x', holder.id, spaceId, holder.id, now.toISOString(), new Date(now.getTime() + 86_400_000).toISOString()));
      const mine = await listBlocks(holder, holder.id, null);
      assertEq((mine.data.blocks ?? []).length, 0, 'the stuck row is not listed');
      const asFounder = await listBlocks(founder, holder.id, spaceId);
      assertEq((asFounder.data.blocks ?? []).length, 0, 'nor for the founder');
      const s2 = await setSoftBlock(holder, spaceId, victim.id);
      assertEq(s2.status, 200, 'the holder moderates');
      assertEq((await revokeSoftBlock(holder, s2.data.block?.id)).status, 200, 'and lifts');
    });

    let founderBlockId = null;
    await check('12. founder republishes without the list → holder 403 again [core]', async () => {
      const f = await setSoftBlock(founder, spaceId, victim.id);
      assertEq(f.status, 200, 'founder block');
      founderBlockId = f.data.block?.id;
      const p = await publishAcl(founder, spaceId, [
        { channel_id: '__call__', reader_ids: [holder.id, admin.id, victim.id] },
      ]);
      assertEq(p.status, 200, 'publish');
      const r = await revokeSoftBlock(holder, founderBlockId);
      assertEq(r.status, 403, 'holder lift');
      const s2 = await setSoftBlock(holder, spaceId, stranger.id);
      assertEq(s2.status, 403, 'holder set');
      assertEq(activeRows(victim.id).length, 1, 'still active');
    });

    await check('13. founder still lifts with no list → 200', async () => {
      const r = await revokeSoftBlock(founder, founderBlockId);
      assertEq(r.status, 200, 'status');
      assertEq(activeRows(victim.id).length, 0, 'active rows');
    });

    await check('14. stage suggestion: one house, its moderators only [core]', async () => {
      const otherSpace = gebundeneHausKennung(stranger.id, 'soft-block-suggestion-3408');
      recordFounder(otherSpace, stranger.id);
      assertEq((await setSoftBlock(founder, spaceId, victim.id)).status, 200, 'block in house A');
      assertEq((await setSoftBlock(stranger, otherSpace, victim.id)).status, 200, 'block in house B');
      const neutral = JSON.stringify({ stage: 1, days: 1, count30: 0, count90: 0 });
      const own = await listBlocks(founder, victim.id, spaceId);
      assertEq(own.status, 200, 'founder status');
      assertEq(own.data.suggestion?.count30, 1, 'founder A counts house A only');
      assertEq(own.data.suggestion?.stage, 2, 'founder A stage');
      const b = await listBlocks(stranger, victim.id, otherSpace);
      assertEq(b.data.suggestion?.count90, 1, 'founder B counts house B only');
      for (const [label, r] of [
        ['founder A without space_id', await listBlocks(founder, victim.id, null)],
        ['founder A asking for house B', await listBlocks(founder, victim.id, otherSpace)],
        ['founder B asking for house A', await listBlocks(stranger, victim.id, spaceId)],
        ['admin without the right', await listBlocks(admin, victim.id, spaceId)],
      ]) {
        assertEq(r.status, 200, `${label} status`);
        assertEq(JSON.stringify(r.data.suggestion), neutral, label);
      }
    });

    await check('15. the reason is never readable on the server — old form dropped, sealed form only [core]', async () => {
      const plainTarget = await makeIdentity();
      const old = await setSoftBlock(founder, spaceId, plainTarget.id, { reason: 'Lesbarer-Grund-3398' });
      assertEq(old.status, 200, 'old form still accepted');
      assertEq(old.data.block?.reason, '', 'answer carries no readable reason');
      assertEq(reasonRows(plainTarget.id)[0], '', 'row carries no readable reason');
      const asFounder = await listBlocks(founder, plainTarget.id, spaceId);
      assertEq(JSON.stringify(asFounder.data).includes('Lesbarer-Grund-3398'), false, 'list carries no readable reason');

      const sealedTarget = await makeIdentity();
      const sealed = 'enc:pw1:' + Buffer.from('opaque-3398').toString('base64');
      const r = await setSealedSoftBlock(founder, spaceId, sealedTarget.id, sealed);
      assertEq(r.status, 200, 'v3 status');
      assertEq(r.data.block?.reason, '', 'v3 answer reason');
      assertEq(r.data.block?.reason_sealed, sealed, 'v3 answer reason_sealed');
      assertEq(reasonRows(sealedTarget.id)[0], sealed, 'row holds the sealed form');
      const own = await listBlocks(sealedTarget, sealedTarget.id, null);
      assertEq(own.data.blocks?.[0]?.reason, '', 'own list reason');
      assertEq(own.data.blocks?.[0]?.reason_sealed, sealed, 'own list reason_sealed');

      const bad = await setSealedSoftBlock(founder, spaceId, (await makeIdentity()).id, 'Klartext-als-Siegel');
      assertEq(bad.status, 400, 'unprefixed sealed status');
      assertEq(bad.data.error, 'field_too_long', 'unprefixed sealed error');
    });
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.message || err));
  } finally {
    if (checksFail) for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
