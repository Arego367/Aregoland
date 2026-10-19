// Check run: the copy into the test world carries the person's OWN data only
// (3461z, Aras 3461t; the dialog promises „Kontakte, Chats und alles von
// anderen Menschen nicht").
//
// Runs as:  npx tsx tests/testmode-own-copy.smoke.mjs

import { ownCopyFromState, readOwnCopy, copyAsState, copyToFragment, copyFromFragment, OWN_COPY_POTS } from '../src/app/lib/testmode/own-copy.ts';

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

console.log('\n— into the test world and back —');
const back = copyFromFragment(`#${copyToFragment(copy)}`);
ok(back && JSON.stringify(back) === JSON.stringify(copy), 'the fragment carries the copy unchanged (also non-ASCII)');
ok(copyFromFragment('#foo=1') === null && copyFromFragment('#testkopie=%%%') === null, 'no copy, or a broken one, is null');
ok(readOwnCopy({ ...copy, pots: { contact: [] } }) === null, 'a copy carrying a pot outside the list is refused as a whole');
const st = copyAsState(copy);
ok(st.full === false && st.type === 'sync_state' && st.pots === copy.pots, 'applied additively: nothing in the test world is removed by it');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
