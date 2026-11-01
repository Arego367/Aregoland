// 4175 (Aras 4175e) — an appointment invitation for a child under 12 goes to
// its guardian, driven against the REAL modules (only browser globals faked):
//
//  1. A child under 12 WITH a guardian: the gate drops a non-guardian's
//     invitation (`dropped`) and says `toGuardian`; it is held on the device
//     and ONE `calendar_invite_request` lies in the relay queue — the same
//     invitation again asks nothing twice. Nothing is in the child's calendar.
//  2. Without a guardian it stays dropped (`toGuardian` false); from 12 the
//     child is asked itself (`held`), nothing goes to a guardian.
//  3. Guardian side: the request files one card; the same version again keeps
//     it, a changed version replaces it.
//  4. The guardian's signed yes (`handleChildCalendarInviteApproved`) files the
//     held invitation as accepted and releases it; a yes signed by somebody
//     else or over another digest files nothing.
//  5. The organizer's withdrawal clears the held invitation and queues
//     `calendar_invite_withdrawn` for the guardian's card.
//  6. The card's „when" line.
//
// Run:  npx tsx tests/calendar-guardian-invite.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' });

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`ok   ${label}`); } else { failed++; console.error(`FAIL ${label}`); }
};

const enc = new TextEncoder();
async function genKeyPair() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = await crypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, privateKey: kp.privateKey, publicKeyJwk, privateKeyJwk };
}
async function signAs(privateKey, data) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(data));
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { decideCalendarInviteGate } = await import('../src/app/lib/calendar-invite-gate.ts');
const hold = await import('../src/app/lib/calendar-guardian-hold.ts');
const inbox = await import('../src/app/lib/parent-inbox.ts');
const { GUARDIAN_RELAY_STORE_KEY } = await import('../src/app/lib/guardian-relay-outbox.ts');
const { loadInvitations } = await import('../src/app/lib/calendar-invitations.ts');
const { createChildActionHandlers } = await import('../src/app/hooks/use-child-actions.ts');
const { calendarInviteWhen } = await import('../src/app/lib/calendar-invite-when.ts');
const { default: i18n } = await import('../src/i18n/i18n.ts');
await i18n.changeLanguage('de');

const child = await genKeyPair();
const guardian = await genKeyPair();
const stranger = await genKeyPair();
const inviter = await genKeyPair();
const CHILD = child.deviceId;
const INVITER = inviter.deviceId;

function resetChild({ guardians = [guardian.deviceId], fsk = 6 } = {}) {
  store.clear();
  store.set('aregoland_identity', JSON.stringify({
    deviceId: CHILD, publicKeyJwk: child.publicKeyJwk, privateKeyJwk: child.privateKeyJwk, keyType: 'jwk',
    displayName: 'Kind', createdAt: '2026-01-01T00:00:00.000Z', is_child: true, guardians, guardian_confirmed: true,
  }));
  store.set('aregoland_fsk', JSON.stringify({ level: fsk, method: 'parent' }));
}

const DAY = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const invite = (eventId, title = 'Schwimmen') => ({
  eventId, title, date: DAY, startTime: '10:00', duration: 'custom', customDurationMinutes: 90,
  organizerDeviceId: INVITER, organizerName: 'Mia', address: 'Hallenbad',
});
const recordOf = (inv) => ({
  eventId: inv.eventId, title: inv.title, date: inv.date, startTime: inv.startTime, duration: inv.duration,
  customDurationMinutes: inv.customDurationMinutes, organizerDeviceId: inv.organizerDeviceId, organizerName: inv.organizerName,
  address: inv.address,
});
const gateOf = (inv) => decideCalendarInviteGate({ invite: inv, peerId: INVITER, existingInvite: undefined, inviteRecord: recordOf(inv) });
const holdIt = (inv) => hold.holdCalendarInviteForGuardian({
  facts: { eventId: inv.eventId, title: inv.title, date: inv.date, startTime: inv.startTime, duration: inv.duration,
    customDurationMinutes: inv.customDurationMinutes, address: inv.address, organizerDeviceId: INVITER },
  organizerName: inv.organizerName,
  record: { invite: recordOf(inv) },
});
const queued = (t) => JSON.parse(store.get(GUARDIAN_RELAY_STORE_KEY) ?? '[]')
  .filter((i) => (i.payload ?? i.stub ?? {}).t === t);

// ── 1. under 12 with a guardian ─────────────────────────────────────────────
console.log('\n── 1. a child under 12 with a guardian: the invitation goes to the guardian ──');
resetChild();
const e1 = invite('ev-1');
const g1 = gateOf(e1);
ok(g1.gate === 'dropped' && g1.toGuardian === true, 'gate: dropped for the child, toGuardian');
ok(holdIt(e1) === true, 'held for the guardian');
ok(queued('calendar_invite_request').length === 1, 'one calendar_invite_request in the relay queue');
const req1 = (queued('calendar_invite_request')[0].payload);
ok(req1.event_id === 'ev-1' && /^[0-9a-f]{64}$/.test(req1.invite_digest) && req1.inviter_id === INVITER, 'it names the appointment, the digest and who invites');
ok(holdIt(e1) === true && queued('calendar_invite_request').length === 1, 'the same invitation again asks nothing twice');
ok(!loadInvitations().some((i) => i.eventId === 'ev-1'), 'nothing in the child\'s calendar yet');

