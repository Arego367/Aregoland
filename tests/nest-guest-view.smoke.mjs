// Smoke: the guest's view of a place on someone else's Nest (5740, designer
// 5740f, card 10 10.13/10.60). Real code: src/app/components/cloud/nest-state.ts
// and daemon/nest/nest-attention.js. Run: npx tsx tests/nest-guest-view.smoke.mjs
//   1. Only an entry with `guest` + `placeId` is a guest place; its name is
//      „Nest von {Name}".
//   2. A guest place hears nothing of the owner's machine: the app's reasons
//      are exactly the daemon's guest keys (`full`, `leaving:<until>`), even
//      with a failed update, no updater, rest 0, host reboot.
//   3. The box never lists a place's end (it stands apart, fixed).
//   4. The end's day/date read „Freitag, 1. Januar" / „1. Januar".
//   5. Leaving the list: at `until`; or after a leaving was seen, when the
//      place no longer answers its key; never for an own reading without a seen
//      end, never while the place answers without `leaving`.
import assert from 'node:assert/strict';
import {
  attentionReasons, boxReasons, guestLeavingText, guestNestName, guestPlaceGone, guestPlaceOf, leavingDate, leavingDay, leavingUntil,
} from '../src/app/components/cloud/nest-state.ts';
import { attentionKeys } from '../daemon/nest/nest-attention.js';

const t = (k, o = {}) => `${k}${Object.keys(o).length ? JSON.stringify(o) : ''}`;
const NOW = Date.parse('2026-12-04T12:00:00Z');
const UNTIL = Date.parse('2027-01-01T10:00:00Z'); // a Friday

// 1.
assert.equal(guestPlaceOf({ url: 'https://n', deviceId: 'd' }), null);
assert.equal(guestPlaceOf({ url: 'https://n', guest: true }), null, 'a guest marker without its place id is no guest place');
const g = guestPlaceOf({ url: 'https://n', deviceId: 'd', guest: true, placeId: 'p1', ownerName: ' Aras Wilkat ' });
assert.deepEqual(g, { ownerName: 'Aras Wilkat' });
assert.equal(guestNestName(g, t), 'cloud.nestPage.guestName{"name":"Aras Wilkat"}');

// 2.
const ownerish = {
  ok: true, deviceId: 'd', deviceName: 'Nest (box)', storageLimitRaw: '', limitBytes: null, usedBytes: 1, diskFreeBytes: null,
  update: null, host: { reboot: true, securityPending: 3, securitySince: '2026-11-01T00:00:00Z' }, rest: 0,
};
assert.deepEqual(attentionReasons(ownerish, false, t, NOW, g).map((r) => r.key), []);
assert.deepEqual(attentionReasons(ownerish, true, t, NOW, g).map((r) => r.key), ['full']);
const leaving = { ...ownerish, leaving: { until: UNTIL } };
const keys = attentionReasons(leaving, true, t, NOW, g).map((r) => r.key);
assert.deepEqual(keys, ['full', `leaving:${UNTIL}`]);
assert.deepEqual(keys, attentionKeys({ update: null, host: null, full: true, guest: true, leaving: UNTIL }, NOW), 'app and daemon agree on a guest place');
// The same settings on an own Nest still carry the owner's reasons.
assert.ok(attentionReasons(ownerish, false, t, NOW).map((r) => r.key).includes('noUpdater'));

// 3.
assert.deepEqual(boxReasons(attentionReasons(leaving, true, t, NOW, g)).map((r) => r.key), ['full']);
assert.deepEqual(boxReasons(attentionReasons(leaving, false, t, NOW, g)), []);

// 4.
assert.equal(leavingUntil(leaving), UNTIL);
assert.equal(leavingUntil(ownerish), null);
assert.equal(leavingUntil({ ...ownerish, leaving: null }), null);
assert.equal(leavingDay(UNTIL, 'de'), 'Freitag, 1. Januar');
assert.equal(leavingDate(UNTIL, 'de'), '1. Januar');
assert.equal(guestLeavingText('Aras', UNTIL, t, 'de'), 'cloud.nestPage.guestLeaving{"name":"Aras","day":"Freitag, 1. Januar"}');

// 5.
assert.equal(guestPlaceGone('ok', null, null, NOW), false);
assert.equal(guestPlaceGone('ok', UNTIL, null, NOW), false, 'leaving, not yet due');
assert.equal(guestPlaceGone('ok', UNTIL, null, UNTIL), true, 'due at until');
assert.equal(guestPlaceGone('ok', null, UNTIL, UNTIL + 1), false, 'answers without leaving: stays');
assert.equal(guestPlaceGone('unauthorized', null, null, NOW), false, 'never seen leaving: a refusal alone removes nothing');
assert.equal(guestPlaceGone('unreachable', null, UNTIL, NOW), false, 'owner Nest offline before the end: stays');
assert.equal(guestPlaceGone('unreachable', null, UNTIL, UNTIL), true, 'offline after the end: gone');
assert.equal(guestPlaceGone('unauthorized', null, UNTIL, NOW), true, 'wiped early: no longer answers its key');
assert.equal(guestPlaceGone('notNest', null, UNTIL, NOW), true);

console.log('nest-guest-view smoke: OK');
