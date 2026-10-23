// Check run for the test world and its door into the app (3461v, 3653c).
//
// Aras (3653a): no test part on a person's device — the test mode lives in the
// test app's bundle (dev), reached from the rest of the app only through
// lib/test-app.ts. Here: the test world is dev's host alone (never live's), no
// way between the worlds is left in the page, and without the test code's
// start the app answers as the real app does.
//
// Runs as:  npx tsx tests/test-world.smoke.mjs

import { readFileSync, existsSync } from 'node:fs';

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.location = { hostname: 'app.aregoland.eu', hash: '', pathname: '/', search: '' };

const world = await import('../src/app/lib/testmode/test-world.ts');
const door = await import('../src/app/lib/test-app.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

for (const h of ['dev.aregoland.eu', 'dev.aregoland.de']) ok(world.isTestWorld(h), `${h} is the test world`);
for (const h of ['app.aregoland.eu', 'app.aregoland.de', 'app.aregoland.com', 'aregoland.de', 'localhost']) {
  ok(!world.isTestWorld(h), `${h} is no test world [core]`);
}

console.log('\n— no way between the worlds is left (3653c) —');
for (const gone of ['otherWorldOrigin', 'enterTestWorld', 'leaveTestWorld', 'canSwitchHere']) {
  ok(!(gone in world), `test-world.ts has no ${gone}`);
}
for (const f of ['src/app/lib/testmode/world-switch.ts', 'src/app/components/testmode/TestModeSwitchCard.tsx', 'src/app/components/testmode/TestBackRow.tsx']) {
  ok(!existsSync(new URL(`../${f}`, import.meta.url)), `${f} is gone`);
}

console.log('\n— the door answers as the real app until the test code started —');
ok(door.TEST_APP === true, 'outside a vite build the test code runs (the smokes)');
ok(door.testCallsSilent() === false, 'no silent calls without the test mode [core]');
ok((await door.isTestPartnerDevice('dev-x')) === false, 'no partner device without the test mode [core]');
ok(door.isTestModeNow() === false, 'no test mode without its start');
let heard = 0;
door.setTestHooks({ isTestMode: () => true, onTestModeChange: (fn) => { fn(); return () => {}; }, callsSilent: () => true, isPartnerDevice: async () => true });
door.onTestModeChange(() => { heard++; });
ok(door.testCallsSilent() && door.isTestModeNow() && (await door.isTestPartnerDevice('dev-x')) && heard === 1, 'once started, the test mode answers');

console.log('\n— the store bundle reaches no test code but through the door —');
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
for (const f of ['src/main-app.tsx', 'src/app/App.tsx', 'src/app/components/CallOverlay.tsx', 'src/app/components/PlaygroundBanner.tsx', 'src/app/hooks/use-inbox-listener.ts', 'src/app/components/DiagnosticsTab.tsx', 'src/app/components/ChatScreen.tsx']) {
  const valueImports = [...src(f).matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+["']([^"']*testmode\/[^"']*)["']/gm)].map((m) => m[1]);
  ok(valueImports.length === 0, `${f} imports nothing of testmode/ statically${valueImports.length ? ` (${valueImports.join(', ')})` : ''}`);
}

// 3653ai: the test app is no playground, not even on the language screen (the banner pushed „Weiter" off the Galaxy's screen).
const banner = src('src/app/components/PlaygroundBanner.tsx');
ok(/const testMode = isTestModeNow\(\);/.test(banner) && /const shown = isPlaygroundHost\(\) && !dismissed && !testMode;/.test(banner),
  'the playground notice stays away in the test mode, with or without boot texts');

// 3653aw: a test device starts German (its step files and setup drive read German), only in the test mode.
ok(/if \(isTestMode\(\) && !hasChosenLanguage\(\)\) await setLanguage\('de'\)/.test(src('src/app/lib/testmode/test-start.ts')),
  'the test mode picks German before any choice; the playground keeps its picker');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
