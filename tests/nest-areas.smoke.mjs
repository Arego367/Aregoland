// Smoke: what the Nest's areas add up to in the app's lists (4238r; card 10
// 10.13, 10.61) — src/app/lib/nest/nest-areas.ts.
//   1. „Dokumente" counts the documents AND the synced folders' files (area
//      `folders`): the Dokumente page shows both (4237g);
//   2. „Dein Konto und … Dateien" counts every file area, the folders included —
//      on the Mac walk of P61 the Nest held a folder and the page said „0 B";
//   3. a Nest without `areas` (before 4225w) or without `folders` counts 0 there.
//
// Run:  npx tsx tests/nest-areas.smoke.mjs
import assert from 'node:assert';

const { documentsWithFolders, nestFileBytes } = await import('../src/app/lib/nest/nest-areas.ts');

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}
const areas = {
  photos: { count: 4, bytes: 4000 }, videos: { count: 1, bytes: 9000 },
  documents: { count: 2, bytes: 300 }, folders: { count: 3, bytes: 20000 },
};

check('1 Dokumente = documents + the synced folders', () => {
  assert.deepStrictEqual(documentsWithFolders({ areas }), { count: 5, bytes: 20300 });
  assert.deepStrictEqual(documentsWithFolders({ areas: { folders: { count: 3, bytes: 20000 } } }), { count: 3, bytes: 20000 });
});

check('2 every file area counts, the folders included', () => {
  assert.strictEqual(nestFileBytes({ areas }), 4000 + 9000 + 300 + 20000);
  assert.strictEqual(nestFileBytes({ areas: { folders: { count: 3, bytes: 20000 } } }), 20000);
});

check('3 no areas, no folders: 0 there', () => {
  assert.deepStrictEqual(documentsWithFolders({}), { count: 0, bytes: 0 });
  assert.strictEqual(nestFileBytes({ areas: { documents: { count: 1, bytes: 7 } } }), 7);
});

console.log(failed ? `nest-areas: ${failed} RED` : 'nest-areas: all green');
process.exit(failed ? 1 : 0);
