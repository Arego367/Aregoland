// Smoke: the Nest's found items — „Fundsachen" quarantine (5815, research
// 5148p §E; card 10 10.64 „The mail" and 10.85 „Diagnose").
//
// Driven: the REAL mail store (`openMailStore`, daemon/nest/nest-mail.js) in a
// real nest.db with its bodies on disk, the REAL seal (`sealRow`), and the
// REAL door view (`diagView`, daemon/nest/nest-diag.js). Held here:
//
//   1. a row none of my devices took within 60 days is NOT deleted: it stays
//      as it lies (row text and body file byte-equal), becomes a found item
//      `unassigned`, is still listed for my devices, and leaves the waiting
//      count („Im Postfach")
//   2. the found cap: while it is full the old row simply stays waiting —
//      neither deleted nor found; with room it becomes found
//   3. a sealed row stays sealed as it lies; my device that files it takes it
//      off like any row
//   4. found items are out of the mailbox's item cap (waitingCount)
//   5. the cap: 5 % of the limit, at most 1 GiB (none known = 1 GiB)
//   6. the door view hands `why` from its list only (an unknown word →
//      `unreadable`), never an id
//   7. a child's place marks the found time to the day only
//
// Mutant (tests/mutants/tests/nest-mail-found.smoke.mjs.patch): the old
// expiry (rows past 60 days deleted) comes back — 1 goes red.
//
// Runs as:  node tests/nest-mail-found.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNestStore } from '../daemon/nest/account-store.js';
import { openMailStore, foundCapOf, MAIL_KEEP_MS, FOUND_MAX_BYTES, KEPT_DAY_MS } from '../daemon/nest/nest-mail.js';
import { openNestDiag, diagView } from '../daemon/nest/nest-diag.js';

const root = mkdtempSync(join(tmpdir(), 'nest-found-'));
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const DAY = 24 * 3600_000;
let t = Date.parse('2026-12-05T12:00:00Z');
const now = () => t;
const opened = [];
const FROM = 'AC-1111-2222-3333-4444';
const item = (id) => ({ id, from: FROM, jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, inner: `{"tag":"chat","payload":"${id}"}`, sig: 's', to: '', kind: 'chat', at: '' });

