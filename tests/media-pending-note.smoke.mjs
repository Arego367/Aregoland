// Check run: a getUserMedia that hangs (Safari's unanswered microphone prompt,
// 3572) leaves one call-trail line naming the permission state — also when
// that state never answers (3951); one that
// settles in time leaves none. A camera already refused (3574) makes a video
// call ask for the microphone alone.
//
// Runs as:  npx tsx tests/media-pending-note.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://localhost/', origin: 'https://localhost', hostname: 'localhost', host: 'localhost', protocol: 'https:' };

const D = await import('../src/app/lib/call-diagnostics.ts');
const M = await import('../src/app/lib/media-stream-manager.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

D.setCallDiagnosticsEnabled(true);
await wait(5);

let since = Date.now();
M.notePendingMedia(new Promise(() => {}), 20, async () => 'prompt');
await wait(60);
ok(
  D.callDiagnosticsTrail(since) === 'getUserMedia wartet: seit 0 s, Mikrofon-Freigabe=prompt (Browser-Abfrage offen)',
  'a hanging request names the open prompt [core]',
);

await wait(5);
since = Date.now();
M.notePendingMedia(Promise.resolve('stream'), 20, async () => 'prompt');
await wait(60);
ok(D.callDiagnosticsTrail(since) === '', 'a request that settled in time leaves no line');

await wait(5);
since = Date.now();
M.notePendingMedia(Promise.reject(new Error('NotAllowedError')).catch(() => { throw 1; }), 20, async () => 'denied');
await wait(60);
ok(D.callDiagnosticsTrail(since) === '', 'a refused request leaves no line either');

await wait(5);
since = Date.now();
M.notePendingMedia(new Promise(() => {}), 20, async () => { throw new Error('no permissions api'); });
await wait(60);
ok(D.callDiagnosticsTrail(since) === 'getUserMedia wartet: seit 0 s, Mikrofon-Freigabe=unbekannt', 'no permission answer → „unbekannt"');

// 3951: the permission query itself hangs (the Mac app's broken audio server) —
// the line still comes, without the state.
await wait(5);
since = Date.now();
M.notePendingMedia(new Promise(() => {}), 20, () => new Promise(() => {}), 20);
await wait(80);
ok(D.callDiagnosticsTrail(since) === 'getUserMedia wartet: seit 0 s, Mikrofon-Freigabe=keine Antwort', 'a permission query that never answers → the line with „keine Antwort" [core]');

// 3574: a camera the browser already refuses → a video call asks for the
// microphone alone (Safari refuses the audio fallback after a refused audio+video ask).
ok(await M.cameraRefused(async () => 'denied') === true, 'camera „denied" counts as refused');
ok(await M.cameraRefused(async () => 'prompt') === false, 'camera „prompt" is not refused');
ok(await M.cameraRefused(async () => { throw new Error('no camera name'); }) === false, 'no permission answer → not refused');

const asked = [];
const fakeStream = { getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [] };
const nav = globalThis.navigator;
nav.mediaDevices = { getUserMedia: async (c) => { asked.push(c); return fakeStream; } };
nav.permissions = { query: async ({ name }) => ({ state: name === 'camera' ? 'denied' : 'granted' }) };
let res = await new M.MediaStreamManager().acquire('video');
ok(asked.length === 1 && asked[0].video === undefined && !!asked[0].audio, 'refused camera: one ask, microphone only [core]');
ok(res.cameraUnavailable === true, 'refused camera: the call knows it has no camera');

asked.length = 0;
nav.permissions = { query: async () => ({ state: 'prompt' }) };
res = await new M.MediaStreamManager().acquire('video');
ok(asked.length === 1 && !!asked[0].video && res.cameraUnavailable === false, 'camera not refused: audio + video asked together');

// 4406: a camera permission query that never answers must not hold the call
// back before getUserMedia — it counts as not refused, and the call asks.
const hungStart = Date.now();
ok(await M.cameraRefused(() => new Promise(() => {}), 50) === false, 'unanswered camera query → not refused');
ok(Date.now() - hungStart < 1000, 'unanswered camera query ends at its limit [core]');
asked.length = 0;
nav.permissions = { query: ({ name }) => name === 'camera' ? new Promise(() => {}) : Promise.resolve({ state: 'granted' }) };
res = await new M.MediaStreamManager().acquire('video');
ok(asked.length === 1 && !!asked[0].video, 'unanswered camera query: the call still asks for camera + microphone');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('media-pending-note: all green');
process.exit(0);
