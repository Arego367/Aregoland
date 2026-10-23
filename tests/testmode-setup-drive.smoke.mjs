// Check run (3653ar): a desktop test app started as `--einrichten <role>`
// sets itself up — the wish rides in the fragment, only as a plain role name,
// and the Kind roles take level 12 (a level-0 account asks nobody for contact).
//
// Runs as:  npx tsx tests/testmode-setup-drive.smoke.mjs

globalThis.window = globalThis;
const { wishFromHash, roleLevel } = await import('../src/app/lib/testmode/setup-drive.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

ok(wishFromHash('#testwelt=1&einrichten=kind2') === 'kind2', 'the role is read from the fragment [core]');
ok(wishFromHash('#einrichten=freund') === 'freund', '… also as the only part');
ok(wishFromHash('#testwelt=1') === null && wishFromHash('') === null, 'no wish, no drive');
ok(wishFromHash('#einrichten=x%26evil%3D1') === null && wishFromHash('#einrichten=Kind') === null, 'anything but a plain role name is refused');
ok(roleLevel('kind') === 'Ab 12' && roleLevel('kind2') === 'Ab 12', 'the Kind roles take 12');
ok(roleLevel('freund') === 'Ab 18 — Erwachsen' && roleLevel('grosseltern') === 'Ab 18 — Erwachsen', 'the others are adults');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
