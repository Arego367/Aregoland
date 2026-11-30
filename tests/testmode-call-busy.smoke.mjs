// Check run: two test devices whose call scenarios meet never call each other
// at the same moment (3483). The partner half answers an announced call
// „busy“ (`<nonce>b`) while its own device calls, while another partner's call
// is due here, while its page is in the background (3489), while its run is paused (3642ca), while it waits for its own partner's answer, and — when two
// announce to each other at once — on the lower id, which then calls first.
//
// Runs as:  npx tsx tests/testmode-call-busy.smoke.mjs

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
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { callBusy, busyNonce, pausedNonce } = await import('../src/app/lib/testmode/partner-half.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const now = 1_000_000;
const ask = (o) => callBusy({ own: null, target: null, myId: 'm', from: 'x', armed: [], now, ...o });

ok(!ask({}), 'nothing of its own → takes the call');
ok(ask({ own: 'calling' }), 'calling itself → busy [core]');
ok(ask({ armed: [['other', { until: now + 60_000 }]] }), 'another partner’s call is due here → busy [core]');
ok(!ask({ armed: [['x', { until: now + 60_000 }]] }), 'the same partner asking again → not busy');
ok(!ask({ armed: [['other', { until: now - 1 }]] }), 'an expired announcement does not count');
// Both announce at once: exactly one of the two takes the other's call.
const aBusy = callBusy({ own: 'announcing', target: 'b', myId: 'a', from: 'b', armed: [], now });
const bBusy = callBusy({ own: 'announcing', target: 'a', myId: 'b', from: 'a', armed: [], now });
ok(aBusy && !bBusy, 'both announcing to each other → the lower id says busy and calls first, the higher one takes it [core]');
ok(ask({ own: 'announcing', target: 'other', myId: 'z' }), 'waiting for another partner’s answer → busy, whatever the ids');
// 3483au: between two tries a device is no longer „announcing“, so a ring of devices asking each other does not lock up.
ok(!ask({ own: null, target: null }), 'waiting to ask again → takes the call [core]');
// 3595: kind, everyone's callee, was armed by one caller after another and never got its own call through.
ok(ask({ own: 'waiting', target: 'other', ownSince: now - 10_000 }), 'waiting for its own turn after being busy here → turns a new caller away [core]');
ok(!ask({ own: 'waiting', target: 'other', ownSince: now - 10_000, waiting: [['x', { since: now - 60_000, last: now - 5_000 }]] }),
  'a caller that waited longer than this device itself → still gets its turn first [core]');
ok(ask({ own: 'waiting', target: 'other', ownSince: now - 60_000, waiting: [['x', { since: now - 10_000, last: now - 5_000 }]] }),
  'this device waited longer than the caller → the caller waits behind it [core]');
ok(callBusy({ own: 'waiting', target: 'b', myId: 'a', from: 'b', armed: [], now }) !== callBusy({ own: 'waiting', target: 'a', myId: 'b', from: 'a', armed: [], now }),
  'two waiting for each other → exactly one takes the other\'s call');
// 3489: in the background (iOS holds getUserMedia there) a test call is neither taken nor started.
ok(ask({ hidden: true }), 'page in the background → busy, the caller asks again later [core]');
ok(!ask({ hidden: false }), 'page in front → takes the call');
// 3642ca: paused, a person drives the device — a partner call taken now opened its chat over
// their Alltag and left it to the start page once hung up.
ok(ask({ paused: true }), 'test run paused → busy, the caller asks again later [core]');
ok(!ask({ paused: false }), 'running → takes the call');
ok(ask({ serving: true }), 'a partner’s call taken here is still talked or hung up → busy, its hang-up would end the next one [core]');
const { pageHidden } = await import('../src/app/lib/testmode/partner-half.ts');
globalThis.document.visibilityState = 'hidden';
ok(pageHidden(), 'a hidden page is read as hidden [core]');
globalThis.document.visibilityState = 'visible';
ok(!pageHidden(), 'a visible page is not');
ok(busyNonce('abcd1234') === 'abcd1234b', 'the busy receipt is the nonce with „b“');
ok(pausedNonce('abcd1234') === 'abcd1234p' && pausedNonce('n') !== busyNonce('n'), 'the paused receipt is the nonce with „p“, apart from busy (3779)');

// 3483bg: the partner half hangs up once the call TALKS here (and again until it is gone),
// not on a timer from the accept — on a slow device the call was not up yet and stayed.
// 3489: nor from the moment a call room exists — still being set up is not talking.
const { hangUpWhenTalked } = await import('../src/app/lib/testmode/partner-half.ts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
{
  let inCall = false; let talking = false; let hangups = 0; let leaves = 0;
  hangUpWhenTalked({ inCall: () => inCall, talking: () => talking, hangup: () => { hangups++; }, leave: () => { leaves++; } }, { talkMs: 40, tickMs: 10, watchMs: 2000 });
  await sleep(80);
  ok(hangups === 0, 'the call is not up yet (accepted, still being set up) → no hang-up yet [core]');
  inCall = true;
  await sleep(100);
  ok(hangups === 0, 'a call room exists but the line is still being set up, longer than the talk time → no hang-up [core]');
  talking = true;
  await sleep(25);
  ok(hangups === 0, 'talking, but not yet long enough → no hang-up');
  await sleep(60);
  ok(hangups >= 1, 'talked long enough → hung up [core]');
  const first = hangups;
  await sleep(30);
  ok(hangups > first, 'still running after the hang-up → hung up again');
  ok(leaves === 0, 'the chat stays while the call runs');
  inCall = false; talking = false;
  await sleep(30);
  ok(leaves === 1, 'the call is gone → the chat the accept opened is left once, so the next call rings on the banner [core]');
  const after = hangups;
  inCall = true; talking = true; // a later call of its own
  await sleep(100);
  ok(hangups === after, 'once the call is gone, a later call is left alone');
}
{
  // 3489: the device counts as serving until the call is gone and left.
  let inCall = false; let done = 0;
  hangUpWhenTalked({ inCall: () => inCall, talking: () => inCall, hangup() {}, leave() {} }, { talkMs: 20, tickMs: 10, watchMs: 2000, onDone: () => { done++; } });
  inCall = true;
  await sleep(50);
  ok(done === 0, 'while the call runs it is not done');
  inCall = false;
  await sleep(30);
  ok(done === 1, 'gone and left → done once, the device takes calls again [core]');
  let done2 = 0;
  hangUpWhenTalked({ inCall: () => false, talking: () => false, hangup() {}, leave() {} }, { talkMs: 20, tickMs: 10, watchMs: 40, onDone: () => { done2++; } });
  await sleep(90);
  ok(done2 === 1, 'a call that never ran → done when the watch ends, not busy for good');
  let done3 = 0; let room = true;
  hangUpWhenTalked({ inCall: () => room, talking: () => false, hangup() {}, leave() {} }, { talkMs: 20, tickMs: 10, watchMs: 2000, onDone: () => { done3++; } });
  await sleep(30);
  room = false;
  await sleep(30);
  ok(done3 === 1, 'a call that came and went without talking → done at once, not after the whole watch');
}

// 3489ik: a call left up past CALL_MAX_MS is hung up — it kept the iPhone's camera running hot.
{
  const { endOverlongCall, CALL_MAX_MS } = await import('../src/app/lib/testmode/partner-half.ts');
  let inCall = true; let hangups = 0; let leaves = 0;
  const calls = { inCall: () => inCall, hangup: () => { hangups++; }, leave: () => { leaves++; } };
  let since = endOverlongCall(calls, null, 1000);
  ok(since === 1000 && hangups === 0, 'a call starts the clock');
  since = endOverlongCall(calls, since, 1000 + CALL_MAX_MS - 1);
  ok(since === 1000 && hangups === 0, 'a call within the limit runs on');
  since = endOverlongCall(calls, since, 1000 + CALL_MAX_MS);
  ok(since === null && hangups === 1 && leaves === 1, 'a call past the limit is hung up and left [core]');
  inCall = false;
  ok(endOverlongCall(calls, 5, 1000 + 10 * CALL_MAX_MS) === null && hangups === 1, 'no call → no clock, nothing hung up');
  // 5086: a paused run leaves the person's call alone and restarts the clock on resume.
  inCall = true;
  since = endOverlongCall(calls, null, 2000);
  since = endOverlongCall(calls, since, 2000 + CALL_MAX_MS - 1, true);
  ok(since === null && hangups === 1 && leaves === 1, 'paused: a running call is neither counted nor hung up [core]');
  since = endOverlongCall(calls, since, 2000 + 5 * CALL_MAX_MS, true);
  ok(since === null && hangups === 1, 'paused: still nothing hung up long past the limit [core]');
  since = endOverlongCall(calls, since, 2000 + 6 * CALL_MAX_MS, false);
  ok(since === 2000 + 6 * CALL_MAX_MS && hangups === 1, 'resumed: the clock starts afresh, not from the paused time [core]');
  since = endOverlongCall(calls, since, 2000 + 7 * CALL_MAX_MS, false);
  ok(since === null && hangups === 2, 'resumed: the limit holds again from the restart');
}

// 5205: a new call (own or taken) restarts the guard's clock; calls with their own end are not counted.
{
  const { callGuardTick, CALL_MAX_MS } = await import('../src/app/lib/testmode/partner-half.ts');
  let hangups = 0;
  const calls = { inCall: () => true, hangup: () => { hangups++; }, leave: () => {} };
  let clock = callGuardTick(calls, { since: null, turn: 0 }, { turn: 0, held: false, now: 1000 });
  ok(clock.since === 1000, 'a call starts the clock');
  clock = callGuardTick(calls, clock, { turn: 1, held: false, now: 1000 + CALL_MAX_MS - 5_000 });
  ok(clock.since === 1000 + CALL_MAX_MS - 5_000 && hangups === 0, 'the next call taken without a quiet tick between starts afresh [core]');
  clock = callGuardTick(calls, clock, { turn: 1, held: false, now: 1000 + CALL_MAX_MS + 5_000 });
  ok(clock.since !== null && hangups === 0, 'that call is not hung up at the first call\'s limit — kind2\'s talk (5205) [core]');
  clock = callGuardTick(calls, clock, { turn: 2, held: true, now: 10_000_000 });
  clock = callGuardTick(calls, clock, { turn: 2, held: true, now: 10_000_000 + 3 * CALL_MAX_MS });
  ok(clock.since === null && hangups === 0, 'a held call (own scenario, served group call) is neither counted nor hung up [core]');
  clock = callGuardTick(calls, clock, { turn: 2, held: false, now: 20_000_000 });
  clock = callGuardTick(calls, clock, { turn: 2, held: false, now: 20_000_000 + CALL_MAX_MS });
  ok(clock.since === null && hangups === 1, 'a call left behind after it is still hung up at the limit');
}

// 3775: a restarted partner half neither answers stale announcements nor forgets a „bereit" it gave.
{
  const { announceAction, ANNOUNCE_FRESH_MS } = await import('../src/app/lib/testmode/partner-half.ts');
  const { receiptText } = await import('../src/app/lib/testmode/test-text.ts');
  const now = 1_000_000;
  const none = new Set();
  ok(announceAction({ nonce: 'n1', at: now - 5_000, mine: none, now }) === 'answer', 'a fresh announcement is answered [core]');
  ok(announceAction({ nonce: 'n1', at: now - ANNOUNCE_FRESH_MS - 1, mine: none, now }) === 'skip', 'one its caller gave up on is left — no burst of „besetzt" after a restart [core]');
  ok(announceAction({ nonce: 'n1', at: undefined, mine: none, now }) === 'skip', 'one without a send time is old');
  ok(announceAction({ nonce: 'n1', at: now - 5_000, mine: new Set([receiptText(busyNonce('n1'))]), now }) === 'skip', 'answered busy before → left, the caller asks again');
  ok(announceAction({ nonce: 'n1', at: now - 5_000, mine: new Set([receiptText('n1')]), now }) === 'rearm', 'answered „bereit" before this page started → armed again, the call is still coming [core]');
  ok(announceAction({ nonce: 'n1', at: now - ANNOUNCE_FRESH_MS - 1, mine: new Set([receiptText('n1')]), now }) === 'skip', 'an old „bereit" arms nothing');
}

// 4246: a late announcement's shown time is floored to the chat's newer messages — the id's send time decides.
{
  const { announceAction, sentMoment } = await import('../src/app/lib/testmode/partner-half.ts');
  const now = 1_793_563_700_000;
  const late = { id: `testlauf-${now - 15 * 60_000}-abcdefgh`, at: now - 2_000 };
  ok(sentMoment(late) === now - 15 * 60_000, 'a late test text counts from when it was sent, not its floored shown time');
  ok(announceAction({ nonce: 'n9', at: sentMoment(late), mine: new Set(), now }) === 'skip', 'an announcement held 15 min arms nothing — no „reject" left for the next call');
  ok(sentMoment({ id: `testlauf-${now + 60_000}-abcdefgh`, at: now }) === now, 'a send time ahead of this clock stays at the shown time');
  ok(sentMoment({ id: 'p2p-1-x', at: now - 5 }) === now - 5, 'no test id → the shown time');
  ok(sentMoment({ id: 'p2p-1-x' }) === undefined, 'neither → no send time');
}

// 3489: the callee's side of a red call — what its partner half did about the asking caller.
{
  const { noteCall, calleeReport, leaveChatWith } = await import('../src/app/lib/testmode/partner-half.ts');
  const t0 = Date.now();
  noteCall('alt', t0 - 400_000, 'freund1');
  noteCall('Ankündigung von freund: bereit', t0 - 90_000, 'freund1');
  for (let i = 0; i < 20; i++) noteCall('Ankündigung von gross: besetzt', t0 - 80_000 + i * 1000, 'gross1');
  noteCall('Anruf von freund: Ankündigung abgelaufen', t0 - 5_000, 'freund1');
  const r = calleeReport(t0 - 180_000, t0, 'freund1');
  ok(r.startsWith('Ankündigung von freund: bereit (vor 90 s) › Anruf von freund: Ankündigung abgelaufen (vor 5 s) › 20 Notizen zu anderen'), 'only the asking caller\'s notes, oldest first; the others counted, not listed [core]');
  ok(!r.includes('alt'), 'a note from before the window is left out');
  ok(/serving=(ja|nein), sichtbar=(ja|nein), Chat offen=/.test(r), 'the report says whether it serves a call, is in front, and which chat is open');
  ok(!calleeReport(t0 - 180_000, t0, 'kind01').includes('Ankündigung von freund'), 'another caller\'s announcements are not listed');
  ok(calleeReport(t0 - 1_000, t0, 'kind01').startsWith('nichts von kind01 gesehen'), 'a caller nothing was seen of is named as such');
  // 3489: an incoming call under another id still counts; a run of the same note is one.
  noteCall('Anruf von other9: nicht angekündigt', t0 - 3_000, 'other9');
  const r2 = calleeReport(t0 - 180_000, t0, 'freund1');
  ok(r2.includes('Anruf von other9: nicht angekündigt (vor 3 s)'), 'an incoming call under another id is listed for any asking caller [core]');
  for (let i = 0; i < 8; i++) noteCall(`Anruf von x${i}: angenommen`, t0 - 2_000 + i, `x${i}`);
  const r3 = calleeReport(t0 - 180_000, t0, 'freund1');
  // 3985: with the asking caller's announcement here, its call's notes go first and the later ones are counted.
  ok(r3.startsWith('Ankündigung von freund: bereit (vor 90 s) › ') && r3.includes('… 6 neuere') && !r3.includes('Anruf von x7:'), `the asking caller's call from its announcement, later calls counted [core] (${r3.slice(0, 160)})`);
  const r4 = calleeReport(t0 - 180_000, t0, 'kind01');
  ok(r4.includes('ältere › ') && r4.includes('Anruf von x7: angenommen') && !r4.includes('Anruf von x0:'), 'no announcement of the asker → only the newest notes go along, the older ones counted [core]');
  noteCall('Ankündigung von freund: bereit', t0 - 1_000, 'freund1');
  ok(/^… \d+ ältere › Ankündigung von freund: bereit \(vor 1 s\)/.test(calleeReport(t0 - 180_000, t0, 'freund1')), 'its previous call before the last announcement is counted, not listed');
  // 3985: the ICE tally of the asker's call leads, and the next caller's tally is not taken for it.
  const D = await import('../src/app/lib/call-diagnostics.ts');
  D.setCallDiagnosticsEnabled(true);
  const tn = Date.now();
  noteCall('Ankündigung von mac: bereit', tn - 2, 'mac001');
  noteCall('Anruf von mac001: angenommen', tn - 1, 'mac001');
  D.logCallDiag(D.ICE_TALLY_EVENT, 'TURN ja, lokal host 2 srflx 1, fern host 4, Netzpfad failed');
  const rIce = calleeReport(tn - 180_000, Date.now(), 'mac001');
  ok(/^ICE: TURN ja, lokal host 2 srflx 1, fern host 4, Netzpfad failed › … \d+ ältere › Ankündigung von mac: bereit/.test(rIce), `the callee's ICE tally comes first [core] (${rIce.slice(0, 120)})`);
  await new Promise((r) => setTimeout(r, 5));
  noteCall('Anruf von zzz999: angenommen', Date.now(), 'zzz999');
  await new Promise((r) => setTimeout(r, 5));
  D.logCallDiag(D.ICE_TALLY_EVENT, 'TURN ja, lokal keine, fern keine, Netzpfad new');
  const rNext = calleeReport(tn - 180_000, Date.now(), 'mac001');
  ok(rNext.startsWith('ICE: TURN ja, lokal host 2 srflx 1') && !rNext.includes('lokal keine'), 'the next caller\'s tally is not this call\'s');
  // 5591: the group call's media fault here leads the report — at the end of five notes its [state] stood cut off.
  const tg = Date.now();
  noteCall('Ankündigung von grp001: bereit', tg - 40_000, 'grp001');
  noteCall('Anruf von grp001: angenommen', tg - 39_000, 'grp001');
  noteCall('Gruppen-Anruf von grp001: Anrufer im Anruf gesehen', tg - 38_000, 'grp001');
  noteCall('Gruppen-Anruf von grp001: sendet nichts (0 B) [v1k-]; Ton kommt an (10→20 B)', tg - 30_000, 'grp001');
  const rG = calleeReport(tg - 180_000, tg, 'grp001');
  ok(rG.startsWith('Gruppen-Anruf von grp001: sendet nichts (0 B) [v1k-]; Ton kommt an (10→20 B) › ') && rG.split('sendet nichts').length === 2 && rG.includes('Ankündigung von grp001: bereit'), `a group call's media fault leads, listed once, its call's notes still follow (${rG.slice(0, 160)})`);
  noteCall('Gruppen-Anruf von grp002 (Gerät dev002): kein Ton — keine Audio-Spur', tg - 1_000, 'grp002');
  ok(calleeReport(tg - 180_000, tg, 'grp002').startsWith('Gruppen-Anruf von grp002 (Gerät dev002): kein Ton'), 'a „kein Ton" note of a device under a contact leads too');
  noteCall('Ankündigung von grp003: bereit', tg - 3_000, 'grp003');
  noteCall('Gruppen-Anruf von grp003: Ton kommt an (1→9 B); sendet 1→9 B', tg - 2_000, 'grp003');
  const r3g = calleeReport(tg - 180_000, tg, 'grp003');
  ok(!r3g.startsWith('Gruppen-Anruf') && r3g.indexOf('Ankündigung von grp003') < r3g.indexOf('Gruppen-Anruf von grp003'), `audio both ways is no lead (${r3g.slice(0, 120)})`);
  const { collapseNotes } = await import('../src/app/lib/testmode/partner-half.ts');
  const c = collapseNotes([{ t: t0 - 9_000, text: 'a' }, { t: t0 - 8_000, text: 'a' }, { t: t0 - 7_000, text: 'a' }, { t: t0 - 1_000, text: 'b' }], t0);
  ok(c.join(' › ') === 'a ×3 (vor 7 s) › b (vor 1 s)', `a run of the same note is one with its count (${c.join(' › ')})`);
  // A contact with several devices: the banner names the contact, the line names the device that announced.
  const { callerDevice } = await import('../src/app/lib/testmode/partner-half.ts');
  ok(callerDevice('aaa111:zzz999', 'zzz999') === 'aaa111', 'the caller\'s device is the other half of the call\'s pair room [core]');
  ok(callerDevice('aaa111:zzz999', 'aaa111') === 'zzz999', 'either order');
  ok(callerDevice(undefined, 'me') === null && callerDevice('nocolon', 'me') === null, 'no room → no device');
  // With the caller's chat open, its call rings inside the chat without the banner — the partner half leaves it when armed.
  let open = 'freund1'; let left = 0;
  const calls = { openChat: () => open, leave: () => { left++; open = null; } };
  ok(leaveChatWith('freund1', calls) && left === 1, 'the announcing caller\'s chat is open → left [core]');
  open = 'other';
  ok(!leaveChatWith('freund1', calls) && left === 1, 'another chat is open → stays');
  // 3489: a partner's chat left open is left on the tick — not a stranger's, not during a call.
  const { leaveStrayChat } = await import('../src/app/lib/testmode/partner-half.ts');
  let openNow = 'gross1'; let inCallNow = false; let leftNow = 0;
  const c2 = { openChat: () => openNow, inCall: () => inCallNow, leave: () => { leftNow++; openNow = null; } };
  const partnersSet = new Set(['gross1', 'freund1']);
  inCallNow = true;
  ok(!(await leaveStrayChat(c2, partnersSet)) && leftNow === 0, 'a call runs → the chat stays');
  inCallNow = false;
  ok((await leaveStrayChat(c2, partnersSet)) && leftNow === 1, 'a partner\'s chat stands open with no call → left [core]');
  openNow = 'stranger';
  ok(!(await leaveStrayChat(c2, partnersSet)) && leftNow === 1, 'a chat with someone else stays');
  // 3522r: paused, a person drives the device — a partner's chat they opened stays.
  const { setPausedByPerson } = await import('../src/app/lib/testmode/partner-half.ts');
  openNow = 'gross1';
  setPausedByPerson(true);
  ok(!(await leaveStrayChat(c2, partnersSet)) && leftNow === 1, 'test run paused → a partner\'s chat stays open');
  setPausedByPerson(false);
  ok((await leaveStrayChat(c2, partnersSet)) && leftNow === 2, 'resumed → left again on the tick');
}

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
