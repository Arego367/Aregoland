// 3510z — which of the founder's devices acts for a house (founder-acting.ts).
//
//  * The order is the main-device election's: oldest person device first,
//    deviceId as tiebreak, never a separated or a storage device (the Nest).
//  * The acting device is the first of that order that is there — this device
//    or a present sibling. The main device acts while it is there; when it is
//    away the next one does; never two at once from the same view.
//  * A founder device is the founder device or one of its account siblings;
//    a device of another account is none, even when it is the oldest.
//  * No order known (single device, no registry yet): the main-device flag.
//
// Run: `npx tsx tests/founder-acting.smoke.mjs`.

import { ownDeviceOrder } from '../src/app/auth/identity.ts';
import { actingDeviceOf, isFounderDevice, actsForFounder, isFounderSender, founderDeviceIds } from '../src/app/lib/founder-acting.ts';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const dev = (deviceId, createdAt, extra = {}) => ({ deviceId, createdAt, isSeparated: false, lastSeenAt: '', online: false, hasAttestation: false, ...extra });

console.log('── the order ──');
const order = ownDeviceOrder([
  dev('AC-C', '2026-03-01T00:00:00Z'),
  dev('AC-NEST', '2026-01-01T00:00:00Z', { isStorageDevice: true }),
  dev('AC-B', '2026-02-01T00:00:00Z'),
  dev('AC-A', '2026-02-01T00:00:00Z'),
  dev('AC-SEP', '2025-01-01T00:00:00Z', { isSeparated: true }),
]);
expect(JSON.stringify(order) === JSON.stringify(['AC-A', 'AC-B', 'AC-C']),
  'oldest first, deviceId breaks a tie, the Nest and a separated profile are never in it');

console.log('\n── who acts ──');
const ord = ['AC-A', 'AC-B', 'AC-C'];
expect(actingDeviceOf(ord, 'AC-A', new Set()) === 'AC-A', 'the oldest device acts for itself');
expect(actingDeviceOf(ord, 'AC-B', new Set(['AC-A'])) === 'AC-A', 'the second sees the oldest there — the oldest acts');
expect(actingDeviceOf(ord, 'AC-B', new Set(['AC-C'])) === 'AC-B', 'the oldest away: the second acts');
expect(actingDeviceOf(ord, 'AC-C', new Set(['AC-B'])) === 'AC-B', '… and the third agrees on the second');
expect(actingDeviceOf(ord, 'AC-C', new Set()) === 'AC-C', 'alone, the youngest acts');
expect(actingDeviceOf(ord, 'AC-X', new Set(['AC-A'])) === null, 'a device the order does not know: no answer (fallback)');

console.log('\n── founder devices ──');
const space = { founderId: 'AC-A' };
expect(isFounderDevice(space, { deviceId: 'AC-A' }, []), 'the founder device is one');
expect(isFounderDevice(space, { deviceId: 'AC-B' }, ['AC-A', 'AC-C']), 'a sibling of the founder device is one');
expect(!isFounderDevice(space, { deviceId: 'AC-Z' }, ['AC-Y']), 'a device of another account is none');
expect(!isFounderDevice({ founderId: '' }, { deviceId: 'AC-A' }, []), 'a house without founder: nobody');

const acts = (me, present, extra = {}) => actsForFounder(space, { deviceId: me, isMainDevice: me === 'AC-A' },
  { siblings: ['AC-A', 'AC-B', 'AC-C'].filter((x) => x !== me), order: ord, present, ...extra });
expect(acts('AC-A', ['AC-B']) && !acts('AC-B', ['AC-A']), 'main device there: it acts, the sibling does not');
expect(acts('AC-B', ['AC-C']) && !acts('AC-C', ['AC-B']), 'main device away: exactly the next one acts');
expect(!actsForFounder(space, { deviceId: 'AC-Z', isMainDevice: true }, { siblings: [], order: ['AC-Z'], present: [] }),
  'the oldest device of ANOTHER account never acts for this house');
expect(actsForFounder(space, { deviceId: 'AC-A', isMainDevice: true }, { siblings: [], order: [], present: [] }),
  'no order known: the main-device flag decides (yes) …');
expect(!actsForFounder(space, { deviceId: 'AC-B', isMainDevice: false }, { siblings: ['AC-A'], order: [], present: [] }),
  '… (no)');

console.log('\n── 3510ab: the receiving side ──');
const house = {
  founderId: 'AC-A',
  members: [
    { deviceId: 'AC-A', memberDevices: { devices: [{ deviceId: 'AC-B' }, { deviceId: 'AC-C' }] } },
    { deviceId: 'AC-M', memberDevices: { devices: [{ deviceId: 'AC-M2' }] } },
  ],
};
expect(isFounderSender(house, 'AC-A') && isFounderSender(house, 'AC-B') && isFounderSender(house, 'AC-C'),
  'from the founder: the founder device and every sibling in its member entry');
expect(!isFounderSender(house, 'AC-M') && !isFounderSender(house, 'AC-M2') && !isFounderSender(house, 'AC-X'),
  'not from the founder: a member, a member\'s sibling, a stranger');
expect(!isFounderSender({ founderId: 'AC-A', members: [] }, 'AC-B'), 'without the founder\'s entry only the founder device itself counts');
expect(JSON.stringify(founderDeviceIds(house)) === JSON.stringify(['AC-A', 'AC-B', 'AC-C']), 'the founder\'s devices, founder device first');
expect(JSON.stringify(founderDeviceIds({ founderId: 'AC-A' })) === JSON.stringify(['AC-A']), '… only the founder device when the house lists no entry');
expect(isFounderDevice(house, { deviceId: 'AC-C' }, []), 'a sibling named in the founder entry is a founder device before its own registry list arrived');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
