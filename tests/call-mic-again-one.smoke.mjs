// Smoke test for 5219 — the 1:1 call takes a fresh microphone when iOS stopped it.
//
// The house call got its microphone watch in 5204: the CallKit report the
// iPhone shell must make for every VoIP push — also a late one for the call
// the page took already — interrupts the audio session, and WebKit leaves the
// capture muted. The 1:1 call (CallManager) can meet the same late push (past
// the 8-s claim, or a callaccept/callcancel with nothing ringing). Now: its
// microphone track muted while the page is visible for 1.5 s is replaced by a
// fresh one on the call's audio sender, keeping its on/off; at most three
// times per call; a short mute takes nothing; a hidden page waits; a call
// that ended (setup token moved on) takes nothing. 6062: an ENDED capture
// (the iPhone's „ck ende q0") is replaced too, a refused fresh one asked again.
//
// Run: `npx tsx tests/call-mic-again-one.smoke.mjs`.

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
let visibility = 'visible';
const docTarget = new EventTarget();
globalThis.document = {
  get visibilityState() { return visibility; },
  addEventListener: (...a) => docTarget.addEventListener(...a),
  removeEventListener: (...a) => docTarget.removeEventListener(...a),
  documentElement: { lang: '', style: {} },
};

const { CallManager } = await import('../src/app/lib/call-manager.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class FakeTrack extends EventTarget {
  constructor(id, enabled = true) { super(); this.id = id; this.kind = 'audio'; this.enabled = enabled; this.muted = false; this.readyState = 'live'; }
  mute() { this.muted = true; this.dispatchEvent(new Event('mute')); }
  unmute() { this.muted = false; this.dispatchEvent(new Event('unmute')); }
  end() { this.readyState = 'ended'; this.dispatchEvent(new Event('ended')); }
}

function setup({ enabled = true, refuse = 0 } = {}) {
  const m = new CallManager();
  const machine = { gen: 7, state: 'active' };
  m.machine = { read: () => ({ ...machine }), act: () => [] };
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
  const video = { track: { kind: 'video' }, replaceTrack: async () => { replaced.push('video'); } };
  const sender = { track: current, replaceTrack: async (t) => { replaced.push(t.id); sender.track = t; } };
  m.pc = {
    getSenders: () => [video, sender],
    getTransceivers: () => [{ sender: video, receiver: { track: { kind: 'video' } } }, { sender, receiver: { track: { kind: 'audio' } } }],
  };
  let emitted = 0;
  m.emitStreams = () => { emitted++; };
  m.micAgainTries = 0;
  m.watchMic(current, 7);
  return { m, machine, now: () => current, fresh, replaced, emitted: () => emitted };
}

// 1. Muted for good while visible: a fresh microphone on the audio sender, the old on/off kept.
{
  const s = setup({ enabled: false });
  s.now().mute();
  await sleep(1_700);
  ok(s.fresh.length === 1, 'a track muted for 1.5 s: one fresh microphone');
  ok(s.replaced.join() === 't1', 'the fresh track replaces the old one on the audio sender only');
  ok(s.now().enabled === false, 'the off of the test devices (5144) stays off');
  ok(s.emitted() === 1, 'the overlay is told the stream changed');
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

// 5. A call that ended meanwhile (setup token moved on) takes nothing.
{
  const s = setup();
  s.now().mute();
  s.machine.gen = 8;
  await sleep(1_700);
  ok(s.fresh.length === 0, 'the call ended: no fresh microphone');
}

// 6. 6062: iOS ENDED the capture („ck ende q0"): a fresh microphone on the audio sender.
{
  const s = setup({ enabled: false });
  s.now().end();
  await sleep(1_700);
  ok(s.fresh.length === 1, 'an ended track: one fresh microphone');
  ok(s.replaced.join() === 't1', 'the fresh track replaces the ended one on the audio sender only');
  ok(s.now().enabled === false, 'the off stays off after an ended track');
}

// 7. 6062: the first fresh microphone refused (session still interrupted): asked again.
{
  const s = setup({ refuse: 1 });
  s.now().end();
  await sleep(3_300);
  ok(s.fresh.length === 1, `a refused fresh microphone is asked again (got ${s.fresh.length})`);
}

// 8. 6062: an old replaced track that ends takes nothing.
{
  const s = setup();
  const old = s.now();
  old.mute();
  await sleep(1_700);
  old.end();
  await sleep(1_700);
  ok(s.fresh.length === 1, `an old replaced track ending takes nothing (got ${s.fresh.length})`);
}

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
