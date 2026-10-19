// Check run for the way between the real world and the test world (3461v).
//
// Aras (3461l): the switch changes only the server, and the test world never
// touches the real one. In the browser that rests on the origin: the test
// world must always be a dev host, the way back always a live host — and
// never dev.aregoland.com, whose API nginx sends to live's signaling.
//
// Runs as:  npx tsx tests/test-world.smoke.mjs

import { otherWorldOrigin, isTestWorld } from '../src/app/lib/testmode/test-world.ts';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const cases = [
  ['app.aregoland.eu', 'https://dev.aregoland.eu'],
  ['app.aregoland.de', 'https://dev.aregoland.de'],
  ['app.aregoland.com', 'https://dev.aregoland.eu'],
  ['dev.aregoland.eu', 'https://app.aregoland.eu'],
  ['dev.aregoland.de', 'https://app.aregoland.de'],
  ['dev.aregoland.com', 'https://app.aregoland.eu'],
];
for (const [from, to] of cases) ok(otherWorldOrigin(from) === to, `${from} → ${to}`);

console.log('\n— into the test world always lands on dev, back always on live —');
for (const h of ['app.aregoland.eu', 'app.aregoland.de', 'app.aregoland.com', 'localhost', 'example.org']) {
  const target = new URL(otherWorldOrigin(h)).hostname;
  ok(isTestWorld(target) && target !== 'dev.aregoland.com', `from ${h} into a dev host that has dev's API (${target})`);
}
for (const h of ['dev.aregoland.eu', 'dev.aregoland.de', 'dev.aregoland.com']) {
  const target = new URL(otherWorldOrigin(h)).hostname;
  ok(!isTestWorld(target) && /^app\.aregoland\./.test(target), `from ${h} back to live (${target})`);
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
