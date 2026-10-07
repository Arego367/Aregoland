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
  await frame(annaDev.id, false, msg('snapshot', { records: { wish: [wishA] } }));
  ok(wishes.status().counts.wish === 0, 'a snapshot from a non-founder → not taken');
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
  ok(byId[1].ok && byId[1].result.nodeId === NODE_ID && byId[1].result.moderating === false, 'status answers');
  ok(byId[2].ok && byId[2].result.names[annaDev.id] === 'Anna' && byId[2].result.records.wish.length === 2, 'list gives records and names');
  ok(!byId[3].ok && byId[3].error === 'not_moderating', 'write passes the node\'s refusal through');
  ok(!byId[4].ok && byId[4].error === 'unknown_op', 'an unknown op → unknown_op');
  await sock.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
