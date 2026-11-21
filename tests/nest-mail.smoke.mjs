// 4220 Stage 1 part 3 — the Nest's mailbox (`daemon/nest/nest-mail.js`).
//
// Held here:
//   [core] a contact's packet, sealed to the Nest (PWv1) and signed by the
//          contact, is opened and taken; what is kept is the packet as sent
//   [core] refused: a signature over another packet, another Nest or another
//          id; a `from` that is not the key's fingerprint; a seal for another
//          device; an oversized seal; a bad id
//   [core] the store keeps an item once (the same id again is no second item),
//          lists them oldest first after a seq, and lets my devices take them
//   [core] 5125: an id already kept for ANOTHER sender is refused ('taken') —
//          the first frame with a read id does not swallow the real mail, and
//          it gets no receipt (the real sender keeps it and sends again)
//   [core] 5126: one sender keeps at most MAIL_SENDER_MAX_ITEMS; another
//          sender still gets in; taking frees the share; plain rows count after a restart
//   [core] 5148q: a plain row that does not read is skipped by the list, kept,
//          and counted as unreadable — the box still answers
//   [core] the mailbox joins `inbox:<Nest>` with the line proof on login, and
//          answers a kept item with a receipt in the SENDER's inbox, signed by
//          the Nest — also for the same id again (the sender may have missed it);
//          a refused packet gets no receipt; a mail naming `ackTo` (the
//          sender's Nest carried it, 4220cl) gets its receipt there as well
//
// Runs as:  node tests/nest-mail.smoke.mjs   (better-sqlite3 from daemon/)

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { checkMail, mailSignedData, mailAckSignedData, openMailStore, createNestMailbox, MAIL_MAX_SEALED_CHARS, MAIL_SENDER_MAX_ITEMS } from '../daemon/nest/nest-mail.js';
import { sealFor } from '../daemon/wishes-crypto.js';
import { loadOrCreateIdentity, importPrivateKey, signWithKey } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk } from '../daemon/nest/account-crypto.js';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const Database = require('better-sqlite3');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { subtle } = globalThis.crypto;

const mk = async (tag) => {
  const identity = await loadOrCreateIdentity(mkdtempSync(join(tmpdir(), `nest-mail-${tag}-`)));
  return { identity, id: await deriveDeviceIdFromJwk(identity.publicKeyJwk) };
};
const nest = await mk('nest');
const contact = await mk('contact');
const other = await mk('other');

/** What a contact's outbox sends (4220az builds this in the app). */
async function mailFrom(sender, toNest, { id = 'mail-0001-abcdef', inner = '{"t":"chat","text":"Hallo Aras"}', signInner = inner, signNest = toNest.id, signId = id, from = sender.id, jwk = sender.identity.publicKeyJwk, sealTo = toNest } = {}) {
  const key = await importPrivateKey(sender.identity.privateKeyJwk);
  const sig = await signWithKey(key, mailSignedData(signNest, from, signId, signInner));
  const sealed = await sealFor(sealTo.id, sealTo.identity.publicKeyJwk, { inner, sig, to: 'AC-ARAS-PHONE', kind: 'chat', at: '2026-11-03T12:00:00.000Z' });
  return { type: 'nest_mail', v: 1, id, from, jwk, sealed };
}
const check = (msg) => checkMail(msg, { nestId: nest.id, nestPrivateJwk: nest.identity.privateKeyJwk });

// ── the check ───────────────────────────────────────────────────────────────
{
  const r = await check(await mailFrom(contact, nest));
  ok(r.ok && r.item.inner === '{"t":"chat","text":"Hallo Aras"}' && r.item.from === contact.id, '[core] a sealed, signed packet is taken as sent');
  ok(r.item.kind === 'chat' && r.item.to === 'AC-ARAS-PHONE', '[core] …with its kind and the device it was meant for');
}
ok((await check(await mailFrom(contact, nest, { signInner: '{"t":"chat","text":"anders"}' }))).why === 'signature', '[core] a signature over another packet is refused');
ok((await check(await mailFrom(contact, nest, { signNest: 'AC-SOME-OTHER-NEST' }))).why === 'signature', '[core] a signature for another Nest is refused');
ok((await check(await mailFrom(contact, nest, { signId: 'mail-9999-zzzzzz' }))).why === 'signature', '[core] a signature for another id is refused');
ok((await check(await mailFrom(contact, nest, { from: other.id }))).why === 'not-self-certified', '[core] a `from` that is not the key\'s fingerprint is refused');
ok((await check(await mailFrom(contact, nest, { sealTo: other }))).why === 'sealed', '[core] a seal for another device does not open');
ok((await check({ ...(await mailFrom(contact, nest)), sealed: 'x'.repeat(MAIL_MAX_SEALED_CHARS + 1) })).why === 'size', '[core] an oversized seal is refused');
ok((await check(await mailFrom(contact, nest, { id: 'a b' }))).why === 'id', '[core] a bad id is refused');

