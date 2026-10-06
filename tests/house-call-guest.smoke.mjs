// Smoke test for 2956 — which call keys from a 1:1 line a device files for a
// HOUSE call (`src/app/lib/house-call-guest.ts`, card 6.25 „A guest in the
// call"). The house's key mailbox never reaches a guest, so keys travel peer
// to peer — but only along the guest line of the call running right here.
//
// Run: `npx tsx tests/house-call-guest.smoke.mjs`.

import {
  setActiveHouseCall, mayFileHouseCallKey, fileOrParkHouseCallKey,
  rememberCallPeerName, callPeerName, houseCallChannelId,
  noteHouseCallLinePeers, isHouseCallLinePeer,
} from '../src/app/lib/house-call-guest.ts';

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const HOUSE = 'house-1';
const CH = houseCallChannelId(HOUSE);

// No call running → nothing is filed for any house channel.
setActiveHouseCall(null);
ok(!mayFileHouseCallKey(CH, 'guest'), 'no call here: a house-call key is not filed');

// Member device: only the guests' keys come over the 1:1 line.
setActiveHouseCall({ spaceId: HOUSE, guestIds: ['guest'], asGuest: false });
ok(mayFileHouseCallKey(CH, 'guest'), 'member: the guest\'s key is filed');
ok(!mayFileHouseCallKey(CH, 'member-b'), 'member: a member\'s key over the 1:1 line is not');
ok(!mayFileHouseCallKey(houseCallChannelId('other-house'), 'guest'), 'member: a key for another house\'s call is not');

// A key that overtakes the roster frame waits, and is filed once the sender is a guest.
let filed = 0;
fileOrParkHouseCallKey(CH, 'late-guest', () => { filed++; });
ok(filed === 0, 'parked: a not-yet-known sender waits');
setActiveHouseCall({ spaceId: HOUSE, guestIds: ['guest', 'late-guest'], asGuest: false });
ok(filed === 1, 'parked: filed once the roster names him a guest');
let other = 0;
fileOrParkHouseCallKey(houseCallChannelId('other-house'), 'x', () => { other++; });
setActiveHouseCall({ spaceId: HOUSE, guestIds: ['guest', 'late-guest', 'x'], asGuest: false });
ok(other === 0, 'a key for a call not running here is not even parked');

// Guest device: every key of the call running here is filed.
setActiveHouseCall({ spaceId: HOUSE, guestIds: [], asGuest: true });
ok(mayFileHouseCallKey(CH, 'member-b'), 'guest: a member\'s key is filed');

// Names travel with the key and end with the call.
rememberCallPeerName('member-b', 'Berta');
ok(callPeerName('member-b') === 'Berta', 'the sent name is kept for the call');
setActiveHouseCall(null);
ok(callPeerName('member-b') === undefined, 'names end with the call');
ok(!mayFileHouseCallKey(CH, 'member-b'), 'after the call nothing is filed');

// 2956an: who is met only over the call's key line stays out of „Menschen".
ok(isHouseCallLinePeer('guest') && isHouseCallLinePeer('late-guest'), 'member: the guests are line peers');
ok(!isHouseCallLinePeer('member-b'), 'member: a fellow member is not (he is in the house)');
noteHouseCallLinePeers(['member-b', 'member-c']);
ok(isHouseCallLinePeer('member-c'), 'guest: the call\'s participants are line peers');
ok(isHouseCallLinePeer('guest'), 'line peers outlast the call (the line may shake hands again)');

if (fails) { console.log(`\n${fails} failed`); process.exit(1); }
console.log('\nAlle Pruefungen gruen');
