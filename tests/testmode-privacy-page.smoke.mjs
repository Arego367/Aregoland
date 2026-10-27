// Check run: the scenario connection.privacy-page reads a page its server
// actually serves (3483). app. and dev. have no clean `/datenschutz` line —
// that is the root domains' nginx only — so the path must be a file of the
// build (public/), or every test device reports 404 at „page“. 3917: read
// through fetchUntilAnswered, so a hung ask is asked again.
//
// Runs as:  node tests/testmode-privacy-page.smoke.mjs

import { existsSync, readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync('src/app/lib/testmode/catalog.ts', 'utf8');
const block = src.slice(src.indexOf("id: 'connection.privacy-page'"));
const m = /fetchUntilAnswered\(`\$\{serverHttpBase\(\)\}(\/[^`]*)`/.exec(block);
ok(!!m, 'the scenario fetches a path on its own server');
const path = m?.[1] ?? '';
ok(existsSync(`public${path}`), `${path} is a file of the build, served by app. and dev. as it is [core]`);
// 3917: a hung ask is asked again (the iPhone's line stood still once, 26.10).
ok(/timeoutMs: (\d+)_000/.exec(block) && Number(/timeoutMs: (\d+)_000/.exec(block)[1]) * 1000 >= 6_000 * 3 + 1500 + 4000 + 3000, 'the scenario leaves room for three asks, the pauses and the stall probe');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
