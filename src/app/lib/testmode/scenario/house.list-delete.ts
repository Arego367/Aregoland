import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { spaceSyncSenderAuthority, spaceSyncSenderMay } from '@/app/lib/spaces-domain';
import { askHouseStateOnOpen, askHouseStateOnReturn, houseStateMissing, noteHouseStateArrived, RETURN_ANSWER_WAIT_MS, RETURN_ASK_GAP_MS } from '@/app/lib/spaces-api';
import { deletedBySender } from '@/app/lib/space-list-known-by';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 5922c (card 6.50): a deleted chat reaches a member that was away. On this
 * device's core and in this app: a held chat that a sender with the list
 * right names as deleted goes, the same name from a sender without that right
 * does nothing; and a device that comes back asks the house state again — an
 * ask that did not go out does not hold the open gate, a return asks past it,
 * a flapping line not twice while the taken ask still waits for its answer,
 * an unanswered ask lets the next one out (5976), an answered one holds the
 * return gap.
 *
 * 6525: in the standing Testhaus (card 6.73). `named` reads the Testhaus'
 * chats as this device holds them plus one „Prüf-Kanal" that lives only in
 * this step (nothing is stored or deleted), and the senders' rights from its
 * roster: the founder may change the chat list, a guest member may not.
 * `return` keeps a made-up house id: the ask gate's clock is kept per house
 * on this device, and the stand-in asks (which only count, nothing goes out)
 * would hold the real Testhaus' ask for five minutes. Between devices the
 * deletion runs in checklist point 6:P10.
 */
export default scenarioOf({
  id: 'house.list-delete',
  texts: {
    title: 'Haus: gelöschter Chat beim Zurückkommen',
    steps: {
      named: 'Ein Chat, den der Gründer gelöscht hat, geht beim Mitglied weg; dasselbe von einem Mitglied ohne Recht „Chats verwalten“ nicht',
      return: 'Wieder online fragt das offene Haus sofort nach dem Hausstand; eine Frage, die offline nicht hinausging, sperrt nichts',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.list-delete', ['named', 'return']);
    if (!th) return;
    const { ctx, sp } = th;
    await ctx.step('named', async () => {
      const probe = `pruef-kanal-${newNonce()}`;
      const kept = (sp.channels ?? []).map((c) => ({ id: c.id, name: c.name }));
      if (!kept.length) throw new Error('das Testhaus hält auf diesem Gerät keinen Chat');
      const held = [{ id: probe, name: 'Prüf-Kanal' }, ...kept];
      const may = (sender: string) => spaceSyncSenderMay(spaceSyncSenderAuthority({
        members: sp.members, customRoles: sp.customRoles, founderId: sp.founderId, senderDeviceId: sender, myDeviceId: th.me,
      }), 'channels');
      if (!may(th.founder)) throw new Error('der Gründer des Testhauses darf die Chat-Liste nicht ändern');
      // A guest of the Testhaus as the sender without the right; with none, a made-up one (the right is missing either way).
      // 6541: never this device's own row — a sync from one of my own devices counts as mine (`self`) and may everything.
      const guest = (sp.members ?? []).find((m) => th.others.includes(m.deviceId) && m.deviceId !== th.founder && m.role === 'guest')?.deviceId ?? `pruef-gast-${newNonce()}`;
      const guestMay = may(guest);
      if (guestMay) throw new Error('ein Gast des Testhauses darf die Chat-Liste ändern');
      const none = { channelIds: [] as string[], roomIds: [] as string[] };
      const byRight = deletedBySender(none, [probe], true, true, held, []);
      if (!byRight.channelIds.includes(probe)) throw new Error('ein vom Gründer gelöschter Chat bleibt beim Mitglied stehen');
      const swept = kept.filter((c) => byRight.channelIds.includes(c.id)).map((c) => c.name);
      if (swept.length) throw new Error(`ein nicht genannter Chat des Testhauses wurde mitgelöscht (${swept.join(', ')})`);
      const noRight = deletedBySender(none, [probe], guestMay, guestMay, held, []);
      if (noRight.channelIds.length) throw new Error('ein Mitglied ohne das Recht „Chats verwalten“ hat einen Chat gelöscht');
    });
    await ctx.step('return', async () => {
      const house = `testlauf-zurueck-${newNonce()}`;
      const founder = th.founder;
      let asked = 0;
      const lost = async () => { asked += 1; return false; };
      const taken = async () => { asked += 1; return true; };
      const t = Date.now();
      if (!askHouseStateOnOpen(house, founder, t, lost)) throw new Error('das Öffnen fragt nicht nach dem Hausstand');
      await new Promise((r) => setTimeout(r, 0));
      if (!askHouseStateOnOpen(house, founder, t + 1_000, taken)) throw new Error('eine Frage, die offline nicht hinausging, sperrt die nächste fünf Minuten');
      await new Promise((r) => setTimeout(r, 0));
      if (askHouseStateOnOpen(house, founder, t + 2_000, taken)) throw new Error('eine angenommene Frage hält die Sperre beim Öffnen nicht');
      if (!askHouseStateOnReturn(house, founder, t + 2_000, taken)) throw new Error('wieder online fragt das offene Haus nicht sofort nach');
      await new Promise((r) => setTimeout(r, 0));
      if (askHouseStateOnReturn(house, founder, t + 2_000 + RETURN_ANSWER_WAIT_MS - 1, taken)) throw new Error('eine flackernde Leitung fragt noch einmal, während die angenommene Frage auf ihre Antwort wartet');
      // 5976: a taken ask whose answer never came frees the gap after the answer wait.
      const again = t + 2_000 + RETURN_ANSWER_WAIT_MS;
      if (!askHouseStateOnReturn(house, founder, again, taken)) throw new Error('eine angenommene Frage ohne Antwort sperrt die nächste Rückkehr-Frage');
      await new Promise((r) => setTimeout(r, 0));
      noteHouseStateArrived(house, again + 1);
      if (askHouseStateOnReturn(house, founder, again + RETURN_ANSWER_WAIT_MS + 1, taken)) throw new Error('eine beantwortete Frage hält die Rückkehr-Pause nicht');
      if (RETURN_ANSWER_WAIT_MS + 1 >= RETURN_ASK_GAP_MS) throw new Error('die Antwort-Wartezeit ist nicht kürzer als die Rückkehr-Pause');
      if (asked !== 4) throw new Error(`es wurde ${asked}-mal gefragt statt viermal`);
      // 6525dd: the stump of a join answer already lists its founder — it still counts as waiting for the first house state.
      // 6812: on the Testhaus founder's own device `founder` is this device, and an own house never waits — the stump needs a foreign founder.
      const foreign = founder === th.me ? (th.member ?? `pruef-gruender-${newNonce()}`) : founder;
      const stump = { id: `testlauf-stumpf-${newNonce()}`, founderId: foreign };
      if (!houseStateMissing(stump, th.me)) throw new Error('ein frisch beigetretenes Haus ohne Hausstand gilt als vollständig');
      if (houseStateMissing({ ...stump, founderId: th.me }, th.me)) throw new Error('das eigene Haus wartet auf einen Hausstand');
      noteHouseStateArrived(stump.id);
      if (houseStateMissing(stump, th.me)) throw new Error('ein angekommener Hausstand beendet das Warten nicht');
    });
  },
});
