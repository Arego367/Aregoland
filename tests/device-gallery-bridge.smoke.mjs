// 4317 (10.15a) — the phone gallery and the share inbox, page side
// (`src/app/lib/native/device-gallery-bridge.ts`). The shell's raw answers are
// narrowed before anything shows them or reads bytes with them:
//
//   1 a gallery row becomes a typed item; a row whose uri is not the
//     MediaStore's (`content://media/…`) is dropped — the byte read takes no
//     other provider
//   2 missing fields get honest defaults (no taken time → the added time;
//     a picture has no length)
//   3 an inbox entry keeps its state; a failed one always names a reason, a
//     ready one never carries one
//   4 outside the Android app every helper answers „nothing here"
//   5 every new command is allowed in the plugin's default permission set —
//     without it Tauri refuses the page's call (4317ah)
//
// MUTANT (tests/mutants/tests/device-gallery-bridge.smoke.mjs.patch): the
// uri check is gone → ✗ 1.
//
// Lauf: npx tsx tests/device-gallery-bridge.smoke.mjs

globalThis.window = globalThis;

const {
  toDeviceMediaItem, toSharedFile, listDeviceMedia, listSharedFiles, mediaAccessMode, isDeviceGalleryAvailable,
} = await import('../src/app/lib/native/device-gallery-bridge.ts');

let pass = 0, fail = 0;
const expect = (name, actual, wanted) => {
  const a = JSON.stringify(actual), w = JSON.stringify(wanted);
  if (a === w) { pass++; console.log('✓', name); } else { fail++; console.error('✗', name, '\n  wanted', w, '\n  got   ', a); }
};

// 1
const row = { id: 'i42', uri: 'content://media/external/images/media/42', kind: 'image', name: 'IMG_1.jpg', mime: 'image/jpeg', size: 1234, addedAt: 2000, takenAt: 1000, width: 4, height: 3, durationMs: 9 };
expect('1 a gallery row becomes an item', toDeviceMediaItem(row), {
  id: 'i42', uri: 'content://media/external/images/media/42', kind: 'image', name: 'IMG_1.jpg', mime: 'image/jpeg',
  sizeBytes: 1234, addedAt: 2000, takenAt: 1000, width: 4, height: 3, durationMs: 0,
});
expect('1 a foreign provider uri is dropped', toDeviceMediaItem({ ...row, uri: 'content://com.android.externalstorage.documents/x' }), null);
expect('1 a file uri is dropped', toDeviceMediaItem({ ...row, uri: 'file:///data/data/eu.aregoland.app/x' }), null);
expect('1 an unknown kind is dropped', toDeviceMediaItem({ ...row, kind: 'audio' }), null);
expect('1 no id is dropped', toDeviceMediaItem({ ...row, id: '' }), null);
expect('1 not an object is dropped', toDeviceMediaItem('x'), null);

// 2
const bare = toDeviceMediaItem({ id: 'v7', uri: 'content://media/external/video/media/7', kind: 'video', addedAt: 5000, durationMs: 1500 });
expect('2 no taken time → the added time', bare.takenAt, 5000);
expect('2 a video keeps its length', bare.durationMs, 1500);
expect('2 no mime → the kind\'s wildcard', bare.mime, 'video/*');
expect('2 no name → empty (the page names it)', bare.name, '');

// 3
const ready = toSharedFile({ id: 'a', name: 'Zeugnis.pdf', mime: 'application/pdf', size: 10, receivedAt: 1, state: 'ready', text: false });
expect('3 a ready entry', [ready.state, ready.error, ready.sizeBytes], ['ready', null, 10]);
expect('3 a copy tells how far it is', toSharedFile({ id: 'a', state: 'copying', size: 100, copied: 40 }).copiedBytes, 40);
expect('3 a ready entry never carries a reason', toSharedFile({ id: 'a', state: 'ready', error: 'no_space' }).error, null);
expect('3 a failed entry keeps its reason', toSharedFile({ id: 'a', state: 'failed', error: 'no_space' }).error, 'no_space');
expect('3 a failed entry without reason → unreadable', toSharedFile({ id: 'a', state: 'failed' }).error, 'unreadable');
expect('3 an unknown state counts as copying', toSharedFile({ id: 'a', state: 'weird' }).state, 'copying');
expect('3 unknown size → -1', toSharedFile({ id: 'a', state: 'copying' }).sizeBytes, -1);
expect('3 shared text is marked', toSharedFile({ id: 'a', state: 'ready', text: true, mime: 'text/plain' }).text, true);
expect('3 no id is dropped', toSharedFile({ state: 'ready' }), null);

// 4
expect('4 not available outside the Android app', isDeviceGalleryAvailable(), false);
expect('4 an empty gallery page', await listDeviceMedia(), { items: [], next: '', mode: 'none' });
expect('4 an empty inbox', await listSharedFiles(), []);
expect('4 no access', await mediaAccessMode(), 'none');

// 5
const { readFileSync } = await import('node:fs');
const perms = readFileSync(new URL('../desktop/tauri-plugin-aregolandnative/permissions/default.toml', import.meta.url), 'utf8');
for (const c of ['list-device-media', 'device-media-thumbnail', 'media-access-mode', 'open-app-settings', 'list-shared-files', 'read-shared-file-range', 'remove-shared-file']) {
  expect(`5 allowed: ${c}`, perms.includes(`"allow-${c}"`), true);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
