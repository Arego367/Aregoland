// 2826m — what this device does with the server's `pair_knock` (pair-knock.ts).
//
// The knock comes when someone this device has not opened a pair room for (a
// removed contact, a stranger) writes. Without an answer his messages stayed
// „in Zustellung" for good — P84 on card 4 red on dev. Measured here with a
// stand-in for the P2P manager:
//
//   P1 a stranger's knock opens the pair room (the channel gate then
//      acknowledges and drops his packets, 3404g).
//   P2 an explicitly blocked sender opens nothing.
//   P3 a room that is open already is only refreshed, never opened twice.
//   P4 a contact without an open room is connected and kept.
//   P5 a room opened only for the knock is left again after the hold time.
//   P6 … unless it became a kept room meanwhile (an „Unbekannt" chat under
//      „Erlauben").
//   P7 a second knock within the hold renews it instead of a second open.
//   P8 a flood opens at most PAIR_KNOCK_MAX_OPEN rooms.
//   P9 a malformed peer, or the own id, opens nothing.
//
// Run:  npx tsx tests/pair-knock.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

// Timers by hand: the hold is 90 s, the smoke does not wait for it.
const timers = new Map();
let nextTimer = 1;
globalThis.setTimeout = (fn) => { const id = nextTimer++; timers.set(id, fn); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
function runTimers() {
  const due = [...timers.entries()];
  timers.clear();
  for (const [, fn] of due) fn();
}

const { answerPairKnock, resetPairKnocksForTest, PAIR_KNOCK_MAX_OPEN } = await import('../src/app/lib/pair-knock.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = 'a'.repeat(24);
const FREUND = 'b'.repeat(24);
const FREMD = 'c'.repeat(24);
const GESPERRT = 'd'.repeat(24);
const hex = (n) => n.toString(16).padStart(24, '0');

function welt() {
  store.clear();
  timers.clear();
  resetPairKnocksForTest();
  store.set('aregoland_identity', JSON.stringify({ deviceId: ME, publicKey: 'x' }));
  store.set('aregoland_contacts', JSON.stringify([
    { id: FREUND, name: 'Freund', categories: [], avatar: '', deviceId: FREUND },
  ]));
  store.set('aregoland_blocked', JSON.stringify([GESPERRT]));
}

function line(open = []) {
  const conns = new Set(open);
  const calls = [];
  return {
    conns,
    calls,
    hasConnection: (r) => conns.has(r),
    ensureFreshConnection: (r) => { calls.push(['fresh', r]); conns.add(r); },
    connect: (r) => { calls.push(['connect', r]); conns.add(r); },
    disconnect: (r) => { calls.push(['disconnect', r]); conns.delete(r); },
  };
}

// P1
welt();
{
  const l = line();
  const r = answerPairKnock(l, ME, FREMD);
  ok(r === 'opened' && l.conns.has(deriveRoomId(ME, FREMD)), 'P1 a stranger\'s knock opens the pair room');
}
// P2
welt();
{
  const l = line();
  ok(answerPairKnock(l, ME, GESPERRT) === 'ignored' && l.calls.length === 0, 'P2 a blocked sender opens nothing');
}
// P3
welt();
{
  const room = deriveRoomId(ME, FREMD);
  const l = line([room]);
  const r = answerPairKnock(l, ME, FREMD);
  ok(r === 'refreshed' && !l.calls.some(([k]) => k === 'connect'), 'P3 an open room is refreshed, not opened again');
  runTimers();
  ok(l.conns.has(room), 'P3b … and never closed by the knock');
}
// P4
welt();
{
  const l = line();
  const r = answerPairKnock(l, ME, FREUND);
  runTimers();
  ok(r === 'refreshed' && l.conns.has(deriveRoomId(ME, FREUND)), 'P4 a contact\'s room is connected and kept');
}
// P5
welt();
{
  const l = line();
  answerPairKnock(l, ME, FREMD);
  runTimers();
  ok(!l.conns.has(deriveRoomId(ME, FREMD)), 'P5 a knock-only room is left after the hold');
}
// P6
welt();
{
  const l = line();
  const room = deriveRoomId(ME, FREMD);
  answerPairKnock(l, ME, FREMD);
  store.set('aregoland_chats', JSON.stringify([{ id: FREMD, name: 'Unbekannt', roomId: room, isGroup: false, lastMessage: '', time: '', unread: 0, avatarUrl: '' }]));
  runTimers();
  ok(l.conns.has(room), 'P6 a room that became a kept chat stays open');
}
// P7
welt();
{
  const l = line();
  answerPairKnock(l, ME, FREMD);
  const r = answerPairKnock(l, ME, FREMD);
  ok(r === 'held' && l.calls.filter(([k]) => k === 'connect').length === 1 && timers.size === 1, 'P7 a second knock renews the hold, one open, one timer');
}
// P8
welt();
{
  const l = line();
  const results = [];
  for (let i = 1; i <= PAIR_KNOCK_MAX_OPEN + 3; i++) results.push(answerPairKnock(l, ME, hex(0x100 + i)));
  ok(results.filter((x) => x === 'opened').length === PAIR_KNOCK_MAX_OPEN && results.slice(-3).every((x) => x === 'full'),
    `P8 a flood opens at most ${PAIR_KNOCK_MAX_OPEN} rooms`);
}
// P9
welt();
{
  const l = line();
  const rs = [answerPairKnock(l, ME, 'not-an-id'), answerPairKnock(l, ME, ME), answerPairKnock(l, ME, 42)];
  ok(rs.every((x) => x === 'ignored') && l.calls.length === 0, 'P9 a malformed peer or the own id opens nothing');
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\n✓ pair-knock: all points green');
