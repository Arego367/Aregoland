import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { GUARDIAN_JOIN_FREE_WAIT_MS, GUARDIAN_JOIN_SCENARIO, guardianJoinNonce } from '@/app/lib/testmode/guardian-join-partner';
import { VIRTUAL_HOST_ROLE, checkParentKnocks, checkStrangerAnswers, checkChildAlone, checkGuardianConsents, checkAdmitted, type FounderSees, type CodedHouse } from '@/app/lib/testmode/virtual-accounts';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { VIRTUAL_SERVER, virtualWorld, partnerSaid, testhausInput, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6527 (cards 6.7, 6.14, 6.91, 6.73): who gets into the standing Testhaus and
 * over whom — a parent by the code, his child below 12 only over him. Runs on
 * {@link VIRTUAL_HOST_ROLE}, a member of the Testhaus that keeps the scenario
 * accounts (a guardian and its linked child, virtual-accounts.ts); the founder
 * edge-laptop answers in guardian-join-partner.ts:
 *  - `line`: this device's house line to the node stands open;
 *  - `world`: the scenario accounts are signed in;
 *  - `order`: the founder issues a guest code of the Testhaus;
 *  - `parent`: the code opens the Testhaus to the parent, no guardian named,
 *    his request is taken;
 *  - `stranger`: someone else's yes to it is refused, it stays open;
 *  - `parentIn`: the founder's yes puts him on the roster, the server's answer
 *    to him is the yes, taking it removes the row;
 *  - `childAlone`: the code says „over the guardian" to the child, its own
 *    request is refused (`join_needs_guardian`), nothing reaches the founder;
 *  - `consent`: the guardian's yes lays the request at the founder, and
 *    nothing in it says a guardian asked (R4);
 *  - `childIn`: as `parentIn`;
 *  - `founder-back`: the founder took both out again and answered with its
 *    receipt — the standing house keeps neither.
 * The parent, the child and the stranger stay script accounts: every device
 * role is a member already, and kind and kind2 stand at 12, where a child
 * decides for itself. Once a day: both come into the real roster for a minute
 * or two, and every member gets it. Figure: `insideMs` (the parent's yes →
 * both out again).
 */
export default scenarioOf({
  id: 'house.guardian-join',
  texts: {
    title: 'Ein Kind kommt nur über seinen Verwalter ins Testhaus',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      world: 'Szenario-Konten anmelden',
      order: 'Der Gründer stellt einen Einladungscode des Testhauses aus',
      parent: 'Elternteil löst den Code ein und fragt an',
      stranger: 'Ein Fremder kann die Anfrage nicht annehmen',
      parentIn: 'Der Gründer nimmt das Elternteil auf',
      childAlone: 'Kind allein abgelehnt, Verwalter nötig',
      consent: 'Der Verwalter stimmt zu, die Anfrage liegt beim Gründer',
      childIn: 'Der Gründer nimmt das Kind auf',
      'founder-back': 'Der Gründer hat beide wieder aus dem Testhaus genommen',
    },
  },
  timeoutMs: GUARDIAN_JOIN_FREE_WAIT_MS + 9 * 60_000,
  async run(outer) {
    const steps = ['line', 'world', 'order', 'parent', 'stranger', 'parentIn', 'childAlone', 'consent', 'childIn', 'founder-back'];
    if (outer.role !== VIRTUAL_HOST_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${VIRTUAL_HOST_ROLE}, which keeps the scenario accounts; the founder's half answers on ${TESTHAUS_FOUNDER_ROLE}`);
      return;
    }
    const th = await testhausInput(outer, 'house.guardian-join', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
    const w = await virtualWorld(ctx);
    if (!w) return;
    const nonce = newNonce();
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const word = async (n: string, ms: number, what: string): Promise<string> => {
      await waitFor(() => partnerSaid(founder.deviceId, n) !== null || founderSaid() !== null, CHAT_EVENTS, ms, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} ${what}`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      return partnerSaid(founder.deviceId, n) ?? '';
    };
    let asked = 0;
    const ask = async (what: string): Promise<string> => {
      const i = asked++;
      await sendText(founder.deviceId, trailText(guardianJoinNonce.ask(nonce, i), what));
      return word(guardianJoinNonce.answer(nonce, i), 90_000, `antwortete nicht auf „${what}"`);
    };
    const nameOf = (userId: string) => (userId === w.child.id ? 'child' : 'guardian');
    const sees: FounderSees = async (userId) => {
      const said = await ask(`open ${nameOf(userId)}`);
      if (said !== 'open' && said !== 'none' && said !== 'leaks') throw new Error(`${TESTHAUS_FOUNDER_ROLE} konnte seine offenen Anfragen nicht lesen: ${said}`);
      return said;
    };
    const approve = async (userId: string, who: string): Promise<void> => {
      const said = await ask(`approve ${nameOf(userId)}`);
      if (said !== 'ok') throw new Error(`${TESTHAUS_FOUNDER_ROLE} nahm ${who} nicht auf: ${said}`);
    };
    let ordered = false;
    let insideAt: number | null = null;
    try {
      const h: CodedHouse = await ctx.step('order', async () => {
        ordered = true;
        await sendText(founder.deviceId, testText(GUARDIAN_JOIN_SCENARIO, nonce));
        await sendText(founder.deviceId, trailText(guardianJoinNonce.ids(nonce), `${w.guardian.id} ${w.child.id}`));
        const code = /^code (\S+)$/.exec(await word(guardianJoinNonce.code(nonce), GUARDIAN_JOIN_FREE_WAIT_MS + 60_000, 'gab keinen Code'))?.[1];
        if (!code) throw new Error(`${TESTHAUS_FOUNDER_ROLE} nannte keinen lesbaren Code`);
        return { spaceId: sp.id, founderId: sp.founderId, code };
      });
      await ctx.step('parent', () => checkParentKnocks(VIRTUAL_SERVER, w, h));
      await ctx.step('stranger', () => checkStrangerAnswers(VIRTUAL_SERVER, w, h, sees));
      await ctx.step('parentIn', async () => {
        insideAt = Date.now();
        await approve(w.guardian.id, 'das Elternteil');
        await checkAdmitted(VIRTUAL_SERVER, w, w.guardian, h.spaceId, 'Elternteil');
      });
      await ctx.step('childAlone', () => checkChildAlone(VIRTUAL_SERVER, w, h, sees));
      await ctx.step('consent', () => checkGuardianConsents(VIRTUAL_SERVER, w, h, sees));
      await ctx.step('childIn', async () => {
        await approve(w.child.id, 'das Kind');
        await checkAdmitted(VIRTUAL_SERVER, w, w.child, h.spaceId, 'Kind');
      });
    } finally {
      // The founder ends on this word whatever happened: it takes both out.
      if (ordered) await sendText(founder.deviceId, trailText(guardianJoinNonce.ask(nonce, asked), 'end')).catch(() => {});
      w.close();
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, 120_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung — ob die Szenario-Konten noch im Testhaus stehen, räumt house.testhaus auf`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      ctx.figures?.({ insideMs: insideAt === null ? null : Date.now() - insideAt });
    });
  },
});
