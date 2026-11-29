// Check run (3653ar): a desktop test app started as `--einrichten <role>`
// sets itself up — the wish rides in the fragment, only as a plain role name,
// and the Kind roles take level 12 (a level-0 account asks nobody for contact).
//
// Runs as:  npx tsx tests/testmode-setup-drive.smoke.mjs

globalThis.window = globalThis;
const { wishFromHash, roleLevel, roleName, freshStartHash } = await import('../src/app/lib/testmode/setup-drive.ts');
const { TEST_ROLES } = await import('../signaling-server/testgeraete.js');
const { readFileSync } = await import('fs');
const names = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8')).testmode.role.names;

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
// 3489kb: the browser members set themselves up too — the drive looks for the very name the role pick shows.
const drift = TEST_ROLES.filter(({ role }) => roleName(role) !== names[role]).map(({ role }) => role);
ok(drift.length === 0, `every role's name is the role pick's (de.json) [core]${drift.length ? `: ${drift.join(', ')}` : ''}`);
ok(wishFromHash('#testwelt=1&einrichten=edge-laptop') === 'edge-laptop', 'a browser role with its hyphen is a wish');

// 5508: an ended account is wiped and the page starts anew — the wish and the arrival mark ride in the fragment.
ok(wishFromHash(freshStartHash('freund')) === 'freund' && freshStartHash('freund').includes('testwelt=1'), 'the fresh start after the wipe carries the wish and the arrival mark');
const drive = readFileSync(new URL('../src/app/lib/testmode/setup-drive.ts', import.meta.url), 'utf8');
ok(/isAccountEnded\(\) && isTestWorld\(\)\) \{\s*await clearEndedAccount\(wanted\)/.test(drive) && drive.indexOf('clearEndedAccount(wanted)') < drive.indexOf("tap('Weiter'"), 'an ended account is cleared before the first tap, only in the test world');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
