// Smoke: where a synced folder lies, and when two folders nest (4239; card 10
// 10.61) — src/app/lib/nest/folder-place.ts. On Android a root is a tree URI
// of the system's folder picker, not a path:
//   1. the card shows the place inside the storage, not the URI
//      (`…/tree/primary%3ADCIM%2FCamera` → `DCIM/Camera`); a memory card keeps
//      its volume; a PC path stays as it is;
//   2. two trees nest by their document ids — `DCIM` holds `DCIM/Camera`, the
//      whole storage holds everything on it — but `DCIM` does not hold
//      `DCIM2`, a card's tree never nests in the phone's, and the same tree is
//      not „inside" itself (that is „already");
//   3. PC paths nest as before (`/home/a/Bilder` holds `/home/a/Bilder/2026`,
//      not `/home/a/Bilder2`), Windows paths too.
//
// Run:  npx tsx tests/folder-place.smoke.mjs
import assert from 'node:assert';

const { folderPlace, folderInside } = await import('../src/app/lib/nest/folder-place.ts');

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}
const ext = 'content://com.android.externalstorage.documents/tree/';
const tree = (id) => ext + encodeURIComponent(id);

check('1. the card shows the place, not the URI', () => {
  assert.strictEqual(folderPlace(tree('primary:DCIM/Camera')), 'DCIM/Camera');
  assert.strictEqual(folderPlace(tree('primary:Documents')), 'Documents');
  assert.strictEqual(folderPlace(tree('primary:')), '/');
  assert.strictEqual(folderPlace(tree('1A2B-3C4D:Music')), '1A2B-3C4D:Music');
  assert.strictEqual(folderPlace('/home/a/Bilder'), '/home/a/Bilder');
  assert.strictEqual(folderPlace('C:\\Users\\a\\Bilder'), 'C:\\Users\\a\\Bilder');
});

check('2. Android trees nest by their document ids', () => {
  assert.ok(folderInside(tree('primary:DCIM/Camera'), tree('primary:DCIM')));
  assert.ok(!folderInside(tree('primary:DCIM'), tree('primary:DCIM/Camera')));
  assert.ok(folderInside(tree('primary:DCIM'), tree('primary:')));
  assert.ok(!folderInside(tree('primary:DCIM2'), tree('primary:DCIM')));
  assert.ok(!folderInside(tree('primary:DCIM'), tree('primary:DCIM')));
  assert.ok(!folderInside(tree('1A2B-3C4D:DCIM/Camera'), tree('primary:DCIM')));
  assert.ok(!folderInside(tree('1A2B-3C4D:DCIM'), tree('primary:')));
  assert.ok(!folderInside(tree('primary:DCIM'), '/home/a'));
});

check('3. PC paths nest as before', () => {
  assert.ok(folderInside('/home/a/Bilder/2026', '/home/a/Bilder'));
  assert.ok(!folderInside('/home/a/Bilder2', '/home/a/Bilder'));
  assert.ok(folderInside('C:\\Users\\a\\Bilder\\2026', 'C:\\Users\\a\\Bilder'));
  assert.ok(!folderInside('C:\\Users\\a\\Bilder2', 'C:\\Users\\a\\Bilder'));
});

console.log(failed ? `\nfolder-place.smoke: ${failed} RED` : '\nfolder-place.smoke: all green');
process.exit(failed ? 1 : 0);
