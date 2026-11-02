// Smoke: a synced folder's Nest list as folders and files (4237g; card 10 10.61)
// — what the Nest's Dokumente page shows on one level (src/app/lib/nest/folder-tree.ts).
//   1. the top level: the files lying directly in the folder, and each subfolder
//      once with the number of files anywhere below it;
//   2. one level down: only what lies there, nothing of a sibling whose name
//      starts the same („Schule" must not take „Schule Emma"'s files);
//   3. an empty list and an unknown subfolder show nothing.
//
// Run:  npx tsx tests/nest-folder-tree.smoke.mjs
import assert from 'node:assert';

const { folderLevel } = await import('../src/app/lib/nest/folder-tree.ts');

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}
const e = (path) => ({ path, hash: 'a'.repeat(64), size: 1, mtime: 1 });
const list = [
  e('Mietvertrag.pdf'), e('Schule/Zeugnis.pdf'), e('Schule Emma/a.pdf'), e('Schule Emma/2026/b.pdf'),
  e('Schule Emma/2026/c.pdf'), e('Abrechnung.pdf'),
];

check('1 top level: files there, each subfolder once with every file below it', () => {
  const l = folderLevel(list, []);
  assert.deepStrictEqual(l.files.map((f) => f.path), ['Abrechnung.pdf', 'Mietvertrag.pdf']);
  assert.deepStrictEqual(l.dirs, [{ name: 'Schule', count: 1 }, { name: 'Schule Emma', count: 3 }]);
});

check('2 one level down: only what lies there, no sibling with the same start', () => {
  const s = folderLevel(list, ['Schule']);
  assert.deepStrictEqual(s.files.map((f) => f.path), ['Schule/Zeugnis.pdf']);
  assert.deepStrictEqual(s.dirs, []);
  const em = folderLevel(list, ['Schule Emma']);
  assert.deepStrictEqual(em.files.map((f) => f.path), ['Schule Emma/a.pdf']);
  assert.deepStrictEqual(em.dirs, [{ name: '2026', count: 2 }]);
  assert.deepStrictEqual(folderLevel(list, ['Schule Emma', '2026']).files.length, 2);
});

check('3 empty list and unknown subfolder show nothing', () => {
  assert.deepStrictEqual(folderLevel([], []), { dirs: [], files: [] });
  assert.deepStrictEqual(folderLevel(list, ['Gibt es nicht']), { dirs: [], files: [] });
});

console.log(failed ? `\nnest-folder-tree.smoke: ${failed} RED` : '\nnest-folder-tree.smoke: all green');
process.exit(failed ? 1 : 0);
