import { coMemberFramePasses, groupAreaFrameTypes, senderFrameFate } from '@/app/lib/p2p-manager';
import { loadGroupMembers } from '@/app/lib/menschen-group-members';
import { safePinboardLink } from '@/app/lib/pinboard';
import { isBringSenderMember } from '@/app/lib/bring-list';
import { isPollSenderMember } from '@/app/lib/poll';
import { isFoodSenderMember } from '@/app/lib/food-offers';
import { isBudgetItemMalformed, isBudgetSenderMember } from '@/app/lib/group-budget';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isCostSenderMember } from '@/app/lib/cost-split';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4136 (card 11 11.18, 11.19, 11.21, 11.22, 11.23, 11.52, 11.78; card 4.12): the
 * group areas reach a member of the group who is no contact of the sender —
 * the receiver's frame filter lets each area's packet of a co-member through
 * (`coMemberFramePasses`), and the area's own receive check still turns away
 * someone who is no member of the named group. 7375: such a member's
 * introduction passes too, else this device never learns that it answers with
 * receipts; a stranger's stays out. Example ids only: nothing is
 * saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'family.group-areas',
  texts: {
    title: 'Gruppen-Bereiche: auch für Mitglieder ohne Kontakt',
    steps: {
      pinboard: 'Ein Pinnwand-Eintrag eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      pinboardLink: 'Ein Skript-Link kommt nicht auf die Pinnwand',
      bring: '„Wer bringt was“ eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      poll: 'Eine Abstimmung eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      cost: 'Eine Ausgabe eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      budget: 'Ein Budget-Eintrag eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      budgetForm: 'Eine Budget-Buchung ohne Betrag wird nicht angenommen',
      points: 'Punkte eines Mitglieds ohne Kontakt kommen an, ein Fremder zählt nicht als Mitglied',
      food: 'Ein Essens-Angebot eines Mitglieds ohne Kontakt kommt an, ein Fremder zählt nicht als Mitglied',
      household: 'Einkaufsliste, Mahlzeiten-Vorschlag und Einzel-Nachricht eines Fremden bleiben draußen',
      introduction: 'Die Vorstellung eines Mitglieds ohne Kontakt wird angenommen, damit es den Empfang bestätigen kann',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    // The areas' member checks and the filter's group-traffic answer come from the core's cards module.
    await whenCards();
    const groupId = 'testlauf-bereiche';
    const fremd = 'testlauf-fremd';
    const passes = (t: string) => coMemberFramePasses(t, JSON.stringify({ _t: t }));
    const area = (name: string, frame: string, member: (g: string, d: string) => boolean) => ctx.step(name, async () => {
      if (!groupAreaFrameTypes().includes(frame) || !passes(frame)) throw new Error(`${frame} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      if (member(groupId, fremd)) throw new Error(`${frame}: wer nicht in der Gruppe ist, zählt als Mitglied`);
    });
    await area('pinboard', 'pinboard_post', (g, d) => loadGroupMembers(g).some((m) => m.deviceId === d));
    await ctx.step('pinboardLink', async () => {
      if (safePinboardLink('javascript:alert(1)') !== undefined) throw new Error('ein Skript-Link kommt auf die Pinnwand');
    });
    await area('bring', 'bring_list_post', isBringSenderMember);
    await area('poll', 'poll_post', isPollSenderMember);
    await area('cost', 'cost_item', isCostSenderMember);
    await area('budget', 'budget_item', isBudgetSenderMember);
    await ctx.step('budgetForm', async () => {
      if (!isBudgetItemMalformed('entry', { groupId })) throw new Error('eine Budget-Buchung ohne Betrag wird angenommen');
    });
    await area('points', 'points_item', isBudgetSenderMember);
    await area('food', 'food_offer_post', isFoodSenderMember);
    await ctx.step('household', async () => {
      // The household list and the 1:1 meal suggestion are no group areas — a stranger's stays out.
      for (const t of ['shopping_list_post', 'meal_suggestion_post', 'msg']) {
        if (passes(t)) throw new Error(`${t} eines Fremden kommt durch`);
      }
    });
    await ctx.step('introduction', async () => {
      const intro = JSON.stringify({ deviceId: fremd, supportsDelivery: true });
      const got = (['coMember', 'callPeer', 'stranger'] as const).map((who) => senderFrameFate(who, 'id', intro)).join();
      if (got !== 'pass,pass,ack') throw new Error(`Vorstellung von Mitglied, Anruf-Teilnehmer, Fremdem: ${got}`);
    });
  },
});
