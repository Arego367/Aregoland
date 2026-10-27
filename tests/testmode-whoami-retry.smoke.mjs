// Check run: the scenarios ask their own /whoami again after a „nothing
// reliable" answer (3569). A dev deploy reloads nginx every few minutes; the
// first signed POST after it can die on the dropped connection, and the
// grosseltern Mac reported that as „der Server kennt das Konto nicht
// (unknown)". Every scenario goes through askOwnAccount, which asks again on
// `unknown` only — `ok` and `deleted` count at the first answer. The child
// list (askChildStillLinked) is asked again the same way (3593).
//
// Runs as:  node tests/testmode-whoami-retry.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync('src/app/lib/testmode/catalog.ts', 'utf8');
const start = src.indexOf('async function askOwnAccount(');
ok(start >= 0, 'catalog.ts has askOwnAccount');
const body = src.slice(start, src.indexOf('\n}\n', start));
ok(/askUntilAnswered\(/.test(body), 'askOwnAccount asks through askUntilAnswered [core]');
ok(/answer\.status === 'unknown' \? null : answer/.test(body), 'only an `unknown` answer is asked again [core]');
const direct = src.split('askAccountTruth(identity)').length - 1;
ok(direct === 1, `no scenario asks askAccountTruth past askOwnAccount (${direct} call(s), 1 expected) [core]`);
// 3593: the child-anchor gate reads linked_children from the same /whoami; one
// dropped request turned it red as „der Server sagt nicht, welche Kinder …"
const childAsks = src.split('\n').filter((l) => l.includes('askChildStillLinked(identity'));
ok(childAsks.length > 0 && childAsks.every((l) => l.includes('askUntilAnswered(() => askChildStillLinked(')),
  `every scenario askChildStillLinked goes through askUntilAnswered (${childAsks.length} call(s)) [core]`);
// 3913: a lasting `unknown` is no answer about the account — it was reported
// as „der Server kennt das Konto nicht" and read as a lost account.
ok(!src.includes('kennt das Konto nicht'), 'no scenario reports `unknown` as an account the server does not know');
const known = src.slice(src.indexOf('async function ownAccountKnown('), src.indexOf('\n}\n', src.indexOf('async function ownAccountKnown(')));
ok(/httpProbe\(/.test(known), 'a lasting `unknown` names the stall with the health probe');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
