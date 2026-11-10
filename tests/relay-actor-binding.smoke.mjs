// Smoke test for 3005q S1 — booking and absence relays are bound to the peer
// they arrive from.
//
// Found in review 3040 (e5326ba3): `onBookingRelay`/`onAbsenceRelay` ignored the
// line they came on. `bookingRelayActor`/`absenceRelayActor` existed, with a
// comment that the handler binds them to the transport peer, but nothing
// called them: any member could cancel or book a slot as another member, ask
// as another person, or report/withdraw an absence in someone else's name.
//
// Run: `npx tsx tests/relay-actor-binding.smoke.mjs`.

import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { bookingRelayFromPeer } = await import('../src/app/lib/booking-sync.ts');
// 4025: the block and booking rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { absenceRelayFromPeer } = await import('../src/app/lib/absence-sync.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

// Booking: each kind speaks for someone; only that someone's own line counts.
const cancel = { kind: 'cancel_slot', spaceId: 's', memberId: 'victim', slotId: 'x' };
ok(!bookingRelayFromPeer(cancel, 'mallory'), 'cancel_slot in another member\'s name is refused [core]');
ok(bookingRelayFromPeer(cancel, 'victim'), 'cancel_slot from the member himself passes');
ok(!bookingRelayFromPeer({ kind: 'book_slot', spaceId: 's', memberId: 'victim' }, 'mallory'), 'book_slot as another is refused');
ok(!bookingRelayFromPeer({ kind: 'submit_request', spaceId: 's', request: { requestedBy: 'victim' } }, 'mallory'), 'submit_request as another is refused');
ok(bookingRelayFromPeer({ kind: 'sync', spaceId: 's', senderId: 'mod' }, 'mod'), 'a moderator\'s own sync passes');
ok(!bookingRelayFromPeer({ kind: 'sync', spaceId: 's', senderId: 'mod' }, 'mallory'), 'a sync in the moderator\'s name from someone else is refused');
ok(!bookingRelayFromPeer(cancel, null), 'no known peer → refused');
ok(!bookingRelayFromPeer({ kind: 'weird' }, 'victim'), 'unknown kind → refused');

// Absence: the same.
ok(!absenceRelayFromPeer({ kind: 'report', spaceId: 's', absence: { reportedBy: 'victim' } }, 'mallory'), 'absence report in another\'s name is refused [core]');
ok(absenceRelayFromPeer({ kind: 'report', spaceId: 's', absence: { reportedBy: 'me' } }, 'me'), 'own absence report passes');
ok(!absenceRelayFromPeer({ kind: 'withdraw', spaceId: 's', absenceId: 'a', reportedBy: 'victim' }, 'mallory'), 'withdraw in another\'s name is refused');
ok(!absenceRelayFromPeer({ kind: 'sync', spaceId: 's', senderId: 'founder' }, 'mallory'), 'a sync in the founder\'s name from someone else is refused');

// Wiring: both handlers check before they hand on.
const src = readFileSync(new URL('../src/app/hooks/use-p2p-handlers.ts', import.meta.url), 'utf8');
const seg = (start) => { const a = src.indexOf(start); return a < 0 ? '' : src.slice(a, src.indexOf('});', a)); };
const b = seg('manager.onBookingRelay(');
// 4350a: the peer, or a proven device of the speaker's account (a sister delivering the pot's order) — nothing else.
ok(/const peer = roomTaskSender\(roomId\);\s*if \(!bookingRelayFromPeer\(msg, peer\) && !houseRelaySpeaksFor\(bookingRelayActor\(msg\), peer\)\) return notYetFiled\(SENDER_UNPROVEN_WHY\);/.test(b) && b.indexOf('bookingRelayFromPeer') < b.indexOf('handleBookingRelay'), 'onBookingRelay checks the peer first [core]');
const a = seg('manager.onAbsenceRelay(');
ok(/const peer = roomTaskSender\(roomId\);\s*if \(!absenceRelayFromPeer\(msg, peer\) && !houseRelaySpeaksFor\(absenceRelayActor\(msg\), peer\)\) return notYetFiled\(SENDER_UNPROVEN_WHY\);/.test(a) && a.indexOf('absenceRelayFromPeer') < a.indexOf('handleAbsenceRelay'), 'onAbsenceRelay checks the peer first [core]');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
