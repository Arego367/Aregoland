// 3004z: a group ring (and a house-call guest ring) gives up only when every
// device's line stands unverified (ECDH). A device with no line at all is
// asleep and was rung by the call push — it may still join, so it never makes
// the call end with „groupCall.ringFailed".
//
// Run: npx tsx tests/group-ring-give-up.smoke.mjs
import { readFileSync } from 'node:fs';

const { createRingGiveUp } = await import('../src/app/lib/group-ring-give-up.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails += 1; console.log(`FAIL: ${label}`); }
}

function run(targets, steps) {
  return runBoth(targets, steps).ended;
}

function runBoth(targets, steps) {
  let ended = 0;
  let pushOnly = 0;
  const g = createRingGiveUp(targets, () => { ended += 1; }, () => { pushOnly += 1; });
  for (const s of steps) {
    if (s === 'rang') g.rang();
    else g.gaveUp(s);
  }
  return { ended, pushOnly };
}

ok(run(2, [null, null]) === 0, 'every device asleep (no line): the call stays for the push [core]');
ok(run(2, ['ecdh', null]) === 0, 'one unverified line, one asleep device: the call stays [core]');
ok(run(2, ['ecdh', 'ecdh']) === 1, 'every line unverified: the call ends once [core]');
ok(run(2, ['rang', 'ecdh', 'ecdh']) === 0, 'one device rang: the call never ends');
ok(run(1, ['ecdh', 'ecdh']) === 1, 'the end fires only once');
ok(run(1, ['signal']) === 0, 'a verified line that ran out of retries is no failure either');

// 3004ac: a caller that waits (the house-call guest sheet) must settle when
// every device ran out of retries without a line — rung by the push only.
let r = runBoth(2, [null, null]);
ok(r.pushOnly === 1 && r.ended === 0, 'all devices without a line ran out: settles as „rung by push", not as failed [core]');
r = runBoth(2, ['ecdh', null]);
ok(r.pushOnly === 1 && r.ended === 0, 'one unverified line, one asleep device: settles as „rung by push"');
r = runBoth(2, [null]);
ok(r.pushOnly === 0 && r.ended === 0, 'one device still trying: nothing settles yet');
r = runBoth(2, ['ecdh', 'ecdh']);
ok(r.pushOnly === 0 && r.ended === 1, 'every line unverified: ends, the push-only answer does not fire');
r = runBoth(2, ['rang', null, null]);
ok(r.pushOnly === 0 && r.ended === 0, 'a device rang: neither fires (the rung device answers itself)');

const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
const uses = app.match(/ringGiveUp\.gaveUp\(manager\.getCallChannelSecurity\(/g) ?? [];
ok(uses.length === 2, 'App.tsx: the group ring and the house-call guest ring both report the line security [core]');
ok(!/gaveUp \+= 1/.test(app), 'App.tsx: no counter that counts a device without a line as failed');
const guest = app.slice(app.indexOf('return new Promise<string | null>((resolve) => {'));
ok(/createRingGiveUp\(ziele\.length, \(\) => \{[\s\S]*?\}, \(\) => answer\(null\)\)/.test(guest), 'house-call guest ring: settles with null when only the push rang [core]');
ok(/setTimeout\(\(\) => \{\s*answer\(null\);/.test(guest), 'house-call guest ring: the 35 s window settles the sheet too');

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\nALL PASS');
