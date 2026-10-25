// Check run: the live-root scenarios (connection.root-house, root-node-page,
// root-node-calendar) ask again after a network gap (3834). The kind Android
// reported a single „TypeError: Failed to fetch" on root-node-page and was
// green on the next loop; every read of ROOT_SITE goes through fetchRootSite,
// which repeats only a request that got no HTTP answer at all.
//
// Runs as:  node tests/testmode-root-site-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync(process.argv[2] ?? 'src/app/lib/testmode/catalog.ts', 'utf8');
const start = src.indexOf('async function fetchRootSite(');
ok(start >= 0, 'catalog.ts has fetchRootSite');
const body = src.slice(start, src.indexOf('\n}\n', start));
ok(/askUntilAnswered\(/.test(body), 'fetchRootSite asks through askUntilAnswered [core]');
ok(/e instanceof TypeError\)\) throw e;\s*return null;/.test(body), 'only a network error (TypeError) is asked again [core]');
ok(/signal\.aborted/.test(body), 'an aborted run is not asked again');
const direct = src.split('${ROOT_SITE}').length - 1;
ok(direct === 1, `no scenario fetches ROOT_SITE past fetchRootSite (${direct} use(s), 1 expected) [core]`);
const calls = src.split('fetchRootSite(').length - 2;
ok(calls >= 6, `the six live-root reads go through fetchRootSite (${calls} call(s))`);

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
