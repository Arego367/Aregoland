// Behaviour smoke for the call trail lines of a lost call signal (3721).
//
// BACKGROUND. kind2 called elternteil2 (device run, calls.accept red): the
// callee accepted, its line came up, and the caller kept ringing into its
// ring timeout — after the callee's 'ringing' nothing of it arrived. Both
// sides' trails said nothing about why: a relay call frame that did not open
// was dropped by a silent catch (meant for the data channel's twin copy), and
// a call signal that could not leave was retried silently every 400 ms.
//
// WHAT IS MEASURED, on the real P2PManager (encryption stubbed):
//   * a relay call frame that does not open while its data-channel twin did
//     → no line (a twin, not a loss);
//   * one that does not open with no twin opened → „Anruf-Signal nicht
//     entsiegelt (Notweg)" with the error's name;
//   * a call signal sent while the relay room is not joined → „nur direkt"
//     (channel open) / „kein Weg offen" (none), once per 10 s.
//
// Measured mutants (p2p-manager.ts), each red:
//   `return;` as first statement of noteCallFrameUnopened          -> the lost frame
//   `this.noteCallFrameOpened(c.roomId, payload)` dropped in call_relay
//                                                                   -> the twin
//   `if (!relayed)` line in sendCallSignal commented out           -> both send lines
//
// Runs as:  npx tsx tests/call-signal-lost-diag.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const diag = await import('../src/app/lib/call-diagnostics.ts');
diag.setCallDiagnosticsEnabled(true);

const ME = 'geraet-ich-00000000000000';
const PEER = 'geraet-peer-0000000000000';
const ROOM = deriveRoomId(ME, PEER);
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk' }));

class OlmNoSessionError extends Error { constructor() { super('olm_no_session'); this.name = 'OlmNoSessionError'; } }

function manager({ joined, channelOpen }) {
  const m = new P2PManager();
  const frames = [];
  const conn = {
    roomId: ROOM, pc: null, sessionKey: {}, signalSession: { verified: true },
    channel: { readyState: channelOpen ? 'open' : 'closed', bufferedAmount: 0, send: (x) => frames.push(String(x)), addEventListener() {}, removeEventListener() {} },
  };
  m.conns.set(ROOM, conn);
  m.encryptForRelay = async (_c, plain) => `sealed-${plain}-${'x'.repeat(60)}`;
  // A frame „opens" once: the second copy of the same bytes throws, as a used Olm key does.
  const opened = new Set();
  m.decryptForConn = async (_c, raw) => {
    if (raw.startsWith('broken') || opened.has(raw)) throw new OlmNoSessionError();
    opened.add(raw);
    return { text: JSON.stringify({ _t: 'call', action: 'answer', callType: 'audio', nonce: raw.slice(-8) }), innerMsg: { t: 'call' } };
  };
  m.mux = { isRoomJoined: () => joined, sendToRoom: () => joined };
  return { m, conn, frames };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = (since) => diag.callDiagnosticsTrail(since);
// Each block reads only its own lines: its start lies past the last block's.
const fresh = async () => { await wait(5); return Date.now(); };

// ── a twin copy: opened on the data channel, then the relay copy fails ──────
{
  const since = await fresh();
  const { m, conn } = manager({ joined: true, channelOpen: true });
  const frame = `frame-twin-${'a'.repeat(60)}`;
  m.decryptForConn(conn, frame); // the data channel's copy
  m.noteCallFrameOpened(ROOM, frame); // as the data-channel path does after opening
  await m.handleSignal(conn, { type: 'call_relay', payload: frame });
  await wait(3_300);
  ok(!lines(since).includes('nicht entsiegelt'), `the relay twin of an opened frame writes no line (${lines(since) || 'leer'})`);
}

// ── a relay copy whose twin never opened: the signal is lost here ────────────
{
  const since = await fresh();
  const { m, conn } = manager({ joined: true, channelOpen: true });
  await m.handleSignal(conn, { type: 'call_relay', payload: `broken-${'b'.repeat(60)}` });
  ok(!lines(since).includes('nicht entsiegelt'), 'not at once — the twin gets its moment');
  await wait(3_300);
  const t = lines(since);
  ok(t.includes('Anruf-Signal nicht entsiegelt (Notweg)') && t.includes('OlmNoSessionError'), `a lost relay frame is named with why (${t})`);
}

// ── a relay copy that opens itself: no line ───────────────
{
  const since = await fresh();
  const { m, conn } = manager({ joined: true, channelOpen: true });
  await m.handleSignal(conn, { type: 'call_relay', payload: `frame-good-${'c'.repeat(60)}` });
  await wait(3_300);
  ok(!lines(since).includes('nicht entsiegelt'), 'an opened relay frame writes no line');
}

// ── sending: relay room not joined ───────────────────────────────────────────
{
  const since = await fresh();
  const { m } = manager({ joined: false, channelOpen: true });
  m.isEncryptionReady = () => true;
  const r1 = await m.sendCallSignal(ROOM, { _t: 'call', action: 'accepted', callType: 'audio' });
  const r2 = await m.sendCallSignal(ROOM, { _t: 'call', action: 'accepted', callType: 'audio' });
  const t = lines(since);
  ok(r1 === true && r2 === true, 'the data channel alone still carries it');
  ok(t.includes('Anruf-Signal nicht über den Notweg') && t.includes('accepted: nur direkt'), `a call signal without the relay is named (${t})`);
  ok(t.split('nur direkt').length === 2, 'once in 10 s, not per signal');
}
{
  const since = await fresh();
  const { m } = manager({ joined: false, channelOpen: false });
  m.isEncryptionReady = () => false;
  const r = await m.sendCallSignal(ROOM, { _t: 'call', action: 'answer', callType: 'audio' });
  const t = lines(since);
  ok(r === false && t.includes('answer: kein Weg offen'), `a call signal with no way out is named (${t})`);
}
// ── sending: both ways — no line ─────────────────────────────────────────────
{
  const since = await fresh();
  const { m } = manager({ joined: true, channelOpen: true });
  m.isEncryptionReady = () => true;
  await m.sendCallSignal(ROOM, { _t: 'call', action: 'ice', callType: 'audio' });
  ok(!lines(since).includes('Notweg'), 'a call signal over both ways writes nothing');
}

if (failed) { console.error(`\n${failed} check(s) red`); process.exit(1); }
console.log('\nall green');
process.exit(0);