try {
  const dir = join(root, 'owner');
  const store = openNestStore(dir);
  opened.push(store);
  const bodiesDir = join(dir, 'mail-bodies');
  let cap = FOUND_MAX_BYTES;
  const mail = openMailStore(store.db, { now, bodiesDir, foundMax: () => cap });
  const rowOf = (id) => store.db.prepare('SELECT body, found_at, body_size FROM nest_mail WHERE id = ?').get(id);

  await check('1. a row nobody took in 60 days stays, as a found item', async () => {
    assert.strictEqual(await mail.put(item('mail-old-1')), true);
    // a plain body file beside it, as the line lays one
    const bodyPath = join(root, 'body-in');
    writeFileSync(bodyPath, 'B'.repeat(300));
    assert.strictEqual(await mail.put(item('mail-old-2'), { path: bodyPath, size: 300, sha: 'a'.repeat(64) }), true);
    const before = rowOf('mail-old-1').body;
    t += MAIL_KEEP_MS + DAY;
    assert.strictEqual(await mail.put(item('mail-new-1')), true, 'a new mail is taken (the sweep runs at put)');
    assert.strictEqual(mail.count(), 3, 'nothing deleted');
    assert.strictEqual(rowOf('mail-old-1').body, before, 'the row lies as it was');
    assert.ok(rowOf('mail-old-1').found_at === t && rowOf('mail-old-2').found_at === t, 'both marked found');
    assert.strictEqual(rowOf('mail-new-1').found_at, null, 'the new one waits');
    assert.strictEqual(readFileSync(join(bodiesDir, 'mail-old-2'), 'utf8'), 'B'.repeat(300), 'the body file stays');
    assert.strictEqual(mail.waitingCount(), 1, '„Im Postfach" counts the waiting row only');
    assert.deepStrictEqual(mail.list(0).map((r) => r.id), ['mail-old-1', 'mail-old-2', 'mail-new-1'], 'my devices still get every row to try');
    const found = mail.foundRows();
    assert.strictEqual(found.length, 2);
    assert.ok(found.every((f) => f.why === 'unassigned' && f.at === t - MAIL_KEEP_MS - DAY && f.size > 0), JSON.stringify(found));
    assert.ok(found.every((f) => Object.keys(f).sort().join() === 'at,size,why'), 'size, day and why only');
    assert.strictEqual(mail.sweepFound(), 0, 'once found, not again');
  });

  await check('2. a full found cap leaves the old row waiting, never deleted', async () => {
    assert.strictEqual(await mail.put(item('mail-capped')), true);
    cap = mail.foundState().bytes; // no room left
    t += MAIL_KEEP_MS + DAY;
    const n = mail.count();
    assert.strictEqual(mail.sweepFound(), 0, 'no room: nothing moves');
    assert.strictEqual(mail.count(), n, 'nothing deleted');
    assert.strictEqual(rowOf('mail-capped').found_at, null, 'stays waiting');
    cap = FOUND_MAX_BYTES;
    assert.ok(mail.sweepFound() >= 1, 'room again: it becomes found');
    assert.ok(rowOf('mail-capped').found_at != null);
    assert.strictEqual(mail.count(), n, 'still nothing deleted');
  });

  await check('3. a sealed row stays sealed; filed and taken it goes', async () => {
    const { subtle } = globalThis.crypto;
    const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pub = await subtle.exportKey('jwk', pair.publicKey);
    assert.strictEqual(mail.setMailKey({ jwk: pub, wrapped: 'w' }), 'set');
    await mail.resealPlain();
    assert.strictEqual(await mail.put(item('mail-sealed')), true);
    const sealed = rowOf('mail-sealed').body;
    assert.ok(!sealed.includes('mail-sealed') && !sealed.includes(FROM), 'kept sealed');
    t += MAIL_KEEP_MS + DAY;
    mail.sweepFound();
    assert.strictEqual(rowOf('mail-sealed').body, sealed, 'sealed as it lay');
    assert.ok(rowOf('mail-sealed').found_at != null);
    assert.ok(mail.list(0, 200, { sealed: true }).some((r) => r.id === 'mail-sealed'), 'still listed sealed for my devices');
    assert.strictEqual(mail.take(['mail-sealed', 'mail-old-2']), 2, 'filed → taken off');
    assert.ok(!existsSync(join(bodiesDir, 'mail-old-2')), 'its body goes with it');
    assert.ok(!mail.foundRows().some((f) => f.size === 0));
  });

  await check('4. found items are out of the waiting count', async () => {
    const all = mail.count();
    const found = mail.foundState().count;
    assert.ok(found > 0);
    assert.strictEqual(mail.waitingCount(), all - found);
  });

  await check('5. the cap: 5 % of the limit, at most 1 GiB', async () => {
    assert.strictEqual(foundCapOf(null), FOUND_MAX_BYTES);
    assert.strictEqual(foundCapOf(10 * 1024 ** 3), Math.floor(10 * 1024 ** 3 * 0.05));
    assert.strictEqual(foundCapOf(100 * 1024 ** 4), FOUND_MAX_BYTES);
    assert.strictEqual(foundCapOf(0), 0, 'a place with no share keeps none');
  });

  await check('6. the door view: `why` from the list only, no id', async () => {
    const diag = openNestDiag(store.db, { store, now });
    const v = diagView({ diag, found: [{ size: 5, at: 1, why: 'unassigned' }, { size: 6, at: 2, why: 'AC-1234' }, ...mail.foundRows()] });
    assert.deepStrictEqual(v.found.slice(0, 2), [{ kind: 'mail', size: 5, at: 1, why: 'unassigned' }, { kind: 'mail', size: 6, at: 2, why: 'unreadable' }]);
    assert.ok(!JSON.stringify(v.found).includes('mail-') && !JSON.stringify(v.found).includes('AC-1111'), 'no id, no sender');
  });

  await check('7. a child\'s place marks the found time to the day only', async () => {
    const cs = openNestStore(join(root, 'child'));
    opened.push(cs);
    const child = openMailStore(cs.db, { now, child: true, foundMax: () => FOUND_MAX_BYTES });
    assert.strictEqual(await child.put(item('mail-child-1')), true);
    t += MAIL_KEEP_MS + DAY + 3 * 3600_000;
    assert.strictEqual(child.sweepFound(), 1);
    const r = cs.db.prepare('SELECT found_at FROM nest_mail WHERE id = ?').get('mail-child-1');
    assert.strictEqual(r.found_at % KEPT_DAY_MS, 0, 'day grain');
    assert.strictEqual(child.count(), 1);
  });
} finally {
  for (const s of opened) { try { s.close(); } catch { /* closed */ } }
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log('\nall green');
