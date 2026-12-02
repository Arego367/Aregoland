// Smoke for 556 — questions in a house call (call-questions.js + the
// `space_call_qa_*` handlers in server.js).
//
// Pure part: the state rules (first key claim wins, approval puts a question
// on hold, reject deletes, one pin at a time, anonymous = no `by` for anyone).
// Server part: a real server in a sub-process, three members, m1 the only
// moderator (`__call_mod__`). Checked: the asker's id never reaches anyone for
// an anonymous question — not even the moderator; a non-moderator's moderation
// does nothing; a held question reaches only the moderator and the asker; a
// rejected one disappears for the asker; a key request reaches a holder; an
// unproven line with a member's claimed id acts for nobody.
//
// Run: `node signaling-server/call-questions.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online, lineProof } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('call-questions-smoke.db');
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

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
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
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function publishAcl(spaceId, founder, acls, version) {
  const ts = Date.now();
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.deviceId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

// Öffnet eine WS, meldet sich signiert an und joint space-call:<spaceId>. Bleibt
// offen (für mute/kick-Befehle); löst nach space_call_joined/space_call_error auf.
function openMember(spaceId, identity) {
  const ws = new WebSocket(WS_URL);
  const log = [];
  let resolveJoin;
  const handle = {
    ws, log,
    send: (obj) => ws.send(JSON.stringify(obj)),
    received: (type) => log.some(m => m.type === type),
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

import {
  createCallQuestions, claimKey, askQuestion, moderateQuestion, voteQuestion,
  questionView, questionsSnapshot, keyHoldersFor,
} from './call-questions.js';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const SEALED = { v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDRA==' };
// 5659a: a question's id is its sealed text's nonce — one nonce per ask.
const sealedN = (n) => ({ v: 1, iv: `AAAAAAAAAAAAAA+${'ABCDEFGHIJ'[n]}`, ct: 'QUJDRA==' });
const idN = (n) => `qAAAAAAAAAAAAAA-${'ABCDEFGHIJ'[n]}`;
const Q1 = idN(1), Q2 = idN(2), Q3 = idN(3);

console.log('pure');
await check('first key claim wins, a second fingerprint changes nothing', async () => {
  const qa = createCallQuestions();
  assertTrue(claimKey(qa, 'd1', KEY_A), 'first claim');
  assertTrue(!claimKey(qa, 'd2', KEY_B), 'second claim with another key refused');
  assertTrue(qa.keyId === KEY_A, 'key stays A');
  assertTrue(askQuestion(qa, 'd2', { sealed: SEALED, keyId: KEY_B }, 1).error === 'no_key', 'question under B refused');
});
await check('anonymous: no `by` for anyone, the moderator included; mine only for the asker', async () => {
  const qa = createCallQuestions();
  claimKey(qa, 'd1', KEY_A);
  const { question } = askQuestion(qa, 'd2', { sealed: SEALED, keyId: KEY_A, anon: true }, 1);
  const forMod = questionView(question, 'd1', true);
  const forAsker = questionView(question, 'd2', false);
  assertTrue(forMod.by === null && !forMod.mine, 'moderator sees no asker');
  assertTrue(!JSON.stringify(forMod).includes('d2'), 'asker id nowhere in the moderator view');
  assertTrue(forAsker.mine && forAsker.by === null, 'asker sees it as his');
});
await check('approval: held for moderator + asker only; reject deletes', async () => {
  const qa = createCallQuestions();
  claimKey(qa, 'd1', KEY_A);
  qa.approval = true;
  const { question } = askQuestion(qa, 'd2', { sealed: SEALED, keyId: KEY_A }, 1);
  assertTrue(question.status === 'pending', 'pending');
  assertTrue(questionsSnapshot(qa, 'd3', false).length === 0, 'third member sees nothing');
  assertTrue(questionsSnapshot(qa, 'd2', false).length === 1, 'asker sees his');
  assertTrue(questionsSnapshot(qa, 'd1', true).length === 1, 'moderator sees it');
  assertTrue(voteQuestion(qa, 'd3', question.id, true) === null, 'no vote on a held question');
  moderateQuestion(qa, question.id, 'reject');
  assertTrue(qa.questions.size === 0, 'rejected is gone');
});
await check('one pin at a time; answered and hidden leave the open list', async () => {
  const qa = createCallQuestions();
  claimKey(qa, 'd1', KEY_A);
  const a = askQuestion(qa, 'd2', { sealed: sealedN(1), keyId: KEY_A }, 1).question;
  const b = askQuestion(qa, 'd3', { sealed: sealedN(2), keyId: KEY_A }, 2).question;
  moderateQuestion(qa, a.id, 'now');
  const changed = moderateQuestion(qa, b.id, 'now');
  assertTrue(changed.length === 2 && !a.now && b.now, 'pin moved');
  moderateQuestion(qa, b.id, 'answered');
  assertTrue(b.status === 'answered' && !b.now, 'answered unpins');
  moderateQuestion(qa, a.id, 'hide');
  assertTrue(questionView(a, 'd2', false) === null, 'hidden: not even the asker');
  assertTrue(questionView(a, 'd1', true).status === 'hidden', 'moderator keeps it');
  moderateQuestion(qa, a.id, 'unhide');
  assertTrue(a.status === 'open', 'shown again');
});
await check('votes: one per device, take back, holders only from the call', async () => {
  const qa = createCallQuestions();
  claimKey(qa, 'd1', KEY_A);
  const a = askQuestion(qa, 'd2', { sealed: SEALED, keyId: KEY_A }, 1).question;
  voteQuestion(qa, 'd3', a.id, true);
  assertTrue(voteQuestion(qa, 'd3', a.id, true) === null, 'second vote is nothing');
  assertTrue(a.votes.size === 1, 'one vote');
  voteQuestion(qa, 'd3', a.id, false);
  assertTrue(a.votes.size === 0, 'taken back');
  assertTrue(keyHoldersFor(qa, ['d2', 'd3'], 'd3').length === 0, 'd1 left: no holder present');
});
await check('5659a: the id is the nonce — the same at every place; a nonce twice is refused; a nonce must be 12 bytes', async () => {
  const one = createCallQuestions();
  const two = createCallQuestions();
  claimKey(one, 'd1', KEY_A);
  claimKey(two, 'd1', KEY_A);
  askQuestion(two, 'd3', { sealed: sealedN(2), keyId: KEY_A }, 1);
  const a = askQuestion(one, 'd2', { sealed: sealedN(1), keyId: KEY_A }, 1).question;
  const b = askQuestion(two, 'd2', { sealed: sealedN(1), keyId: KEY_A }, 5).question;
  assertTrue(a.id === Q1 && b.id === Q1, `same id at both, ${a.id} / ${b.id}`);
  assertTrue(askQuestion(one, 'd3', { sealed: sealedN(1), keyId: KEY_A }, 2).error === 'duplicate', 'nonce twice refused');
  assertTrue(askQuestion(one, 'd3', { sealed: { v: 1, iv: 'AAAA', ct: 'QUJDRA==' }, keyId: KEY_A }, 2).error === 'bad_question', 'short nonce refused');
});

// 1130a: identities before the server starts (age list read at start).
const founder = await generateIdentity();
const m1 = await generateIdentity(); // moderator
const m2 = await generateIdentity();
const m3 = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [m1.deviceId]: 18, [m2.deviceId]: 18, [m3.deviceId]: 18 }),
    },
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
      if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await sleep(100);
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-556-questions');
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    console.log('server');
    await check('setup: anchor + __call__=[m1,m2,m3] + __call_mod__=[m1]', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`);
      const anchor = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertTrue(anchor.status === 200, `anchor ${anchor.status}`);
      const res = await publishAcl(spaceId, founder, [
        { channel_id: '__call__', reader_ids: [m1.deviceId, m2.deviceId, m3.deviceId] },
        { channel_id: '__call_mod__', reader_ids: [m1.deviceId] },
      ], 1);
      assertTrue(res.status === 200, `acl ${res.status}`);
    });

    const a = openMember(spaceId, m1); await a.waitJoined;
    const b = openMember(spaceId, m2); await b.waitJoined;
    const c = openMember(spaceId, m3); await c.waitJoined;
    sockets.push(a, b, c);
    await sleep(200);
    const qa = (h, type) => h.log.filter((m) => m.type === type);
    const lastQ = (h, id) => qa(h, 'space_call_qa_question').filter((m) => m.question.id === id).at(-1)?.question;

    await check('ask before any key → refused no_key; claim → meta with the key to all', async () => {
      b.send({ type: 'space_call_qa_ask', spaceId, sealed: SEALED, keyId: KEY_A });
      await sleep(200);
      assertTrue(qa(b, 'space_call_qa_refused').some((m) => m.reason === 'no_key'), 'no_key');
      b.send({ type: 'space_call_qa_key', spaceId, keyId: KEY_A });
      await sleep(200);
      for (const h of [a, b, c]) assertTrue(qa(h, 'space_call_qa_meta').some((m) => m.keyId === KEY_A), 'meta to every member');
    });

    await check('named question: everyone sees the asker; anonymous: nobody, the moderator included', async () => {
      b.send({ type: 'space_call_qa_ask', spaceId, sealed: sealedN(1), keyId: KEY_A });
      await sleep(200);
      assertTrue(lastQ(a, Q1)?.by === m2.deviceId && lastQ(c, Q1)?.by === m2.deviceId, 'named q1 by m2');
      c.send({ type: 'space_call_qa_ask', spaceId, sealed: sealedN(2), keyId: KEY_A, anon: true });
      await sleep(200);
      assertTrue(lastQ(a, Q2)?.by === null && lastQ(b, Q2)?.by === null, 'anonymous q2 has no asker');
      assertTrue(lastQ(c, Q2)?.mine === true, 'asker sees mine');
      const toModerator = a.log.filter((m) => String(m.type).startsWith('space_call_qa_')).map((m) => JSON.stringify(m)).join('\n');
      const q2Frames = toModerator.split('\n').filter((l) => l.includes(`"id":"${Q2}"`));
      assertTrue(q2Frames.length > 0 && q2Frames.every((l) => !l.includes(m3.deviceId)), 'm3 id in no q2 frame to the moderator');
    });

    await check('vote: count goes to all, voted only for the voter', async () => {
      c.send({ type: 'space_call_qa_vote', spaceId, id: Q1, on: true });
      await sleep(200);
      assertTrue(lastQ(a, Q1)?.votes === 1 && lastQ(a, Q1)?.voted === false, 'moderator: 1, not his');
      assertTrue(lastQ(c, Q1)?.voted === true, 'voter: voted');
    });

    await check('a non-moderator moderates → nothing happens', async () => {
      const before = a.log.length;
      b.send({ type: 'space_call_qa_moderate', spaceId, id: Q1, action: 'hide' });
      b.send({ type: 'space_call_qa_settings', spaceId, approval: true });
      await sleep(200);
      assertTrue(a.log.length === before, 'no frame came out of it');
    });

    await check('approval on: held question reaches moderator + asker only; reject → gone for the asker', async () => {
      a.send({ type: 'space_call_qa_settings', spaceId, approval: true });
      await sleep(150);
      assertTrue(qa(c, 'space_call_qa_meta').at(-1)?.approval === true, 'approval to all');
      b.send({ type: 'space_call_qa_ask', spaceId, sealed: sealedN(3), keyId: KEY_A });
      await sleep(200);
      assertTrue(lastQ(a, Q3)?.status === 'pending', 'moderator has it');
      assertTrue(lastQ(b, Q3)?.status === 'pending' && lastQ(b, Q3)?.mine, 'asker has it');
      assertTrue(!lastQ(c, Q3), 'third member has nothing');
      a.send({ type: 'space_call_qa_moderate', spaceId, id: Q3, action: 'reject' });
      await sleep(200);
      assertTrue(qa(b, 'space_call_qa_gone').some((m) => m.id === Q3), 'gone for the asker');
      assertTrue(!qa(c, 'space_call_qa_gone').some((m) => m.id === Q3), 'never-seen: no gone either');
    });

    await check('hide: gone for the others, kept for the moderator; now pins', async () => {
      a.send({ type: 'space_call_qa_moderate', spaceId, id: Q1, action: 'hide' });
      await sleep(200);
      assertTrue(qa(c, 'space_call_qa_gone').some((m) => m.id === Q1), 'gone for m3');
      assertTrue(lastQ(a, Q1)?.status === 'hidden', 'hidden for the moderator');
      a.send({ type: 'space_call_qa_moderate', spaceId, id: Q2, action: 'now' });
      await sleep(200);
      assertTrue(lastQ(b, Q2)?.now === true, 'pinned for all');
    });

    await check('key request reaches the holder; a sync gives a late view', async () => {
      c.send({ type: 'space_call_qa_key_request', spaceId });
      await sleep(200);
      assertTrue(qa(b, 'space_call_qa_key_request').some((m) => m.fromId === m3.deviceId), 'holder m2 asked');
      b.send({ type: 'space_call_qa_key_share', spaceId, targetId: m3.deviceId, sealed: SEALED });
      await sleep(200);
      assertTrue(qa(c, 'space_call_qa_key_share').some((m) => m.fromId === m2.deviceId && m.keyId === KEY_A), 'share delivered');
      c.send({ type: 'space_call_qa_sync', spaceId });
      await sleep(200);
      const snap = qa(c, 'space_call_qa_snapshot').at(-1);
      assertTrue(snap && snap.questions.map((q) => q.id).join(',') === Q2, `m3 sees only q2, saw ${snap?.questions.map((q) => q.id)}`);
    });

    await check('unproven line with m1\'s claimed id moderates → nothing', async () => {
      const fake = new WebSocket(WS_URL);
      await new Promise((r) => fake.on('open', r));
      fake.send(JSON.stringify({ type: 'auth', deviceId: m1.deviceId }));
      await sleep(200);
      const before = b.log.length;
      fake.send(JSON.stringify({ type: 'space_call_qa_moderate', spaceId, id: Q2, action: 'hide' }));
      await sleep(200);
      assertTrue(b.log.length === before, 'no effect');
      try { fake.close(); } catch {}
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGKILL');
  }

  if (failures > 0) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
  console.log('\nAll checks passed.');
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
