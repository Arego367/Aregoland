// 4220cn — the Nest sends for its owner (`daemon/nest/nest-carrier.js`), with
// the REAL sync store and the REAL receipt signatures.
//
// Held here:
//   [core] an order with `carry` goes as `nest_carry` into the target's inbox,
//          carried by the Nest, the owner's device as `from` (never the Nest)
//   [core] with the target's Nest named, the same packet goes as `nest_mail`
//          with `ackTo` = this Nest into that Nest's inbox
//   [core] the try counts in the Nest's own slot of `attemptsBy` (sync store)
//   [core] spacing: no second try before 15 s; the brake: another device's
//          rising counter holds the Nest off 90 s; past its deadline: no try
//   [core] the target's signed receipt removes the order; a receipt signed by
//          another key does not; the target Nest's receipt removes it too
//   [core] an order without `carry` is never touched
//
// Runs as:  node tests/nest-carrier.smoke.mjs   (better-sqlite3 from daemon/)

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createNestCarrier, carryAckSignedData, CARRY_POT } from '../daemon/nest/nest-carrier.js';
import { openSyncStore } from '../daemon/nest/sync-store.js';
import { buildMailAck } from '../daemon/nest/nest-mail.js';
import { loadOrCreateIdentity, importPrivateKey, signWithKey } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk } from '../daemon/nest/account-crypto.js';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const Database = require('better-sqlite3');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = async (tag) => { const identity = await loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `carrier-${tag}-`))); return { identity, id: await deriveDeviceIdFromJwk(identity.publicKeyJwk) }; };

const NEST = 'AC-MYNE-ST00-0000-0000-0001';
const phone = await mk('phone');       // the owner's device that queued it
const target = await mk('target');     // the recipient device
const theirNest = await mk('their');   // the recipient's Nest
const mallory = await mk('mal');

const store = openSyncStore(new Database(':memory:'));
let t = Date.now();
const T0 = t - 600_000; // the orders were queued ten minutes ago
const sent = [];
const line = { isOnline: () => true, send: (f) => { sent.push(f); return true; } };
const carrier = createNestCarrier({ line, nestId: NEST, syncStore: store, now: () => t });
const { kty, crv, x, y } = phone.identity.publicKeyJwk;
const order = (id, carryId, extra = {}) => ({
  id, family: 'text', kind: 'message', target: target.id, receipt: carryId, order: {}, queuedAt: new Date(T0).toISOString(),
  createdBy: phone.id, updatedAt: new Date(T0).toISOString(), attemptsBy: {}, triesUntil: t + 7 * 864e5,
  carry: { v: 1, id: carryId, from: phone.id, jwk: { kty, crv, x, y }, sealed: 'U0VBTEVELUZPUi1UQVJHRVQ=', nest: { id: theirNest.id, sealed: 'U0VBTEVELUZPUi1ORVNU' } },
  ...extra,
});
const put = (o) => store.applyChanges([{ pot: CARRY_POT, id: o.id, op: 'upsert', updatedAt: o.updatedAt, item: o }]);
const row = (id) => store.itemsOfPot(CARRY_POT).find((r) => r.id === id)?.item;

put(order(`${target.id}|carry-0001`, 'carry-0001'));
put({ ...order(`${target.id}|plain-0001`, 'plain-0001'), carry: undefined });
await carrier.tick();
const carryFrame = sent.find((f) => f.type === 'nest_carry');
ok(carryFrame?.room === `inbox:${target.id}` && carryFrame.from === phone.id && carryFrame.carrier === NEST && carryFrame.sealed === 'U0VBTEVELUZPUi1UQVJHRVQ=', '[core] the packet goes into the target\'s inbox, from the owner\'s device, carried by the Nest');
const mailFrame = sent.find((f) => f.type === 'nest_mail');
ok(mailFrame?.room === `inbox:${theirNest.id}` && mailFrame.ackTo === NEST && mailFrame.from === phone.id, '[core] …and to the target\'s Nest with ackTo = this Nest');
ok(row(`${target.id}|carry-0001`)?.attemptsBy?.[NEST] === 1, '[core] the try counts in the Nest\'s own slot');
ok(sent.filter((f) => f.type === 'nest_carry').length === 1, '[core] an order without carry is not touched');

sent.length = 0; t += 5_000; await carrier.tick();
ok(sent.length === 0, '[core] no second try within the spacing');
t += 20_000;
put({ ...row(`${target.id}|carry-0001`), attemptsBy: { [NEST]: 1, [phone.id]: 1 }, updatedAt: new Date(Date.now() + 1000).toISOString() });
await carrier.tick();
ok(sent.length === 0, '[core] another device\'s rising counter holds the Nest off (the brake)');
t += 91_000; await carrier.tick();
ok(sent.some((f) => f.type === 'nest_carry'), '[core] …and after the brake it tries again');

// Receipts.
const ackFrom = async (who, id, from, to, at = new Date(t).toISOString()) => {
  const sig = await signWithKey(await importPrivateKey(who.identity.privateKeyJwk), carryAckSignedData(id, from, to, at));
  const p = who.identity.publicKeyJwk;
  return { type: 'nest_carry_ack', v: 1, id, from: to, to: from, at, jwk: { kty: p.kty, crv: p.crv, x: p.x, y: p.y }, sig };
};
ok(carrier.handle(await ackFrom(mallory, 'carry-0001', phone.id, target.id)) === true, '[core] a receipt frame is the carrier\'s');
await wait(100);
ok(!!row(`${target.id}|carry-0001`), '[core] a receipt signed by another key does not remove the order');
carrier.handle(await ackFrom(target, 'carry-0001', phone.id, target.id));
await wait(100);
ok(!!row(`${target.id}|carry-0001`), 'setup: the order was stamped a second ahead (a fast own clock), so the delete waits');
sent.length = 0; t += 600_000; await carrier.tick();
ok(!sent.some((f) => f.id === 'carry-0001'), '[core] a delivered order is not sent again while its removal waits');
await wait(1600); await carrier.tick();
ok(!row(`${target.id}|carry-0001`), '[core] the target\'s signed receipt removes the order (delivered on every own device)');

put(order(`${target.id}|carry-0004`, 'carry-0004'));
{
  // The target's key on the frame, but Mallory's signature.
  const forged = await ackFrom(mallory, 'carry-0004', phone.id, target.id);
  const p = target.identity.publicKeyJwk;
  carrier.handle({ ...forged, jwk: { kty: p.kty, crv: p.crv, x: p.x, y: p.y } });
  await wait(100);
  ok(!!row(`${target.id}|carry-0004`), '[core] a receipt with the target\'s key but another\'s signature does not remove it');
  carrier.handle(await ackFrom(target, 'carry-0004', phone.id, target.id));
  await wait(100);
  ok(!row(`${target.id}|carry-0004`), '[core] …the target\'s own receipt does');
}
put(order(`${target.id}|carry-0002`, 'carry-0002'));
carrier.handle(await buildMailAck({ id: 'carry-0002', from: phone.id, nestId: theirNest.id, identity: theirNest.identity }));
await wait(100);
ok(!row(`${target.id}|carry-0002`), '[core] the target Nest\'s receipt removes it too');

sent.length = 0;
put(order(`${target.id}|carry-0003`, 'carry-0003', { triesUntil: t - 1 }));
await carrier.tick();
ok(!sent.some((f) => f.id === 'carry-0003'), '[core] past its deadline nothing is tried');
ok(carrier.handle({ type: 'nest_mail' }) === false, '[core] other frames are not the carrier\'s');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
