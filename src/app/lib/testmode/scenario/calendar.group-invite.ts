import { groupMemberShareAnswer } from '@/app/lib/share-consent';
import { coMemberFramePasses, groupAreaFrameTypes } from '@/app/lib/p2p-manager';
import { groupVouchesRule } from '@/app/lib/menschen-group-members';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4175 (card 4.81, 11.5; was 4113): a Termin invitation from a fellow member
 * of one of my groups waits for „Annehmen" like anybody's — at every age; the
 * rule the receiving gate asks (`groupMemberShareAnswer`): a member's Termin
 * asks, a stranger's asks, and only a member's group area goes straight in
 * (a group I am no longer in vouches for nothing); and
 * (4113j) the frame filter lets a co-member's Termin frames through even when
 * the member is no contact (`coMemberFramePasses`), and since 4136 the group
 * areas' own packets as well (card 4.12); (6510) a group's owner who brought
 * me in while he was my contact stays vouched after I removed him as contact.
 * Nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.group-invite',
  timeoutMs: 15_000,
  async run(ctx) {
    // 4113j: the frame filter's group-traffic answer comes from the core's cards module.
    await whenCards();
    await ctx.step('member', async () => {
      if (groupMemberShareAnswer('calendar', true) !== 'ask') throw new Error('der Termin eines Gruppenmitglieds kommt ohne Zustimmung in den Kalender');
    });
    await ctx.step('stranger', async () => {
      if (groupMemberShareAnswer('calendar', false) !== 'ask') throw new Error('der Termin eines Fremden kommt ohne Zustimmung in den Kalender');
    });
    await ctx.step('ended', async () => {
      if (groupMemberShareAnswer('pinboard', true) !== 'apply') throw new Error('ein Pinnwand-Eintrag eines Mitglieds wird erst gefragt');
      if (groupMemberShareAnswer('pinboard', false) !== 'ask') throw new Error('ein Pinnwand-Eintrag von jemandem außerhalb der Gruppe kommt ohne Frage');
    });
    // 4113j: the invitation reaches a member who is no contact — the frame
    // filter lets a co-member's Termin frames through, and still no plain message.
    await ctx.step('noncontact', async () => {
      for (const t of ['calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp']) {
        if (!coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      }
      if (coMemberFramePasses('msg', JSON.stringify({ _t: 'msg' }))) throw new Error('eine Einzel-Nachricht eines Fremden kommt durch');
      // 4136: the group areas' own packets reach such a member too — and the
      // household shopping list and the 1:1 meal suggestion stay out.
      for (const t of groupAreaFrameTypes()) {
        if (!coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      }
      for (const t of ['shopping_list_post', 'meal_suggestion_post']) {
        if (coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Fremden kommt durch`);
      }
    });
    // 6510: a group's owner who brought me into it while he was my contact,
    // and whom I removed as contact since, stays a vouched co-member — his
    // Termin invitation and group messages pass the stranger wall instead of
    // being acknowledged and dropped. A group a member (not its owner) brought
    // me into still needs an owner I know (2950e), and an ended membership
    // vouches nothing. Example records only — nothing is stored.
    await ctx.step('formercontact', async () => {
      const me = 'testlauf-ich';
      const owner = 'testlauf-gruender';
      const other = 'testlauf-mitglied';
      const roster = [
        { deviceId: owner, displayName: 'G', role: 'owner' },
        { deviceId: other, displayName: 'M', role: 'member' },
        { deviceId: me, displayName: 'I', role: 'member' },
      ] as never;
      const arrival = (by: string, byContact: boolean) => ({ arrival: { by, byContact, at: new Date().toISOString() } });
      if (!groupVouchesRule(owner, roster, arrival(owner, true), [me], [])) throw new Error('der Gründer, den ich als Kontakt gelöscht habe, gilt als Fremder — seine Termin-Einladung wird quittiert und verworfen');
      if (!groupVouchesRule(other, roster, arrival(owner, true), [me], [])) throw new Error('ein Mitglied der Gruppe eines früheren Kontakts gilt als Fremder');
      if (groupVouchesRule(owner, roster, arrival(other, true), [me], [])) throw new Error('ein Mitglied, das mich in die Gruppe brachte, bürgt für einen fremden Gründer');
      if (groupVouchesRule(owner, roster, arrival(owner, false), [me], [])) throw new Error('ein Gründer, der nie mein Kontakt war, gilt ohne bekannten Gründer als Mit-Mitglied');
      if (groupVouchesRule(owner, roster, { ...arrival(owner, true), membershipEndedAt: new Date().toISOString() }, [me], [])) throw new Error('eine Gruppe, aus der ich entfernt wurde, bürgt noch');
      if (!groupVouchesRule(owner, roster, {}, [me], [owner])) throw new Error('ein bekannter Gründer bürgt nicht mehr');
    });
  },
});
