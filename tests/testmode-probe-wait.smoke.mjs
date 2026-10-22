// Check run: the device probe never holds the test run's start (3621).
// A page without focus may get no answer to enumerateDevices; the iPhone's
// page relaunched by the Mac had none, its run never started and every
// partner's pair room waited on the silent role. The probe now waits a bounded
// time per question, names what stayed unanswered, and the run asks it again
// before its next scenario.
//
// Runs as:  npx tsx tests/testmode-probe-wait.smoke.mjs

import { readFileSync } from 'node:fs';

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
let answer = () => new Promise(() => {}); // never answers, as a page without focus
try {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'node', language: 'de', onLine: true, mediaDevices: { enumerateDevices: () => answer() } },
    configurable: true,
  });
} catch { /* set */ }

const { probeDevice } = await import('../src/app/lib/testmode/device-probe.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const t0 = Date.now();
const silent = await Promise.race([probeDevice(50), new Promise((r) => setTimeout(() => r('hung'), 2_000))]);
ok(silent !== 'hung', `a never-answering enumerateDevices does not hold the probe (${Date.now() - t0} ms) [core]`);
ok(silent !== 'hung' && silent.unanswered.includes('media'), 'the unanswered media question is named [core]');
ok(silent !== 'hung' && silent.probe.audioInputs === 0 && silent.probe.videoInputs === 0, 'unanswered media counts as none until asked again');

answer = async () => [{ kind: 'audioinput' }, { kind: 'videoinput' }, { kind: 'audiooutput' }];
const answered = await probeDevice(50);
ok(answered.unanswered.length === 0, 'an answering device leaves nothing unanswered');
ok(answered.probe.audioInputs === 1 && answered.probe.videoInputs === 1, 'inputs are counted when answered');

const run = readFileSync('src/app/lib/testmode/test-run.ts', 'utf8');
const roundBody = run.slice(run.indexOf('function round('), run.indexOf('\nfunction go('));
ok(/if \(unanswered\.length\)[\s\S]*?probeDevice\(\)/.test(roundBody), 'the run asks the unanswered questions again before a scenario [core]');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
