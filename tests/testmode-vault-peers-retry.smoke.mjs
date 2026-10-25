// Check run: connection.vault-extension asks the extension's peers again after
// a network gap (3873). safari-mac reported one „TypeError: Load failed" at the
// step peers, 247 ms into a run whose link had just been answered; the server
// saw no restart and no deploy. askPeers repeats only a request that got no
// HTTP answer at all, signed afresh each time.
//
// Runs as:  node tests/testmode-vault-peers-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync(process.argv[2] ?? 'src/app/lib/testmode/catalog.ts', 'utf8');
const start = src.indexOf('const askPeers = async');
ok(start >= 0, 'catalog.ts has askPeers');
const body = src.slice(start, src.indexOf('\n    };\n', start));
ok(/askUntilAnswered\(/.test(body), 'askPeers asks through askUntilAnswered [core]');
ok(/e instanceof TypeError\)\) throw e;\s*return null;/.test(body), 'only a network error (TypeError) is asked again [core]');
ok(/signal\.aborted/.test(body), 'an aborted run is not asked again');
const inner = body.slice(body.indexOf('askUntilAnswered('));
ok(/Date\.now\(\)/.test(inner) && /signData\(/.test(inner), 'each try is signed with a fresh timestamp');
ok(src.split("apiUrl('/identity/vault-peers')").length - 1 === 1, 'no second raw vault-peers fetch past askPeers');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
