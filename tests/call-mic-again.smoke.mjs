// Smoke test for 5204 — a call takes a fresh microphone when iOS stopped it.
//
// kind (Android) called the iPhone in calls.group-accept: the iPhone stood in
// the call and sent nothing, its microphone track `muted` with no samples
// („aus+stumm q0“). The CallKit report the iPhone shell must make for every
// VoIP push — also one for a call the page took already — interrupts the audio
// session, and WebKit leaves the capture muted. Now: a microphone track that
// goes muted while the page is visible and stays so 1.5 s is replaced by a
// fresh one on every mesh line, keeping its on/off; at most three times per
// call; a short mute that ends by itself takes nothing; a hidden page waits.
//
// Run: `npx tsx tests/call-mic-again.smoke.mjs`.

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.WebSocket = class { send() {} close() {} };
let visibility = 'visible';
const docTarget = new EventTarget();
globalThis.document = {
  get visibilityState() { return visibility; },
  addEventListener: (...a) => docTarget.addEventListener(...a),
  removeEventListener: (...a) => docTarget.removeEventListener(...a),
  documentElement: { lang: '', style: {} },
};

const { SpaceCallManager } = await import('../src/app/lib/space-call-manager.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const noop = () => {};
const callbacks = new Proxy({}, { get: () => noop });

class FakeTrack extends EventTarget {
  constructor(id, enabled = true) { super(); this.id = id; this.kind = 'audio'; this.enabled = enabled; this.muted = false; this.readyState = 'live'; }
  mute() { this.muted = true; this.dispatchEvent(new Event('mute')); }
  unmute() { this.muted = false; this.dispatchEvent(new Event('unmute')); }
  end() { this.readyState = 'ended'; this.dispatchEvent(new Event('ended')); }
}

function setup({ enabled = true, refuse = 0 } = {}) {
  const m = new SpaceCallManager(callbacks);
  Object.defineProperty(m, 'spaceId', { get: () => 'space-1' });
  Object.defineProperty(m, 'state', { get: () => 'active' });
  Object.defineProperty(m, 'mode', { get: () => 'mesh' });
  let current = new FakeTrack('t0', enabled);
  const fresh = [];
  m.media = {
    getStream: () => ({ getAudioTracks: () => [current] }),
    micAgain: async () => {
      if (refuse > 0) { refuse--; const e = new Error('mic busy'); e.name = 'NotReadableError'; throw e; }
      const t = new FakeTrack(`t${fresh.length + 1}`, current.enabled);
      current.readyState = 'ended';
      current = t;
      fresh.push(t);
      return t;
    },
  };
  const replaced = [];
  const sender = { track: current, replaceTrack: async (t) => { replaced.push(t.id); sender.track = t; } };
  m.meshPeers.set('AL-B', { pc: { getTransceivers: () => [{ sender, receiver: { track: { kind: 'audio' } } }] } });
  m.watchMic(current);
  return { m, now: () => current, fresh, replaced };
}

// 1. Muted for good while visible: a fresh microphone on the line, the old on/off kept.
{
  const s = setup({ enabled: false });
  s.now().mute();
  await sleep(1_700);
  ok(s.fresh.length === 1, 'a track muted for 1.5 s: one fresh microphone');
  ok(s.replaced.join() === 't1', 'the fresh track replaces the old one on the mesh line');
  ok(s.now().enabled === false, 'the off of the test devices (5144) stays off');
}

// 2. A short mute that ends by itself takes nothing.
{
  const s = setup();
  s.now().mute();
  await sleep(500);
  s.now().unmute();
  await sleep(1_300);
  ok(s.fresh.length === 0, 'a mute that ends within 1.5 s: no fresh microphone');
}

// 3. At most three fresh microphones per call.
{
  const s = setup();
  for (let i = 0; i < 5; i++) { s.now().mute(); await sleep(1_600); }
  ok(s.fresh.length === 3, `at most three per call (got ${s.fresh.length})`);
}

// 4. A hidden page waits for its return.
{
  visibility = 'hidden';
  const s = setup();
  s.now().mute();
  await sleep(1_700);
  ok(s.fresh.length === 0, 'hidden: no fresh microphone');
  visibility = 'visible';
  docTarget.dispatchEvent(new Event('visibilitychange'));
  await sleep(1_700);
  ok(s.fresh.length === 1, 'back to visible and still muted: one fresh microphone');
}

// 5. 6062: iOS ENDED the capture („ck ende q0"): a fresh microphone on the line.
{
  const s = setup({ enabled: false });
  s.now().end();
  await sleep(1_700);
  ok(s.fresh.length === 1, 'an ended track: one fresh microphone');
  ok(s.replaced.join() === 't1', 'the fresh track replaces the ended one on the mesh line');
  ok(s.now().enabled === false, 'the off of the test devices stays off after an ended track');
}

// 6. 6062: the first fresh microphone refused (session still interrupted): asked again.
{
  const s = setup({ refuse: 1 });
  s.now().end();
  await sleep(3_300);
  ok(s.fresh.length === 1, `a refused fresh microphone is asked again (got ${s.fresh.length})`);
}

// 7. A track our own call replaced (no longer the stream's) is left alone.
{
  const s = setup();
  const old = s.now();
  s.now().mute();
  await sleep(1_700);
  old.end();
  await sleep(1_700);
  ok(s.fresh.length === 1, `an old replaced track ending takes nothing (got ${s.fresh.length})`);
}

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
