// Smoke: the sync store at a child's place on a guardian's Nest (5706;
// daemon/nest/sync-store.js `child`, card 10 10.80). The guardian is root on
// the host and reads nest.db: the rows must not group by pot (no count of the
// child's contacts) and no row may name its moment beyond the hour.
//
//   1. A push in the owner's form (a pot tag) is refused (`wrongForm`); the
//      child's form `child` and the carrier's pot are taken.
//   2. On disk: one pot field for every row but the carrier's, stamps and
//      deletion times on the hour, the sequence a counter (no clock).
//   3. Within one hour the later arrival wins (upsert over upsert, removal
//      over upsert, upsert over removal); an older hour still loses.
//   4. The pull says `child: true`.
//   5. Rows of the owner's form found at opening go once, with a new store
//      id (the devices push their whole stand again); a second opening keeps all.
//   6. An owner's place is unchanged: exact stamps, a tie keeps the first.
//
// Mutant (tests/mutants/tests/nest-sync-child.smoke.mjs.patch): the hour floor
// on a stored stamp is dropped — 2 and 3 go red.
//
// Runs as:  node tests/nest-sync-child.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNestStore } from '../daemon/nest/account-store.js';
import { openSyncStore, CHILD_POT, CHILD_STAMP_MS } from '../daemon/nest/sync-store.js';

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const S = 'A'.repeat(60);
const sealed = (n = 0) => ({ v: 2, s: S.slice(0, 59) + String.fromCharCode(65 + n) });
const iso = (ms) => new Date(ms).toISOString();
const hour = Math.floor((Date.now() - 3 * CHILD_STAMP_MS) / CHILD_STAMP_MS) * CHILD_STAMP_MS;
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'nest-sync-child-')); dirs.push(d); return d; };

