// Smoke for 556 — the device side of questions in a house call
// (`src/app/lib/call-questions.ts`), driven against the REAL server state
// rules (`signaling-server/call-questions.js`) through a small in-memory
// relay that mirrors the `space_call_qa_*` glue in server.js.
//
// Checked: the first asker makes the key and the server only ever sees its
// fingerprint and sealed bytes; a late device gets the key from a holder,
// sealed under the holder's call sender key, and reads the questions; a
// holder that hands over a different key is not believed; an anonymous
// question reaches the others without an asker; a key share whose sender key
// has not arrived yet opens once it does.
//
// Run: `npx tsx tests/call-questions-client.smoke.mjs`.

import { CallQuestions } from '../src/app/lib/call-questions.ts';
import {
  createCallQuestions, claimKey, keyHoldersFor, resetQuestions, askQuestion, voteQuestion,
  moderateQuestion, questionsSnapshot, questionUpdateFor, readSealed, isKeyId,
} from '../signaling-server/call-questions.js';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }
const tick = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

const SPACE = 'space-556';

/** A call: the relay, its devices and every frame the server saw. */
function makeCall(moderators) {
  const qa = createCallQuestions();
  const devices = new Map();
  const seen = [];
  const deliver = (id, frame) => devices.get(id)?.q.handleFrame(JSON.parse(JSON.stringify(frame)));
  const meta = () => ({ type: 'space_call_qa_meta', spaceId: SPACE, keyId: qa.keyId, approval: qa.approval });
  const fanOut = (changed) => {
    for (const pid of devices.keys()) for (const q of changed) {
      const u = questionUpdateFor(q, pid, moderators.includes(pid));
      if (u) deliver(pid, u.question ? { type: 'space_call_qa_question', spaceId: SPACE, question: u.question } : { type: 'space_call_qa_gone', spaceId: SPACE, id: u.gone });
    }
  };
  const server = (me, msg) => {
    seen.push(JSON.stringify(msg));
    switch (msg.type) {
      case 'space_call_qa_sync':
        deliver(me, meta());
        deliver(me, { type: 'space_call_qa_snapshot', spaceId: SPACE, questions: questionsSnapshot(qa, me, moderators.includes(me)) });
        return;
      case 'space_call_qa_key': {
        const before = qa.keyId;
        if (claimKey(qa, me, msg.keyId) && before !== qa.keyId) for (const id of devices.keys()) deliver(id, meta());
        else deliver(me, meta());
        return;
      }
      case 'space_call_qa_key_have':
        if (isKeyId(msg.keyId) && msg.keyId === qa.keyId) qa.holders.add(me);
        return;
      case 'space_call_qa_key_request': {
        if (qa.keyId === null) { deliver(me, meta()); return; }
        const holders = keyHoldersFor(qa, devices.keys(), me);
        if (!holders.length) { resetQuestions(qa); for (const id of devices.keys()) deliver(id, { ...meta(), reset: true }); return; }
        for (const h of holders) deliver(h, { type: 'space_call_qa_key_request', spaceId: SPACE, fromId: me });
        return;
      }
      case 'space_call_qa_key_share': {
        const sealed = readSealed(msg.sealed);
        if (!sealed || !qa.holders.has(me)) return;
        const frame = { type: 'space_call_qa_key_share', spaceId: SPACE, fromId: me, keyId: qa.keyId, sealed };
        const tamper = devices.get(me)?.tamperShare;
        deliver(msg.targetId, tamper ? tamper(frame) : frame);
        return;
      }
      case 'space_call_qa_ask': {
        const r = askQuestion(qa, me, { sealed: msg.sealed, keyId: msg.keyId, anon: msg.anon === true }, Date.now());
        if (!r.error) fanOut([r.question]);
        return;
      }
      case 'space_call_qa_vote': { const q = voteQuestion(qa, me, msg.id, msg.on === true); if (q) fanOut([q]); return; }
      case 'space_call_qa_moderate': { if (!moderators.includes(me)) return; const c = moderateQuestion(qa, msg.id, msg.action); if (c) fanOut(c); return; }
    }
  };
  /** Sender keys: every device's own; `peerKeys` says which it holds of the others. */
  const senderKeys = new Map();
  const join = (id, { holdsPeerKeys = true } = {}) => {
    senderKeys.set(id, crypto.getRandomValues(new Uint8Array(32)));
    const views = [];
    const dev = { views, holdsPeerKeys, tamperShare: null };
    dev.q = new CallQuestions({
      spaceId: SPACE,
      send: (frame) => { queueMicrotask(() => server(id, frame)); return true; },
      lineOpen: () => true,
      e2ee: {
        loadOwnKey: async () => senderKeys.get(id),
        loadPeerKey: async (peer) => (dev.holdsPeerKeys ? senderKeys.get(peer) ?? null : null),
      },
      onChange: (v) => views.push(v),
    }, id);
    devices.set(id, dev);
    dev.q.sync();
    return dev;
  };
  return { qa, join, seen, devices };
}
const last = (dev) => dev.views.at(-1) ?? { questions: [] };
const texts = (dev) => last(dev).questions.map((q) => q.text).sort();

