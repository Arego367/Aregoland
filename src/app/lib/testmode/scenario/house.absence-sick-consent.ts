import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { whenCards } from '@/app/lib/core/app-core';
import { reportAbsence, withdrawAbsence } from '@/app/lib/absence-sync';
import { ABSENCE_ARRIVE_WAIT_MS, ABSENCE_ARRIVES_SCENARIO, absenceTestNote, absenceTestNoteRefused } from '@/app/lib/testmode/absence-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { findAbsenceStatus, getAbsencesBySpace, placeAbsencesForSpace, shownAbsenceType } from '@/app/lib/member-absence';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, storeNotSaved, standingTesthaus, testhausHas } from '@/app/lib/testmode/scenario-shared';

/**
 * 4650 (card 6 6.11, Aras Q706): „Krank" is a health datum — a report with it
 * goes out only with the explicit consent for this one report, and the board
 * names it only when the record carries that consent; one without it (an
 * older version's) shows „Abwesend". Test ids only: the report lies in a test
 * house no device knows, so nothing leaves the device, and it is removed at
 * the end.
 *
 * 4850: a store that refuses the report keeps it on the shelf (readable, and
 * kept across a restart) while `reportAbsence` throws before its id is known —
 * so the test house is emptied as a whole, at the start (a leftover of an
 * earlier run) and at the end, never by the one id. A refusal names what fills
 * the store ({@link storeNotSaved}), as 3606 did for the house list.
 *
 * 6525: `refused` … `gone` keep their test house no device knows: emptying
 * the shelf as a whole (4850) under the standing Testhaus' id would take the
 * real reports of its members with it. The Testhaus itself is walked in
 * `founder`, where the report goes the real way and is withdrawn by its id.
 */
export default scenarioOf({
  id: 'house.absence-sick-consent',
  // 6251q: the founder step waits up to 120 s for the founder's answer.
  timeoutMs: 180_000,
  async run(ctx) {
    await whenCards();
    const spaceId = 'testlauf-abwesenheit-4650';
    const base = { memberId: 'testlauf-a', spaceId, type: 'sick' as const, startDate: '2026-11-11', reportedBy: 'testlauf-a' };
    // 4850: what an earlier run left on the shelf would read as stored here.
    // A refused write lies on the shelf, so the emptied house reads empty either way.
    if (getAbsencesBySpace(spaceId).length) placeAbsencesForSpace(spaceId, []);
    try {
      await ctx.step('refused', async () => {
        let refused = false;
        try { await reportAbsence(base); } catch { refused = true; }
        if (!refused) throw new Error('„Krank" went out without its consent');
        if (getAbsencesBySpace(spaceId).length !== 0) throw new Error('a report without consent was stored');
      });
      await ctx.step('consented', async () => {
        const made = await reportAbsence({ ...base, sickConsentAt: new Date().toISOString() }).catch((e: unknown) => {
          if (e instanceof Error && e.message === 'absence_storage_full') throw storeNotSaved('die Abwesenheits-Meldung', 'aregoland_absence_statuses');
          throw e;
        });
        const kept = findAbsenceStatus(made.id);
        if (!kept?.sickConsentAt) throw new Error('the consent was not kept with the report');
        if (shownAbsenceType(kept) !== 'sick') throw new Error(`a consented report shows ${shownAbsenceType(kept)}`);
      });
      await ctx.step('unstated', async () => {
        const old = { ...base, sickConsentAt: undefined };
        if (shownAbsenceType(old) !== 'unstated') throw new Error('a report without consent still names „Krank"');
        if (shownAbsenceType({ type: 'vacation' }) !== 'vacation') throw new Error('another type lost its reason');
      });
    } finally {
      if (getAbsencesBySpace(spaceId).length) placeAbsencesForSpace(spaceId, []);
    }
    await ctx.step('gone', async () => {
      if (getAbsencesBySpace(spaceId).length !== 0) throw new Error('the test report is still stored');
    });
    // 6251q (P203): the way to the founder. A member of the standing Testhaus
    // reports „Krank" there — first without consent (refused, nothing goes),
    // then with it — and the founder's device answers once the report stands
    // on its board as „Krank" and the refused one never came (absence-partner.ts).
    // The test report is withdrawn at once. P203's reds (5523p/ab) were reports
    // that never reached the founder.
    const { identity } = getTestBridge();
    const founder = ctx.role === TESTHAUS_FOUNDER_ROLE ? null : (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    const house = founder ? standingTesthaus(founder.deviceId) : null;
    const me = house ? hausIdentity(house.id) : null;
    if (ctx.role === TESTHAUS_FOUNDER_ROLE) return ctx.skip('founder', 'this device is the founder — it answers the members');
    if (!founder || !house || !me || !testhausHas(house.id, me.deviceId) || !testhausHas(house.id, identity.deviceId)) {
      return ctx.skip('founder', `not a member of ${TESTHAUS_FOUNDER_ROLE}'s Testhaus yet — house.testhaus takes it in`);
    }
    await ctx.step('founder', async () => {
      const nonce = newNonce();
      const today = new Date().toISOString().slice(0, 10);
      const report = { memberId: me.deviceId, spaceId: house.id, type: 'sick' as const, startDate: today, endDate: today, reportedBy: me.deviceId };
      let refused = false;
      try { await reportAbsence({ ...report, note: absenceTestNoteRefused(nonce) }); } catch { refused = true; }
      if (!refused) throw new Error('„Krank" went to the founder without its consent');
      const made = await reportAbsence({ ...report, note: absenceTestNote(nonce), sickConsentAt: new Date().toISOString() });
      try {
        await sendText(founder.deviceId, testText(ABSENCE_ARRIVES_SCENARIO, nonce));
        await waitFor(() => hasReceipt(founder.deviceId, nonce) || partnerSaid(founder.deviceId, nonce) !== null,
          CHAT_EVENTS, ABSENCE_ARRIVE_WAIT_MS + 30_000, ctx.signal, `${founder.role} hat nicht geantwortet`);
        const said = partnerSaid(founder.deviceId, nonce);
        if (said !== null) throw new Error(`${founder.role}: ${said}`);
      } finally {
        await withdrawAbsence(house.id, made.id).catch(() => {});
      }
    });
  },
});
