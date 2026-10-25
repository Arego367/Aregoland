// The „Neu" menu offers „Lesezeichen einfügen" instead of „Datei hochladen"
// inside a top folder in bookmark mode (card 10.1) — at every depth. The mode
// hangs on the top folder itself, so it is looked up in the top-level list;
// the open folder's own list (its children) never holds it.
import { topFolderBookmarkMode } from '../src/app/lib/cloud-folder-mode.ts';
// 3642 (card 10): the cloud index and the folder view mode run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  ✓ ${name}`);
  else { failed += 1; console.log(`  ✗ ${name}`); }
}

const tops = [
  { id: 'merk', name: 'Merkliste', bookmark_mode: true },
  { id: 'docs', name: 'Dokumente', bookmark_mode: false },
  { id: 'old', name: 'Alt' },
];
const merkChildren = [{ id: 'sub', name: 'Unterordner' }];

check('Wolke root has no top folder → off', topFolderBookmarkMode(tops, null) === false);
check('open bookmark top folder → on', topFolderBookmarkMode(tops, 'merk') === true);
check('top folder without the mode → off', topFolderBookmarkMode(tops, 'docs') === false);
check('record without the field → off', topFolderBookmarkMode(tops, 'old') === false);
check('unknown top id → off', topFolderBookmarkMode(tops, 'gone') === false);
// The former bug: looking the top folder up among its own children.
check('children list never holds the top folder', topFolderBookmarkMode(merkChildren, 'merk') === false);

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('cloud-bookmark-top-mode: all passed');