await check('first asker makes the key; the server sees only a fingerprint and sealed bytes', async () => {
  const call = makeCall(['A']);
  const a = call.join('A'); const b = call.join('B');
  await settle();
  await b.q.ask('Wann ist das Sommerfest?', false);
  await settle();
  assertTrue(/^[0-9a-f]{64}$/.test(call.qa.keyId ?? ''), 'a fingerprint stands');
  assertTrue(texts(a).join() === 'Wann ist das Sommerfest?', `moderator reads it: ${texts(a)}`);
  assertTrue(last(a).questions[0].by === 'B', 'named: asker B');
  assertTrue(!call.seen.some((f) => f.includes('Sommerfest')), 'the text never passed the server readable');
});

await check('late device gets the key from a holder and reads the questions', async () => {
  const call = makeCall(['A']);
  const a = call.join('A'); call.join('B');
  await settle();
  await a.q.ask('Gibt es Parkplätze?', false);
  await settle();
  const c = call.join('C');
  await settle();
  assertTrue(texts(c).join() === 'Gibt es Parkplätze?', `late C reads: ${texts(c)}`);
  assertTrue(call.qa.holders.has('C'), 'C reported holding it');
});

await check('anonymous: nobody gets an asker, the asker sees it as his', async () => {
  const call = makeCall(['A']);
  const a = call.join('A'); const b = call.join('B'); const c = call.join('C');
  await settle();
  await c.q.ask('Anonyme Frage', true);
  await settle();
  for (const d of [a, b]) assertTrue(last(d).questions[0]?.by === null && last(d).questions[0]?.text === 'Anonyme Frage', 'no asker for the others');
  assertTrue(last(c).questions[0]?.mine === true, 'mine for C');
});

await check('a holder that hands over another key is not believed', async () => {
  const call = makeCall(['A']);
  const a = call.join('A');
  await settle();
  await a.q.ask('Echte Frage', false);
  await settle();
  // A forges: it hands over a different key, properly sealed under its own
  // sender key — only the fingerprint can tell.
  a.q['key'] = crypto.getRandomValues(new Uint8Array(32));
  const c = call.join('C');
  await settle();
  assertTrue(!call.qa.holders.has('C'), 'C did not take the forged key');
  assertTrue(last(c).questions.every((q) => q.text === null), 'C reads nothing');
});

await check('a share whose sender key is not here yet opens when it lands', async () => {
  const call = makeCall(['A']);
  const a = call.join('A');
  await settle();
  await a.q.ask('Später lesbar', false);
  await settle();
  const c = call.join('C', { holdsPeerKeys: false });
  await settle();
  assertTrue(last(c).questions[0]?.text === null, 'not readable yet');
  c.holdsPeerKeys = true;
  c.q.onKeysChanged();
  await settle();
  assertTrue(last(c).questions[0]?.text === 'Später lesbar', 'readable after the sender key arrived');
});

await check('all holders gone: the questions go, the next asker makes a new key', async () => {
  const call = makeCall([]);
  const a = call.join('A');
  await settle();
  await a.q.ask('Alte Frage', false);
  await settle();
  const oldKey = call.qa.keyId;
  call.devices.delete('A');
  const b = call.join('B');
  await settle();
  assertTrue(call.qa.keyId === null && last(b).questions.length === 0, 'reset after nobody could hand the key on');
  await b.q.ask('Neue Frage', false);
  await settle();
  assertTrue(call.qa.keyId && call.qa.keyId !== oldKey && texts(b).join() === 'Neue Frage', 'new key, new question');
});

if (failures > 0) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
console.log('\nAll checks passed.');
