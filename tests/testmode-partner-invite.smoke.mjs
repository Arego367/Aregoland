// Check run: the partner's half accepts a test invitation the consent gate
// holds (3483). Since 864 an appointment from a contact waits for „Annehmen"
// (share-consent.ts) and never stands among the invitations until then — the
// partner device has to tap it there, or calendar.invite stays red at
// „accepted" on every pair.
//
// Runs as:  npx tsx tests/testmode-partner-invite.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
const sent = [];
let invitationChanges = 0;
globalThis.dispatchEvent = (e) => {
  if (e.type === 'aregoland-send-calendar-rsvp') sent.push(e.detail);
  if (e.type === 'aregoland-calendar-invitations-changed') invitationChanges += 1;
  return bus.dispatchEvent(e);
};
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const PARTNER = 'partner-dev';
globalThis.fetch = async (url) => {
  if (String(url).includes('/testgeraete/partner')) {
    return new Response(JSON.stringify({ partners: [{ role: 'freund', deviceId: PARTNER }] }), { status: 200 });
  }
  return new Response('{}', { status: 404 });
};

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { setSessionToken } = await import('../src/app/auth/session-token.ts');
const { gateIncomingShare, loadPendingShares } = await import('../src/app/lib/share-consent.ts');
await import('../src/app/lib/calendar-share.ts');
const { loadInvitations } = await import('../src/app/lib/calendar-invitations.ts');
const { testText } = await import('../src/app/lib/testmode/test-text.ts');
const { startPartnerHalf } = await import('../src/app/lib/testmode/partner-half.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const settle = () => new Promise((r) => setTimeout(r, 50));

localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me-dev', displayName: 'Ich' }));
setSessionToken('tok');

const park = (eventId, from, title) => gateIncomingShare({
  kind: 'calendar', objectId: eventId, fromDeviceId: from, peerId: from, title,
  payload: { invite: { eventId, title, date: '2026-11-10', startTime: '12:00', duration: '30min', organizerDeviceId: from, organizerName: 'freund' } },
});

ok(park('ev-test', PARTNER, testText('calendar.invite', 'abcd1234')) === 'held', 'a partner\'s test invitation waits for „Annehmen"');
ok(park('ev-person', PARTNER, 'Grillen am Samstag') === 'held', 'a partner\'s ordinary invitation waits too');
ok(park('ev-other', 'stranger-dev', testText('calendar.invite', 'efgh5678')) === 'held', 'a test invitation from no partner waits too');

const stop = startPartnerHalf();
await settle();

const inv = loadInvitations().find((i) => i.eventId === 'ev-test');
ok(inv?.myStatus === 'accepted', 'the partner\'s test invitation is accepted [core]');
ok(sent.some((d) => d.eventId === 'ev-test' && d.status === 'accepted' && d.organizerDeviceId === PARTNER), 'the acceptance goes to the organizer [core]');
const left = loadPendingShares().map((s) => s.objectId).sort().join(',');
ok(left === 'ev-other,ev-person', 'what is no partner\'s test text stays waiting for a person');

const before = sent.length;
window.dispatchEvent(new CustomEvent('aregoland-pending-shares-changed'));
await settle();
ok(sent.length === before, 'answered once — a later round sends no second acceptance');

stop();

// 3678: a page start forgets what this page answered in memory. The store still
// says it — a fresh start must not accept the same invitation a second time.
const restarted = await import('../src/app/lib/testmode/partner-half.ts?neustart');
const afterRestart = sent.length;
const stopAgain = restarted.startPartnerHalf();
await settle();
ok(sent.length === afterRestart, 'a new page start sends no second acceptance for an answered invitation [core]');
stopAgain();

// 4362: a revocation is answered while its organizer waits, never days later —
// its receipt fell out of the 500-message history, and every page start sent
// all of them again (kind2: 171 conversation writes, the page still for 4.1 s).
const { revokeAnswerDue, REVOKE_ANSWER_MS } = restarted;
const now = Date.parse('2026-11-04T10:36:00Z');
ok(revokeAnswerDue(now - 5_000, now), 'a fresh revocation is answered');
ok(revokeAnswerDue(now - REVOKE_ANSWER_MS, now), 'a revocation at the edge is still answered');
ok(!revokeAnswerDue(now - REVOKE_ANSWER_MS - 1, now), 'an older revocation is answered no more');
ok(!revokeAnswerDue(now - 3 * 24 * 3_600_000, now), 'a revocation of days ago is answered no more');
ok(!revokeAnswerDue(undefined, now) && !revokeAnswerDue(Number.NaN, now), 'a revocation without a time counts as old');

// 5369: a revoked test invitation past its answer is deleted — every round of
// calendar.invite left one on each partner for good (kind2: 247,681 characters
// plus 1,273 answer records in the sending ledger, the store full). A few per
// minute, so the old stock drains without stalling the page; a person's stays.
const ci = await import('../src/app/lib/calendar-invitations.ts');
const { REVOKED_DELETE_BATCH, resetRevokedDelete } = restarted;
const longAgo = Date.now() - 3 * 24 * 3_600_000;
const oldIds = Array.from({ length: REVOKED_DELETE_BATCH + 3 }, (_, i) => `ev-old-${i}`);
const revoke = (eventId, title, at, organizer = PARTNER) => {
  ci.addInvitation({ eventId, title, date: '2026-11-10', startTime: '12:00', duration: '30min', organizerDeviceId: organizer, organizerName: 'freund' });
  ci.applyRemoteCalendarCancel(eventId, 'deleted', at);
};
oldIds.forEach((id, i) => revoke(id, testText('calendar.invite', `old${String(i).padStart(5, '0')}`), longAgo));
revoke('ev-fresh', testText('calendar.invite', 'fresh123'), Date.now());
revoke('ev-person-old', 'Grillen am Samstag', longAgo);
revoke('ev-stranger-old', testText('calendar.invite', 'strg1234'), longAgo, 'stranger-dev');
const stored = () => new Set(loadInvitations().map((i) => i.eventId));
ok(oldIds.every((id) => stored().has(id)), 'the revoked invitations stand before the pass');
resetRevokedDelete();
const changesBefore = invitationChanges;
const stopDelete = restarted.startPartnerHalf();
await settle();
const afterFirst = stored();
const goneFirst = oldIds.filter((id) => !afterFirst.has(id));
ok(goneFirst.length === REVOKED_DELETE_BATCH, `one batch of old revoked test invitations goes (${goneFirst.length} of ${oldIds.length})`);
// 5373: one by one the batch was 25 writes of the whole store, each with every
// listener behind it (freund: the page still for 5.4 s) — now it is one.
ok(invitationChanges - changesBefore === 1, `the batch is one change of the store (${invitationChanges - changesBefore})`);
ok(ci.deleteRevokedInvitations(['ev-fresh-not-there']).length === 0 && ci.deleteRevokedInvitations([]).length === 0, 'nothing to delete writes nothing');
ok(afterFirst.has('ev-fresh'), 'a revocation still waited for stays');
ok(afterFirst.has('ev-person-old'), 'a person\'s revoked invitation stays');
ok(afterFirst.has('ev-stranger-old'), 'a test invitation of no partner stays');
window.dispatchEvent(new CustomEvent('aregoland-calendar-invitations-changed'));
await settle();
ok(oldIds.filter((id) => !stored().has(id)).length === REVOKED_DELETE_BATCH, 'no second batch within the minute');
resetRevokedDelete();
window.dispatchEvent(new CustomEvent('aregoland-calendar-invitations-changed'));
await settle();
ok(oldIds.every((id) => !stored().has(id)), 'the next batch takes the rest');
stopDelete();

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
