// 2702x — the node's Wünsche (daemon/wishes.js, wishes-crypto.js,
// wishes-socket.js), without a server: frames in, frames out.
//
// Held here:
//  * Sealing: a packet sealed to the node opens only with the node key and
//    the node's own id; what the node seals opens with the member's key.
//  * Member list and snapshot only from the founder; an `add` only of a record
//    the sending device signed, in its own member's name; moderation kinds
//    only from a moderator; a node-signed record never comes in this way.
//  * A request is answered with what that member may hold (no report for a
//    plain member), sealed to the asking device.
//  * The node writes only its kinds, only while the founder's grant is on, in
//    its own name; a decision only about the item's real author; its proof
//    holds against its public key; it goes to every device that may hold it.
//  * The socket: 0600, status/list/write.
//
// Run: `node daemon/wishes.smoke.mjs`.

import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createConnection } from 'net';
import { createWishes } from './wishes.js';
import { openSealed, sealFor, wishWriteCanonical } from './wishes-crypto.js';
import { startWishesSocket } from './wishes-socket.js';

const { subtle } = globalThis.crypto;
let failed = 0;
let passed = 0;
function ok(cond, msg) { if (cond) { passed++; console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

async function keyPair() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await subtle.exportKey('jwk', kp.publicKey);
  return { priv: kp.privateKey, privJwk: await subtle.exportKey('jwk', kp.privateKey), pub: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
}

const NODE_ID = 'node-AbCdEfGhIjKlMnOp';
const SPACE = 'space-2702x';
const node = await keyPair();
const founderDev = { id: 'AC-F0', ...(await keyPair()) };
const modDev = { id: 'AC-M0', ...(await keyPair()) };
const annaDev = { id: 'AC-A0', ...(await keyPair()) };
const annaPhone = { id: 'AC-A1', ...(await keyPair()) };

const T = new Date(Date.now() - 60_000).toISOString();
const proofBy = (dev, kind, id) => ({ v: 1, space_id: SPACE, record_kind: kind, record_id: id, signer_id: dev.id, account_signature: 'x' });
const roster = [
  { member_id: founderDev.id, name: 'Sandra', founder: true, moderator: true, devices: [{ device_id: founderDev.id, key_jwk: founderDev.pub }] },
  { member_id: modDev.id, name: 'Mo', founder: false, moderator: true, devices: [{ device_id: modDev.id, key_jwk: modDev.pub }] },
  { member_id: annaDev.id, name: 'Anna', founder: false, moderator: false, devices: [{ device_id: annaDev.id, key_jwk: annaDev.pub }, { device_id: annaPhone.id, key_jwk: annaPhone.pub }] },
];
const grantRec = (moderates) => ({
  id: `node:${NODE_ID}`, spaceId: SPACE, nodeId: NODE_ID, nodeKeyJwk: node.pub, label: 'Aregoland KZ', moderates,
  byId: founderDev.id, updatedAt: new Date().toISOString(), writeProof: proofBy(founderDev, 'node', `node:${NODE_ID}`),
});
const wishA = { id: 'w1', spaceId: SPACE, text: 'Training', category: 'Idee', authorId: annaDev.id, createdAt: T, updatedAt: T, writeProof: proofBy(annaDev, 'wish', 'w1') };
const reportA = { id: 'r1', spaceId: SPACE, targetId: 'w1', targetKind: 'wish', offence: 'spam', reporterId: modDev.id, createdAt: T, updatedAt: T, writeProof: proofBy(modDev, 'report', 'r1') };

console.log('\n── sealing ──');
{
  const enc = await sealFor(NODE_ID, node.pub, { hallo: 'Knoten' });
  ok((await openSealed(node.privJwk, NODE_ID, enc))?.hallo === 'Knoten', 'sealed to the node → the node opens it');
  ok((await openSealed(node.privJwk, 'node-other', enc)) === null, 'bound to the node id: under another id it does not open');
  ok((await openSealed(founderDev.privJwk, NODE_ID, enc)) === null, 'another key does not open it');
  ok((await openSealed(node.privJwk, NODE_ID, 'AAAA')) === null, 'rubbish → null, no throw');
}

const db = new Database(':memory:');
const sent = [];
const wishes = createWishes({ db, nodeId: NODE_ID, spaceId: SPACE, privateKeyJwk: node.privJwk, signKey: node.priv, send: (f) => { sent.push(f); return true; } });
const frame = async (from, fromFounder, payload) => wishes.handleFrame({
  type: 'node_wishes', space_id: SPACE, from, from_founder: fromFounder, enc: await sealFor(NODE_ID, node.pub, payload),
});
const msg = (op, extra) => ({ kind: 'space-wishes', op, space_id: SPACE, ts: new Date().toISOString(), ...extra });
const opened = async (dev) => {
  const out = [];
  for (const f of sent.filter((x) => x.target_user_id === dev.id)) out.push(await openSealed(dev.privJwk, dev.id, f.enc));
  return out;
};

console.log('\n── what the node takes ──');
{
  await frame(annaDev.id, false, msg('roster', { founder_id: founderDev.id, members: roster }));
  ok(wishes.status().members === 0, 'a member list from a non-founder → not taken');
  await frame(founderDev.id, true, msg('roster', { founder_id: founderDev.id, members: roster }));
  ok(wishes.status().members === 3, 'the founder\'s member list → taken');
  const notAnnas = { ...wishA, id: 'w0', writeProof: proofBy(founderDev, 'wish', 'w0') };
  await frame(annaDev.id, false, msg('snapshot', { records: { wish: [notAnnas], report: [reportA] } }));
  ok(wishes.status().counts.wish === 0 && wishes.status().counts.report === 0, 'a snapshot from a non-founder → nothing it did not sign itself (4356)');
  await frame('AC-STRANGER', false, msg('snapshot', { records: { wish: [wishA] } }));
  ok(wishes.status().counts.wish === 0, 'a snapshot from a device not on the list → not taken');
  await frame(founderDev.id, true, msg('snapshot', { records: { node: [grantRec(true)], wish: [wishA], report: [reportA] } }));
  ok(wishes.status().counts.wish === 1 && wishes.status().counts.report === 1 && wishes.status().moderating, 'the founder\'s snapshot → taken, the grant is on');

  const w2 = { ...wishA, id: 'w2', writeProof: proofBy(annaDev, 'wish', 'w2') };
  await frame(annaPhone.id, false, msg('add', { record_kind: 'wish', record: w2 }));
  ok(wishes.status().counts.wish === 1, 'an add signed by another device than the sender → not taken');
  await frame(annaDev.id, false, msg('add', { record_kind: 'wish', record: w2 }));
  ok(wishes.status().counts.wish === 2, 'Anna\'s own signed wish from Anna\'s device → taken');
  const inModsName = { ...wishA, id: 'w3', authorId: modDev.id, writeProof: proofBy(annaDev, 'wish', 'w3') };
  await frame(annaDev.id, false, msg('add', { record_kind: 'wish', record: inModsName }));
  ok(wishes.status().counts.wish === 2, 'a wish in another member\'s name → not taken');
  const annaVerdict = { id: 'verdict:w1', spaceId: SPACE, itemId: 'w1', itemKind: 'wish', status: 'geplant', reason: 'x', byId: annaDev.id, updatedAt: T, writeProof: proofBy(annaDev, 'verdict', 'verdict:w1') };
  await frame(annaDev.id, false, msg('add', { record_kind: 'verdict', record: annaVerdict }));
  ok(wishes.status().counts.verdict === 0, 'a verdict from a plain member → not taken');
  const modVerdict = { ...annaVerdict, byId: modDev.id, writeProof: proofBy(modDev, 'verdict', 'verdict:w1') };
  await frame(modDev.id, false, msg('add', { record_kind: 'verdict', record: modVerdict }));
  ok(wishes.status().counts.verdict === 1, 'a verdict from a moderator → taken');
  const fakeNode = { ...modVerdict, updatedAt: new Date().toISOString(), writeProof: { ...modVerdict.writeProof, signer_kind: 'node' } };
  await frame(modDev.id, false, msg('add', { record_kind: 'verdict', record: fakeNode }));
  ok(JSON.stringify(wishes.list().records.verdict[0].writeProof).indexOf('"node"') < 0, 'a record with a node proof does not come in over a member');
  const fakeGrant = { ...grantRec(false), byId: annaDev.id, writeProof: proofBy(annaDev, 'node', `node:${NODE_ID}`) };
  await frame(annaDev.id, false, msg('add', { record_kind: 'node', record: fakeGrant }));
  ok(wishes.status().moderating, 'a member cannot switch the node off (founder kind)');
}

console.log('\n── what the node answers ──');
{
  sent.length = 0;
  await frame(annaDev.id, false, msg('request'));
  const toAnna = await opened(annaDev);
  ok(sent.every((f) => f.type === 'node_wishes_send' && f.space_id === SPACE && f.target_user_id === annaDev.id), 'a request is answered to the asking device only');
  const kinds = toAnna.flatMap((p) => Object.keys(p.records));
  ok(kinds.includes('wish') && !kinds.includes('report'), 'Anna gets the wishes, not the report');
  sent.length = 0;
  await frame(modDev.id, false, msg('request'));
  ok((await opened(modDev)).flatMap((p) => Object.keys(p.records)).includes('report'), 'a moderator gets the report');
  sent.length = 0;
  await frame('AC-STRANGER', false, msg('request'));
  ok(sent.length === 0, 'a device not on the list gets nothing');
}

console.log('\n── what the node writes ──');
{
  let r = await wishes.write('wish', { text: 'x' });
  ok(!r.ok && r.error === 'kind_not_allowed', 'a wish → kind_not_allowed (a node is not a person)');
  r = await wishes.write('verdict', { itemId: 'w2', itemKind: 'wish', status: 'geplant', reason: '' });
  ok(!r.ok && r.error === 'invalid', 'a verdict without a reason → invalid');
  sent.length = 0;
  r = await wishes.write('verdict', { itemId: 'w2', itemKind: 'wish', status: 'geplant', reason: 'Ab November.', byId: annaDev.id });
  ok(r.ok && r.record.byId === NODE_ID && r.record.id === 'verdict:w2' && r.record.spaceId === SPACE, 'a verdict in the node\'s own name (a given byId is overwritten)');
  const p = r.record.writeProof;
  const key = await subtle.importKey('jwk', node.pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(p.node_signature, 'base64'), new TextEncoder().encode(wishWriteCanonical(p, r.record)));
  ok(p.signer_kind === 'node' && p.signer_id === NODE_ID && valid, 'its proof holds against the node key');
  ok(new Set(sent.map((f) => f.target_user_id)).size === 4 && r.sent === 4, 'sent to every device of the list (founder, moderator, both of Anna\'s)');
  ok((await opened(annaPhone))[0]?.record?.id === 'verdict:w2', 'Anna\'s second device opens it');
  r = await wishes.write('decision', { targetId: 'w2', targetKind: 'wish', personId: modDev.id, offence: 'spam', outcome: 'no-violation', points: 0, decidedAt: new Date().toISOString(), expiresAt: null, revoked: false });
  ok(!r.ok && r.error === 'invalid', 'a decision about someone who did not write the item → invalid');
  sent.length = 0;
  r = await wishes.write('decision', { targetId: 'w2', targetKind: 'wish', personId: annaDev.id, offence: 'spam', outcome: 'no-violation', points: 0, decidedAt: new Date().toISOString(), expiresAt: null, revoked: false });
  ok(r.ok && sent.some((f) => f.target_user_id === modDev.id) && sent.some((f) => f.target_user_id === annaDev.id),
    'a decision goes to the moderators and the person');
  await frame(founderDev.id, true, msg('add', { record_kind: 'node', record: grantRec(false) }));
  r = await wishes.write('hide', { targetId: 'w2', targetKind: 'wish', hidden: true, reason: 'Spam' });
  ok(!r.ok && r.error === 'not_moderating', 'the founder switched the node off → it writes nothing');
}

console.log('\n── moderation as the app does it (2702y) ──');
{
  // Switch the grant on again and give the node a report on Anna's wish w2.
  await frame(founderDev.id, true, msg('add', { record_kind: 'node', record: { ...grantRec(true), updatedAt: new Date(Date.now() + 1000).toISOString() } }));
  const rep2 = { id: 'r2', spaceId: SPACE, targetId: 'w2', targetKind: 'wish', offence: 'insult', reporterId: modDev.id, createdAt: T, updatedAt: T, writeProof: proofBy(modDev, 'report', 'r2') };
  await frame(modDev.id, false, msg('add', { record_kind: 'report', record: rep2 }));
  const q = wishes.moderation().queue;
  ok(q.find((g) => g.targetId === 'w2')?.offences[0] === 'insult', 'the reports queue lists the reported wish');
  const pv = wishes.preview(annaDev.id, 'insult');
  ok(pv.current === 0 && pv.add === 2 && pv.total === 2 && pv.lockDays === 1 && !!pv.until, 'preview: +2 → 2 points → 1 day (the default ladder)');
  let r = await wishes.decide({ targetId: 'w2', targetKind: 'wish', offence: 'insult', outcome: 'violation', hideReason: 'Beleidigung' });
  const L = wishes.list().records;
  const dec = L.decision.find((d) => d.targetId === 'w2');
  ok(r.ok && dec.outcome === 'violation' && dec.points === 2 && dec.personId === annaDev.id, 'Verstoß: the decision carries the house\'s points for the item\'s author');
  ok(L.hide.find((h) => h.targetId === 'w2')?.hidden === true, '… the item is hidden');
  const lock = L.lock.find((l) => l.personId === annaDev.id);
  ok(!!lock && !lock.lifted && Math.round((Date.parse(lock.until) - Date.parse(lock.setAt)) / 86_400_000) === 1, '… and the ladder\'s 1-day lock is set');
  ok(L.lockNote.find((n) => n.personId === annaDev.id)?.reason === 'Beleidigung', '… with its private reason');
  const people = wishes.moderation().people;
  ok(people[0]?.personId === annaDev.id && people[0].points === 2 && !!people[0].lockedUntil && people[0].lockReason === 'Beleidigung', 'Sperren: Anna with 2 points and the running lock');
  r = await wishes.revokePoints('w2');
  ok(r.ok && wishes.moderation().people[0]?.points === 0, '„Zurücknehmen“: the points no longer count');
  r = await wishes.liftLock(annaDev.id);
  ok(r.ok && wishes.list().records.lock.find((l) => l.personId === annaDev.id).lifted, '„Sperre aufheben“: the lock is lifted');
  ok(wishes.moderation().people.length === 0, '… and nobody stands under Sperren any more');
  r = await wishes.setLock(annaDev.id, 0, 'x');
  ok(!r.ok && r.error === 'invalid', 'a lock of 0 days → invalid');
  const v = await wishes.verdicts([{ itemId: 'w1', itemKind: 'wish' }, { itemId: 'w2', itemKind: 'wish' }], 'angenommen', 'Erst diese zwei.');
  ok(v.results.every((x) => x.ok) && v.audience >= 1, 'one reason for several items, with the number it reaches');
  r = await wishes.decide({ targetId: 'nope', targetKind: 'wish', offence: 'spam', outcome: 'violation', hideReason: 'x' });
  ok(!r.ok, 'a decision on an item the node does not hold → refused');
}

console.log('\n── the socket ──');
{
  const dir = mkdtempSync(join(tmpdir(), 'wishes-sock-'));
  const sock = await startWishesSocket({ dataDir: dir, wishes });
  ok((statSync(sock.path).mode & 0o777) === 0o600, 'the socket is 0600');
  ok((statSync(dir).mode & 0o777) === 0o700, 'its directory is 0700');
  const ask = (lines) => new Promise((res) => {
    const c = createConnection(sock.path);
    let buf = '';
    const out = [];
    c.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) { out.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); }
      if (out.length === lines.length) { c.end(); res(out); }
    });
    c.write(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  });
  const [st, li, wr, un] = await ask([
    { id: 1, op: 'status' }, { id: 2, op: 'list' },
    { id: 3, op: 'write', kind: 'hide', fields: { targetId: 'w2', targetKind: 'wish', hidden: true, reason: 'Spam' } },
    { id: 4, op: 'nope' },
  ]);
  const byId = Object.fromEntries([st, li, wr, un].map((x) => [x.id, x]));
  ok(byId[1].ok && byId[1].result.nodeId === NODE_ID && byId[1].result.moderating === true, 'status answers');
  ok(byId[2].ok && byId[2].result.names[annaDev.id] === 'Anna' && byId[2].result.records.wish.length === 2, 'list gives records and names');
  ok(byId[3].ok && byId[3].result.record.byId === NODE_ID, 'write writes in the node\'s name');
  ok(!byId[4].ok && byId[4].error === 'unknown_op', 'an unknown op → unknown_op');
  const [m, pv, dz] = await ask([
    { id: 5, op: 'moderation' }, { id: 6, op: 'preview', personId: annaDev.id, offence: 'spam' },
    { id: 7, op: 'decide', targetId: 'w2', targetKind: 'wish', offence: 'spam', outcome: 'no-violation', hideReason: '' },
  ]);
  const by2 = Object.fromEntries([m, pv, dz].map((x) => [x.id, x]));
  ok(by2[5].ok && Array.isArray(by2[5].result.queue) && by2[5].result.rules.spamPoints === 1, 'moderation answers rules and queue');
  ok(by2[6].ok && by2[6].result.add === 1, 'preview answers');
  ok(by2[7].ok && by2[7].result.record.outcome === 'no-violation', 'decide answers');
  await sock.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log('\n── 4356: the Olm line of a house node, moderating or not ──');
{
  const db2 = new Database(':memory:');
  const line = [];
  const w2s = createWishes({
    db: db2, nodeId: NODE_ID, spaceId: SPACE, privateKeyJwk: node.privJwk, signKey: node.priv, send: () => true,
    memberLine: { sendTo: async (target, message) => { line.push({ target, message }); return { sent: true }; } },
  });
  ok(w2s.setHouseState({
    founderId: founderDev.id,
    members: [
      { deviceId: founderDev.id, displayName: 'Sandra', roles: ['founder'] },
      { deviceId: annaDev.id, displayName: 'Anna', roles: ['member'], memberDevices: { devices: [{ deviceId: annaPhone.id }] } },
    ],
  }), 'setup: the member list from the house state');
  const olm = (sender, payload) => w2s.handleOlm({ sender, spaceId: SPACE, message: { kind: 'space-wishes', payload } });
  ok(!w2s.status().moderating, 'setup: no grant — the node does not moderate');
  await olm(annaDev.id, msg('add', { record_kind: 'wish', record: wishA }));
  ok(w2s.status().counts.wish === 1, 'Anna\'s own wish over the Olm line → kept, although the node does not moderate');
  const phoneWish = { ...wishA, id: 'p1', writeProof: proofBy(annaPhone, 'wish', 'p1') };
  await olm(annaPhone.id, msg('snapshot', { records: { wish: [phoneWish, { ...wishA, id: 'p2', writeProof: proofBy(annaDev, 'wish', 'p2') }] } }));
  ok(w2s.status().counts.wish === 2, 'Anna\'s phone hands a snapshot → what the phone signed is kept, the rest not');
  const founderWish = { ...wishA, id: 'f1', authorId: founderDev.id, writeProof: proofBy(founderDev, 'wish', 'f1') };
  const othersWish = { ...wishA, id: 'f2', writeProof: proofBy(annaDev, 'wish', 'f2') };
  await olm(founderDev.id, msg('snapshot', { records: { wish: [founderWish, othersWish] } }));
  ok(w2s.status().counts.wish === 4, 'the founder\'s snapshot over the Olm line → all of it kept');
  await olm('AC-STRANGER', msg('add', { record_kind: 'wish', record: { ...wishA, id: 's1', authorId: 'AC-STRANGER', writeProof: proofBy({ id: 'AC-STRANGER' }, 'wish', 's1') } }));
  ok(w2s.status().counts.wish === 4, 'a device not on the house state\'s list → dropped');
  ok(await w2s.handleOlm({ sender: annaDev.id, spaceId: 'space-other', message: { kind: 'space-wishes', payload: msg('add', { record_kind: 'wish', record: wishA }) } }) === false, 'another house → not handled');
  line.length = 0;
  await olm(annaDev.id, msg('request'));
  ok(line.length > 0 && line.every((x) => x.target === annaDev.id && x.message.kind === 'space-wishes' && x.message.payload.op === 'snapshot'), 'a request is answered over the Olm line to the asking device');
  ok((await w2s.write('verdict', { itemId: 'w1', itemKind: 'wish', status: 'geplant', reason: 'x' })).error === 'not_moderating', 'without the grant the node still writes no answer');
}

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
