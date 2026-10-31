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
// 4203: the iPhone's red „timed out after 60000 ms" at link — the 20 s wait
// had fired, but the awaited clean-up hung on the dead line past the limit.
const scen = src.slice(src.indexOf("id: 'connection.vault-extension'"));
const fin = scen.slice(scen.indexOf('} finally {'), scen.indexOf('\n});'));
ok(/void unlinkVaultDevice\(/.test(fin) && !/await unlinkVaultDevice/.test(fin), 'the clean-up never holds the verdict');
ok(/httpProbe\(VIRTUAL_SERVER/.test(src.slice(src.indexOf('function vaultCallWithin'), src.indexOf("id: 'connection.vault-extension'"))), 'a call left unanswered says what plain HTTP reached');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