try {
  const dir = fresh();
  let store = openNestStore(dir);
  let sync = openSyncStore(store.db, { child: true });

  check('1 the owner\'s form is refused, the child\'s and the carrier\'s taken', () => {
    const r = sync.applyChanges([
      { pot: 'a'.repeat(64), id: 'x1', op: 'upsert', updatedAt: iso(hour + 5), item: sealed() },
      { pot: CHILD_POT, id: 'c1', op: 'upsert', updatedAt: iso(hour + 1234), item: sealed(1) },
      { pot: CHILD_POT, id: 'c2', op: 'upsert', updatedAt: iso(hour + 2345), item: sealed(2) },
      { pot: 'delivery_order', id: 'd1', op: 'upsert', updatedAt: iso(hour + 3456), item: { ...sealed(3), carrier: { target: 't' } } },
      { pot: CHILD_POT, id: 'c3', op: 'remove', deletedAt: hour + 4567, item: sealed(4) },
    ], { sealedOnly: true });
    assert.strictEqual(r.wrongForm, 1);
    assert.strictEqual(r.applied, 4);
  });

  check('2 on disk: one pot field, the hour only, a counting sequence', () => {
    const items = store.db.prepare('SELECT pot, updated_at, seq FROM sync_items ORDER BY seq').all();
    const tombs = store.db.prepare('SELECT pot, deleted_at, seq FROM sync_tombstones').all();
    assert.deepStrictEqual([...new Set(items.map((r) => r.pot))].sort(), [CHILD_POT, 'delivery_order']);
    for (const r of items) assert.strictEqual(Date.parse(r.updated_at) % CHILD_STAMP_MS, 0, r.updated_at);
    for (const r of tombs) assert.strictEqual(r.deleted_at % CHILD_STAMP_MS, 0);
    const seqs = [...items, ...tombs].map((r) => r.seq);
    assert.ok(Math.max(...seqs) < 1000, `seq ${Math.max(...seqs)} looks like a clock`);
  });

  check('3 within one hour the later arrival wins; an older hour loses', () => {
    // c1 was written at +1234; an "older" write of the same hour arrives later: taken.
    sync.applyChanges([{ pot: CHILD_POT, id: 'c1', op: 'upsert', updatedAt: iso(hour + 10), item: sealed(5) }]);
    const row = () => store.db.prepare('SELECT payload FROM sync_items WHERE pot = ? AND id = ?').get(CHILD_POT, 'c1');
    assert.strictEqual(JSON.parse(row().payload).s, sealed(5).s);
    // a removal of the same hour arriving later removes it
    sync.applyChanges([{ pot: CHILD_POT, id: 'c1', op: 'remove', deletedAt: hour + 20, item: sealed(6) }]);
    assert.strictEqual(row(), undefined);
    // an upsert of the same hour after the removal comes back
    sync.applyChanges([{ pot: CHILD_POT, id: 'c1', op: 'upsert', updatedAt: iso(hour + 30), item: sealed(7) }]);
    assert.strictEqual(JSON.parse(row().payload).s, sealed(7).s);
    // an hour before loses
    sync.applyChanges([{ pot: CHILD_POT, id: 'c1', op: 'upsert', updatedAt: iso(hour - 10), item: sealed(8) }]);
    assert.strictEqual(JSON.parse(row().payload).s, sealed(7).s);
  });

  check('4 the pull says child', () => {
    const p = sync.changesSince(0, undefined, { sealed: true });
    assert.strictEqual(p.child, true);
    assert.ok(p.changes.every((c) => c.pot === CHILD_POT || c.pot === 'delivery_order'));
  });

  check('5 rows of the owner\'s form go once at opening, with a new store id', () => {
    const d = fresh();
    let st = openNestStore(d);
    let s = openSyncStore(st.db);
    s.applyChanges([
      { pot: 'b'.repeat(64), id: 'o1', op: 'upsert', updatedAt: iso(hour + 77), item: sealed(1) },
      { pot: 'delivery_order', id: 'd1', op: 'upsert', updatedAt: iso(hour + 99), item: sealed(2) },
      { pot: 'b'.repeat(64), id: 'o2', op: 'remove', deletedAt: hour + 55, item: sealed(3) },
    ]);
    const before = s.changesSince(0, undefined, { sealed: true }).storeId;
    st.db.close();
    st = openNestStore(d);
    s = openSyncStore(st.db, { child: true });
    const after = s.changesSince(0, undefined, { sealed: true });
    assert.notStrictEqual(after.storeId, before);
    assert.deepStrictEqual(after.changes.map((c) => c.pot), ['delivery_order']);
    assert.strictEqual(Date.parse(after.changes[0].updatedAt) % CHILD_STAMP_MS, 0);
    assert.strictEqual(after.maxSeq, 1);
    s.applyChanges([{ pot: CHILD_POT, id: 'k', op: 'upsert', updatedAt: iso(hour + 1), item: sealed(4) }]);
    st.db.close();
    st = openNestStore(d);
    s = openSyncStore(st.db, { child: true });
    const again = s.changesSince(0, undefined, { sealed: true });
    assert.strictEqual(again.storeId, after.storeId);
    assert.strictEqual(again.changes.length, 2);
    st.db.close();
  });

  check('6 an owner\'s place keeps exact stamps and the first of a tie', () => {
    const d = fresh();
    const st = openNestStore(d);
    const s = openSyncStore(st.db);
    s.applyChanges([{ pot: 'c'.repeat(64), id: 'z', op: 'upsert', updatedAt: iso(hour + 1234), item: sealed(1) }]);
    s.applyChanges([{ pot: 'c'.repeat(64), id: 'z', op: 'upsert', updatedAt: iso(hour + 1234), item: sealed(2) }]);
    const p = s.changesSince(0, undefined, { sealed: true });
    assert.strictEqual(p.changes[0].updatedAt, iso(hour + 1234));
    assert.strictEqual(p.changes[0].item.s, sealed(1).s);
    assert.strictEqual(p.child, undefined);
    st.db.close();
  });
  store.db.close();
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
