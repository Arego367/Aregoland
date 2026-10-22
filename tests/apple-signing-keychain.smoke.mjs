// Check run: the Apple jobs' signing keychain is the Mac's default keychain only
// while a job runs (arego-ki 3489gc). Left as the default, every app on the Mac
// stored its items in it and macOS asked Aras for a password he does not have.
// A fake `security` stands in for macOS's; the job's real shell code runs.
//
// Runs as:  node tests/apple-signing-keychain.smoke.mjs

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const repo = resolve(import.meta.dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'apple-kc-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
mkdirSync(join(home, 'kz'), { recursive: true });
mkdirSync(join(home, 'Library/Keychains'), { recursive: true });
mkdirSync(bin);
const login = join(home, 'Library/Keychains/login.keychain-db');
const signing = join(home, 'kz/signing.keychain-db');
writeFileSync(signing, '');
writeFileSync(join(home, 'kz/signing.keychain-pass'), 'pw\n');
writeFileSync(join(root, 'asc.p8'), 'key');
writeFileSync(join(root, 'config'), `ASC_KEY_ID=k\nASC_ISSUER_ID=i\nASC_KEY_FILE=${join(root, 'asc.p8')}\n`);
const state = join(root, 'default');

// `security default-keychain -d user [-s X]` reads/writes the default; the rest succeeds.
writeFileSync(join(bin, 'security'), `#!/bin/bash
if [ "$1" = default-keychain ]; then
  if [ "\${5:-}" != "" ]; then echo "$5" > "${state}"; else echo "    \\"$(cat "${state}")\\""; fi
elif [ "$1" = list-keychains ]; then echo "    \\"${login}\\""
fi
exit 0
`);
writeFileSync(join(bin, 'plutil'), '#!/bin/bash\necho 0.0.2\n');
chmodSync(join(bin, 'security'), 0o755);
chmodSync(join(bin, 'plutil'), 0o755);

function job(before, body) {
  writeFileSync(state, before);
  const during = execFileSync('bash', ['-c', `. devices/apple-common.sh; ${body}; cat "${state}"`], {
    cwd: repo,
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, KZ_CONFIG: join(root, 'config'), KZ_SRC: repo, KZ_RESULT: root },
    encoding: 'utf8',
  }).trim().split('\n').pop();
  return { during, after: readFileSync(state, 'utf8').trim() };
}

const plain = job(login, 'signing_keychain');
ok(plain.during === signing, 'while the job runs, the signing keychain is the default (Xcode keys land there)');
ok(plain.after === login, 'when the job ends, the login keychain is the default again');

const stuck = job(signing, 'signing_keychain');
ok(stuck.after === login, 'a Mac left with the signing keychain as default gets the login keychain back');

const own = job(login, `trap 'restore_default_keychain' EXIT; signing_keychain; trap 'echo own; restore_default_keychain' EXIT`);
ok(own.after === login, 'a job with its own EXIT trap that calls restore_default_keychain hands it back too');

const csr = readFileSync(join(repo, 'devices/mac-devid-csr.sh'), 'utf8');
ok(/trap '[^']*restore_default_keychain[^']*' EXIT/.test(csr), 'mac-devid-csr.sh keeps the restore in its own EXIT trap');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('apple-signing-keychain: all green');
