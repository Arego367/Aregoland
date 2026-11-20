// Check run: a test device's calls run silent (3489fg, Aras) — microphone muted
// and the other side not played, so a test phone's speaker no longer feeds back
// through the partner's microphone. The call itself still connects, is taken or
// declined and ends; the scenarios never check sound. Ringing is not touched.
//
// Runs as:  npx tsx tests/testmode-call-silent.smoke.mjs

import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
const setHost = (host) => { globalThis.location = { href: `https://${host}/`, origin: `https://${host}`, hostname: host, host, protocol: 'https:', hash: '' }; };

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

setHost('dev.aregoland.eu');
const { ARRIVAL_MARK } = await import('../src/app/lib/testmode/test-world.ts');
const { noteArrival, rememberRole, testCallsSilent } = await import('../src/app/lib/testmode/test-mode-state.ts');

ok(!testCallsSilent(), 'a dev visit without the switch is the playground → calls sound normally');
noteArrival(`#${ARRIVAL_MARK}`);
ok(!testCallsSilent(), 'test mode without a role yet → calls sound normally');
rememberRole('elternteil');
ok(testCallsSilent(), 'a test device holding a role → its calls are silent [core]');
setHost('app.aregoland.eu');
ok(!testCallsSilent(), 'the real world never runs silent, whatever is stored [core]');

// The call screen applies it to both directions.
const overlay = readFileSync(new URL('../src/app/components/CallOverlay.tsx', import.meta.url), 'utf8');
ok(/useState\(\(\) => testCallsSilent\(\)\)/.test(overlay), 'the call screen starts with the microphone muted on a test device');
ok(/el\.muted = testCallsSilent\(\);/.test(overlay), 'the call screen does not play the other side on a test device');

// 5144 (Aras): group calls kept their microphone on, and two test phones side
// by side howled at night. The microphone is now turned off where every call
// (1:1 and group) gets it — the media manager — and stays live (silence still
// flows, the group scenarios' rising audio bytes still prove the line).
setHost('dev.aregoland.eu');
const { setTestHooks } = await import('../src/app/lib/test-app.ts');
setTestHooks({ isTestMode: () => true, onTestModeChange: () => () => {}, callsSilent: testCallsSilent, isPartnerDevice: async () => false });
const track = (kind) => ({ kind, enabled: true, readyState: 'live', label: kind, stop() { this.readyState = 'ended'; } });
const fakeStream = () => {
  const tracks = [track('audio'), track('video')];
  return { getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') };
};
globalThis.navigator.mediaDevices = { getUserMedia: async () => fakeStream() };
globalThis.navigator.permissions = { query: async () => ({ state: 'granted' }) };
const { MediaStreamManager } = await import('../src/app/lib/media-stream-manager.ts');
const msm = new MediaStreamManager();
const got = await msm.acquire('video');
ok(got.stream.getAudioTracks().every((t) => !t.enabled && t.readyState === 'live'), 'a test device\'s call gets its microphone off but live [core]');
ok(got.stream.getVideoTracks().every((t) => t.enabled), 'the camera is not touched');
setHost('app.aregoland.eu');
const real = await new MediaStreamManager().acquire('audio');
ok(real.stream.getAudioTracks().every((t) => t.enabled), 'the real world gets its microphone on [core]');

const group = readFileSync(new URL('../src/app/components/SpaceCallOverlay.tsx', import.meta.url), 'utf8');
ok(/useState\(\(\) => testCallsSilent\(\)\)/.test(group), 'the group call screen shows the microphone off on a test device');
ok(/el\.muted = testCallsSilent\(\);/.test(group), 'the group call screen does not play the other members on a test device');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
