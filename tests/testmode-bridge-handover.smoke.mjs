// Check run: App hands the scenarios its line and identity without a lazy
// import (3658). The handover went through `import(".../testmode/app-bridge")`
// with no catch; on the grosseltern Mac (23.10, 12:18–12:21) the app ran with
// its identity — device sync, contacts — while every scenario between devices
// met „the app is not ready (no P2P line, no identity)" until the next reload.
// The bridge now lives in test-app.ts, which App already loads, and App sets it
// straight from its effect.
//
// Runs as:  node tests/testmode-bridge-handover.smoke.mjs

import { readFileSync } from 'node:fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const app = readFileSync('src/app/App.tsx', 'utf8');
ok(!/import\(\s*["']@\/app\/lib\/testmode\/app-bridge["']\s*\)/.test(app),
  'App.tsx loads no app-bridge piece to hand the bridge over [core]');
ok(/offerTestBridge\(identity \? \{ manager, identity, calls, houseCall(, \w+)* \} : null\)/.test(app), // 5648: later handles (groupCall) may follow
  'App.tsx sets the bridge straight from its effect [core]');

const gate = readFileSync('src/app/lib/test-app.ts', 'utf8');
ok(/export function offerTestBridge\(/.test(gate) && /export function offeredTestBridge\(/.test(gate),
  'test-app.ts holds the bridge');

const bridge = readFileSync('src/app/lib/testmode/app-bridge.ts', 'utf8');
ok(/offeredTestBridge\(\)/.test(bridge.slice(bridge.indexOf('export function getTestBridge('))),
  'getTestBridge reads what App offered [core]');
ok(/offerTestBridge\(b\)/.test(bridge.slice(bridge.indexOf('export function setTestBridge('))),
  'setTestBridge (the rig) sets the same holder');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