// ── 2. without a guardian, and from 12 ──────────────────────────────────────
console.log('\n── 2. without a guardian it stays dropped; from 12 the child is asked ──');
resetChild({ guardians: [] });
const g2 = gateOf(invite('ev-2'));
ok(g2.gate === 'dropped' && g2.toGuardian === false, 'no guardian: dropped, nothing goes anywhere');
resetChild({ fsk: 12 });
const g3 = gateOf(invite('ev-3'));
ok(g3.gate === 'held' && g3.toGuardian === false, 'FSK 12: the child itself is asked');

// ── 3. guardian side ────────────────────────────────────────────────────────
console.log('\n── 3. the guardian\'s card ──');
store.clear();
const a = inbox.addPendingChildCalendarInviteRequest(CHILD, req1);
ok(!!a && a.title === 'Schwimmen' && a.address === 'Hallenbad' && a.inviterId === INVITER, 'the request files one card');
const again = inbox.addPendingChildCalendarInviteRequest(CHILD, req1);
ok(again?.id === a.id && inbox.loadPendingChildCalendarInviteRequests().length === 1, 'the same version keeps the card');
const changed = inbox.addPendingChildCalendarInviteRequest(CHILD, { ...req1, title: 'Schwimmen (neu)', invite_digest: 'f'.repeat(64) });
ok(changed?.id !== a.id && inbox.loadPendingChildCalendarInviteRequests().length === 1, 'a changed version replaces it');
inbox.withdrawPendingChildCalendarInviteRequest(CHILD, 'ev-1');
ok(inbox.loadPendingChildCalendarInviteRequests().length === 0, 'the withdrawal takes the card out');

// ── 4. the signed yes ───────────────────────────────────────────────────────
console.log('\n── 4. the guardian\'s signed yes files it ──');
const handlers = () => createChildActionHandlers({
  identity: JSON.parse(store.get('aregoland_identity')),
  manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
  updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
});
const yes = async (signer, eventId, digest, ts) => ({
  type: 'child_calendar_invite_approved', parent_id: guardian.deviceId, child_id: CHILD, event_id: eventId,
  invite_digest: digest, parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(signer.privateKey, CHILD + 'approve_calendar_invite' + eventId + digest + ts), timestamp: ts,
});
resetChild();
holdIt(e1);
const digest = hold.heldCalendarInvite('ev-1')?.digest;
await handlers().handleChildCalendarInviteApproved(await yes(stranger, 'ev-1', digest, '2026-10-31T10:00:00.000Z'));
ok(!loadInvitations().some((i) => i.eventId === 'ev-1') && !!hold.heldCalendarInvite('ev-1'), 'a yes signed by somebody else files nothing');
await handlers().handleChildCalendarInviteApproved(await yes(guardian, 'ev-1', 'a'.repeat(64), '2026-10-31T10:01:00.000Z'));
ok(!loadInvitations().some((i) => i.eventId === 'ev-1') && !!hold.heldCalendarInvite('ev-1'), 'a yes over another version files nothing');
await handlers().handleChildCalendarInviteApproved(await yes(guardian, 'ev-1', digest, '2026-10-31T10:02:00.000Z'));
const filed = loadInvitations().find((i) => i.eventId === 'ev-1');
ok(!!filed && filed.myStatus === 'accepted', 'the guardian\'s yes files it as accepted');
ok(!hold.heldCalendarInvite('ev-1'), '…and it waits no longer');

// ── 5. withdrawal ───────────────────────────────────────────────────────────
console.log('\n── 5. the organizer withdraws it ──');
resetChild();
holdIt(invite('ev-5'));
ok(hold.withdrawHeldCalendarInvite('ev-5', stranger.deviceId) === false && !!hold.heldCalendarInvite('ev-5'), 'a withdrawal over another line clears nothing');
ok(hold.withdrawHeldCalendarInvite('ev-5', INVITER) === true && !hold.heldCalendarInvite('ev-5'), 'the organizer\'s withdrawal clears the held one');
ok(queued('calendar_invite_withdrawn').length === 1, '…and queues calendar_invite_withdrawn for the guardian\'s card');

// ── 6. the „when" line ──────────────────────────────────────────────────────
console.log('\n── 6. the card\'s „when" line ──');
ok(calendarInviteWhen({ date: '2026-11-07', startTime: '10:00', duration: 'custom', customDurationMinutes: 90 }, 'Ganztägig') === '7. November 2026 · 10:00 – 11:30', 'start and end');
ok(calendarInviteWhen({ date: '2026-11-07', duration: 'allday' }, 'Ganztägig') === '7. November 2026 · Ganztägig', 'all day');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
