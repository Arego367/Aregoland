// Check run: a test profile carries the person's OWN data only (3461z/3461ck,
// Aras 3461t: „Kontakte, Chats und alles von anderen Menschen nicht"). The
// way of such a copy from the real app into the test world went in 3653c.
//
// Runs as:  npx tsx tests/testmode-own-copy.smoke.mjs

import * as ownCopy from '../src/app/lib/testmode/own-copy.ts';
const { ownCopyFromState, readOwnCopy, OWN_COPY_POTS, profileLoadState } = ownCopy;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ME = 'dev-me';
const state = {
  pots: {
    own_profile: [{ id: 'own_profile', value: { name: 'Aras' } }],
    setting_day_layout: [{ id: 'setting_day_layout', value: 'list' }],
    contact: [{ id: 'c1', name: 'Mira' }],
    chat_message: [{ id: 'm1', text: 'hi' }],
    moment: [{ id: 'mo1' }],
    password_entry: [{ id: 'p1' }],
    cal_event: [
      { id: 'e1', title: 'Zahnarzt Dr. Müller – Kontrolle' },
      { id: 'e2', title: 'Training', organizerDeviceId: ME, invitees: [{ deviceId: 'dev-mira', name: 'Mira' }], shieldedRecipients: ['dev-mira'] },
      { id: 'e3', title: 'Miras Geburtstag', organizerDeviceId: 'dev-mira' },
      { id: 'e4', title: 'abgesagt', revoked: { at: 1 } },
    ],
    diary_entry: [{ id: 'd1', text: 'Notiz' }],
  },
};
const copy = ownCopyFromState(state, new Set([ME]), new Date('2026-10-20T08:00:00Z'));

console.log('\n— only the own pots —');
ok(Object.keys(copy.pots).sort().join(',') === 'cal_event,diary_entry,own_profile,setting_day_layout', `pots: ${Object.keys(copy.pots).join(',')}`);
for (const p of ['contact', 'chat_message', 'moment', 'password_entry', 'blocked', 'space_room_rights', 'cal_invitation', 'cal_birthday', 'child_profile', 'guardian_anchor', 'account_key']) {
  ok(!OWN_COPY_POTS.has(p), `${p} never goes`);
}

console.log('\n— own appointments only, without anybody else in them —');
const ids = copy.pots.cal_event.map((e) => e.id).join(',');
ok(ids === 'e1,e2', `own events kept, others' and revoked out (${ids})`);
const e2 = copy.pots.cal_event.find((e) => e.id === 'e2');
ok(e2 && !('invitees' in e2) && !('shieldedRecipients' in e2), 'invitees and shield recipients are taken out');
ok(!JSON.stringify(copy).includes('Mira'), 'no other person\'s name anywhere in the copy');

console.log('\n— read back —');
ok(JSON.stringify(readOwnCopy(JSON.parse(JSON.stringify(copy)))) === JSON.stringify(copy), 'a stored copy reads back unchanged (also non-ASCII)');
ok(readOwnCopy({ ...copy, pots: { contact: [] } }) === null, 'a copy carrying a pot outside the list is refused as a whole');
for (const gone of ['readHandover', 'isHandoverReady', 'copyAsState']) ok(!(gone in ownCopy), `no ${gone}: no copy comes from the real app (3653c)`);

console.log('\n— loading a saved profile replaces what a profile holds (3461ck) —');
{
  const current = { cal_event: [{ id: 'keep', title: 'a' }, { id: 'new-since', title: 'b' }], diary_entry: [{ id: 'd-new' }], contact: [{ id: 'c1' }] };
  const profile = { kind: 'aregoland-testkopie', v: 1, made: 'x', pots: { cal_event: [{ id: 'keep', title: 'a-old', updatedAt: '2026-01-01T00:00:00Z' }], own_profile: [{ id: 'v', value: { name: 'Kind' }, updatedAt: '2026-01-01T00:00:00Z' }] } };
  const st = profileLoadState(current, profile, '2026-10-20T10:00:00.000Z');
  ok(st.pots.cal_event[0].updatedAt === '2026-10-20T10:00:00.000Z' && st.pots.own_profile[0].updatedAt === '2026-10-20T10:00:00.000Z', 'the profile\'s entries are stamped now, so they win');
  ok(JSON.stringify(st.removes.cal_event?.map((r) => r.id)) === '["new-since"]', 'an own appointment the profile lacks goes');
  ok(JSON.stringify(st.removes.diary_entry?.map((r) => r.id)) === '["d-new"]', 'an own note the profile lacks goes');
  ok(!('contact' in st.removes) && !('contact' in st.pots), 'contacts are never touched');
  ok(st.full === false, 'not a full state — nothing else is pruned');
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
