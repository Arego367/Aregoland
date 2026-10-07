// Smoke: the Nest's sync store (daemon/nest/sync-store.js) after 2949f.
//
//   1. Pull is paged: a page holds at most `pageMax` changes, says `more`, and
//      its `maxSeq` is the last row's — walking the pages gives every change
//      exactly once, in order, upserts and deletes mixed.
//   2. The store names itself (`storeId`), the name stays across reopening,
//      and a fresh nest.db gets a new one (what the app's markers hang on).
//   3. A delete stamped in the far future is clamped to now: a later edit of
//      the entry still wins.
//   4. An entry stamped more than a day ahead is refused.
//
// Mutant (tests/mutants/tests/nest-sync-store.smoke.mjs.patch): the page cut
// is dropped — one answer carries everything again, 1 goes red.
//
// Runs as:  node tests/nest-sync-store.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNestStore } from '../daemon/nest/account-store.js';
import { openSyncStore } from '../daemon/nest/sync-store.js';

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const dirA = mkdtempSync(join(tmpdir(), 'nest-sync-store-a-'));
const dirB = mkdtempSync(join(tmpdir(), 'nest-sync-store-b-'));
const iso = (ms) => new Date(ms).toISOString();
const now = Date.now();

try {
  let store = openNestStore(dirA);
  let sync = openSyncStore(store.db);

  const changes = [];
  for (let i = 0; i < 25; i++) {
    changes.push({ pot: 'task', id: `t${i}`, op: 'upsert', updatedAt: iso(now - 100_000 + i), item: { n: i } });
  }
  for (let i = 0; i < 5; i++) {
    changes.push({ pot: 'task', id: `gone${i}`, op: 'remove', deletedAt: now - 50_000 + i });
  }
  sync.applyChanges(changes);

  check('1 pull is paged and complete', () => {
    const seen = [];
    let since = 0;
    let pages = 0;
    for (;;) {
      const page = sync.changesSince(since, 7);
      pages++;
      assert.ok(page.changes.length <= 7, `page too big: ${page.changes.length}`);
      seen.push(...page.changes.map((c) => `${c.op}:${c.id}`));
      assert.ok(page.maxSeq > since, 'marker must advance');
      since = page.maxSeq;
      if (!page.more) break;
      assert.ok(pages < 20, 'no end');
    }
    assert.equal(seen.length, 30);
    assert.equal(new Set(seen).size, 30, 'nothing twice');
    assert.ok(pages >= 5, `expected several pages, got ${pages}`);
    assert.equal(sync.changesSince(since, 7).changes.length, 0);
  });

  const firstId = sync.changesSince(0, 1).storeId;
  check('2 the store names itself, stays, a fresh one differs', () => {
    assert.ok(typeof firstId === 'string' && firstId.length >= 16);
    store.close();
    store = openNestStore(dirA);
    sync = openSyncStore(store.db);
    assert.equal(sync.changesSince(0, 1).storeId, firstId);
    const other = openNestStore(dirB);
    try { assert.notEqual(openSyncStore(other.db).changesSince(0, 1).storeId, firstId); }
    finally { other.close(); }
  });

  check('3 a far-future delete is clamped, a later edit wins', () => {
    sync.applyChanges([{ pot: 'task', id: 'x', op: 'upsert', updatedAt: iso(now - 1000), item: { v: 1 } }]);
    sync.applyChanges([{ pot: 'task', id: 'x', op: 'remove', deletedAt: now + 10 * 365 * 86_400_000 }]);
    const later = Date.now() + 5;
    const r = sync.applyChanges([{ pot: 'task', id: 'x', op: 'upsert', updatedAt: iso(later), item: { v: 2 } }]);
    assert.equal(r.applied, 1, 'the later edit was blocked by the future delete');
  });

  check('4 an entry stamped far ahead is refused', () => {
    const r = sync.applyChanges([{ pot: 'task', id: 'y', op: 'upsert', updatedAt: iso(Date.now() + 7 * 86_400_000), item: {} }]);
    assert.equal(r.applied, 0);
  });

  store.close();
} finally {
  rmSync(dirA, { recursive: true, force: true });
  rmSync(dirB, { recursive: true, force: true });
}

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nnest-sync-store: all green');