// ── the store ───────────────────────────────────────────────────────────────
const db = new Database(':memory:');
const mail = openMailStore(db);
{
  const a = (await check(await mailFrom(contact, nest, { id: 'mail-aaaa-000001' }))).item;
  const b = (await check(await mailFrom(contact, nest, { id: 'mail-bbbb-000002' }))).item;
  ok((await mail.put(a)) === true && (await mail.put(a)) === false && (await mail.put(b)) === true, '[core] an item is kept once; the same id again is no second item');
  const all = mail.list(0);
  ok(all.length === 2 && all[0].id === 'mail-aaaa-000001' && all[1].seq > all[0].seq, '[core] listed oldest first with a growing seq');
  ok(mail.list(all[0].seq).length === 1, '[core] …and after a seq only the newer ones');
  ok(mail.take(['mail-aaaa-000001']) === 1 && mail.count() === 1, '[core] my devices take an item: it goes');
  const squat = (await check(await mailFrom(other, nest, { id: 'mail-bbbb-000002', inner: '{"t":"chat","text":"fake"}' }))).item;
  ok((await mail.put(squat)) === 'taken' && mail.count() === 1 && mail.list(0)[0].from === contact.id, '[core] 5125: the same id from another sender is refused; the kept mail stays');
}
{
  // 5126: one sender fills only its share; a contact still gets in.
  const db2 = new Database(':memory:');
  const box2 = openMailStore(db2);
  const base = (await check(await mailFrom(other, nest, { id: 'fill-0000000000' }))).item;
  let kept = 0;
  for (let k = 0; k < MAIL_SENDER_MAX_ITEMS; k++) if ((await box2.put({ ...base, id: `fill-${String(k).padStart(10, '0')}` })) === true) kept++;
  const over = await box2.put({ ...base, id: 'fill-over-000001' });
  const real = (await check(await mailFrom(contact, nest, { id: 'mail-real-000001' }))).item;
  ok(kept === MAIL_SENDER_MAX_ITEMS && over === null, '[core] 5126: one sender keeps at most MAIL_SENDER_MAX_ITEMS — the next is full (no receipt)');
  ok((await box2.put(real)) === true, '[core] 5126: …while another sender still gets in');
  box2.take(['fill-0000000000']);
  ok((await box2.put({ ...base, id: 'fill-over-000001' })) === true, '[core] 5126: what my devices took frees the share again');
  // Plain rows from before a restart count again.
  ok((await openMailStore(db2).put({ ...base, id: 'fill-over-000002' })) === null, '[core] 5126: after a restart the plain rows count for the share');
}

{
  // 5148q: one plain row that no longer reads does not break the list.
  const db3 = new Database(':memory:');
  const box3 = openMailStore(db3);
  const a = (await check(await mailFrom(contact, nest, { id: 'mail-good-000001' }))).item;
  const b = (await check(await mailFrom(contact, nest, { id: 'mail-good-000002' }))).item;
  await box3.put(a);
  await box3.put({ ...a, id: 'mail-bad0-000001' });
  await box3.put(b);
  db3.prepare("UPDATE nest_mail SET body = '{broken' WHERE id = 'mail-bad0-000001'").run();
  let listed = null;
  try { listed = box3.list(0); } catch { listed = null; }
  ok(listed?.length === 2 && listed[0].id === 'mail-good-000001' && listed[1].id === 'mail-good-000002', '[core] 5148q: a broken plain row is skipped, the rest of the box still lists');
  ok(box3.count() === 3 && box3.unreadableCount() === 1, '[core] 5148q: …the broken row stays kept (nothing thrown away) and is counted as unreadable');
}

// ── the mailbox on the line ─────────────────────────────────────────────────
const sent = [];
const line = { nonce: () => 'nonce-1', send: (f) => { sent.push(f); return true; } };
const box = createNestMailbox({ line, nestId: nest.id, identity: nest.identity, mailStore: openMailStore(new Database(':memory:')) });
await box.lineUp();
ok(sent[0]?.type === 'join' && sent[0].roomId === `inbox:${nest.id}` && sent[0].auth_v === 3, '[core] on login it joins its own inbox with the line proof');
sent.length = 0;
ok(box.handle(await mailFrom(contact, nest, { id: 'mail-cccc-000003' })) === true, '[core] a nest_mail frame is the mailbox\'s');
for (let i = 0; i < 30 && sent.length < 3; i++) await wait(20);
const ack = sent.find((f) => f.type === 'nest_mail_ack');
ok(sent[0]?.type === 'join' && sent[0].roomId === `inbox:${contact.id}` && ack?.room === `inbox:${contact.id}`, '[core] the receipt goes into the SENDER\'s inbox');
{
  const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: ack.jwk.x, y: ack.jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const good = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(ack.sig, 'base64'), new TextEncoder().encode(mailAckSignedData('mail-cccc-000003', contact.id, nest.id, ack.at)));
  ok(good && ack.nest === nest.id && (await deriveDeviceIdFromJwk(ack.jwk)) === nest.id, '[core] …signed by the Nest, its key its own fingerprint');
}
sent.length = 0;
box.handle(await mailFrom(contact, nest, { id: 'mail-cccc-000003' }));
for (let i = 0; i < 30 && sent.length < 3; i++) await wait(20);
ok(sent.some((f) => f.type === 'nest_mail_ack' && f.id === 'mail-cccc-000003'), '[core] the same id again gets its receipt again');
sent.length = 0;
box.handle(await mailFrom(contact, nest, { id: 'mail-dddd-000004', signInner: 'forged' }));
await wait(200);
ok(sent.length === 0, '[core] a refused packet gets no receipt');
sent.length = 0;
box.handle(await mailFrom(other, nest, { id: 'mail-cccc-000003' }));
await wait(200);
ok(sent.length === 0, '[core] 5125: the same id from another sender gets no receipt (neither for it nor for the first sender)');
ok(box.handle({ type: 'something_else' }) === false, '[core] other frames are not the mailbox\'s');
sent.length = 0;
box.handle({ ...(await mailFrom(contact, nest, { id: 'mail-eeee-000005' })), ackTo: other.id });
for (let i = 0; i < 30 && sent.filter((f) => f.type === 'nest_mail_ack').length < 2; i++) await wait(20);
ok(sent.some((f) => f.type === 'nest_mail_ack' && f.room === `inbox:${contact.id}`) && sent.some((f) => f.type === 'nest_mail_ack' && f.room === `inbox:${other.id}`), '[core] a mail carried by the sender\'s Nest (`ackTo`) gets its receipt there as well');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
