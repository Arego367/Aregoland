// 3510ac — MLS on the founder's devices (card 6.27 / 6.73).
//
//  * The switch runs where a device ACTS for the founder (`shouldRunSwitch`
//    with `acting`), not only on the founder's main device.
//  * A member takes a Welcome from the founder device and from every sibling
//    in the founder's member entry; from a member, a member's sibling or a
//    stranger it is no founder's; an unknown house waits.
//
// Run: `npx tsx tests/mls-founder-devices.smoke.mjs`.

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

const { shouldRunSwitch } = await import('../src/app/lib/mls/auto-switch.ts');
const { setLocalMlsThreshold } = await import('../src/app/lib/mls/threshold.ts');
const { judgeWelcomeSender } = await import('../src/app/lib/mls/welcome.ts');

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

console.log('── the switch ──');
// No protocol fixed yet and as many members as the threshold: the house wants MLS.
setLocalMlsThreshold(3);
const wantsMls = { founderId: 'AC-A', members: [{ deviceId: 'AC-A' }, { deviceId: 'AC-M' }, { deviceId: 'AC-N' }] };
expect(shouldRunSwitch({ space: wantsMls, acting: true }), 'the acting device switches a house that wants MLS (any founder device, not only the main one)');
expect(!shouldRunSwitch({ space: wantsMls, acting: false }), 'a device that does not act for the founder never switches');
expect(!shouldRunSwitch({ space: { ...wantsMls, founderId: '' }, acting: true }), 'a house without founder never switches');
expect(!shouldRunSwitch({ space: { ...wantsMls, encryptionProtocol: 'mls' }, acting: true }), 'a house already on MLS is not switched again');
expect(!shouldRunSwitch({ space: { ...wantsMls, encryptionProtocol: 'sender-keys' }, acting: true }), 'a house fixed on sender keys is not switched');

console.log('\n── who may send a Welcome ──');
localStorage.setItem('aregoland_spaces', JSON.stringify([{
  id: 'haus-1', founderId: 'AC-A',
  members: [
    { deviceId: 'AC-A', role: 'founder', memberDevices: { devices: [{ deviceId: 'AC-B' }] } },
    { deviceId: 'AC-M', role: 'member', memberDevices: { devices: [{ deviceId: 'AC-M2' }] } },
  ],
}]));
expect(await judgeWelcomeSender('haus-1', 'AC-A') === 'founder', 'the founder device');
expect(await judgeWelcomeSender('haus-1', 'AC-B') === 'founder', 'the founder\'s second device (in its member entry) — 3510ac');
expect(await judgeWelcomeSender('haus-1', 'AC-M') === 'not-founder', 'a member is none');
expect(await judgeWelcomeSender('haus-1', 'AC-M2') === 'not-founder', 'a member\'s sibling is none');
expect(await judgeWelcomeSender('haus-1', 'AC-X') === 'not-founder', 'a stranger is none');
expect(await judgeWelcomeSender('haus-2', 'AC-A') === 'unknown-space', 'an unknown house: held, not judged');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
