import { acceptPendingShareResult, gateIncomingShare, removePendingShare, shareIdOf } from '@/app/lib/share-consent';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadDayLayout, updateDayLayout } from '@/app/lib/day-layout';
import { isShoppingListShown, setShoppingListShown } from '@/app/lib/shopping-list-place';
import { isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { mergeShoppingMembers, mergeBought, isShoppingSenderMember, applyReceivedShoppingList, loadShoppingItems, loadShoppingMembers } from '@/app/lib/shopping-list';
import { wireName } from '@/app/lib/shareable-name';

/**
 * 4020 (card 5 5.62, 5.75): the shopping list's household side runs in the
 * core's cards module — two rosters merge per device (the newer entry wins, a
 * leave stays a leave), two people's „gekauft" ticks both stay, a stranger's
 * list is refused and a packet out of shape changes nothing. Example rosters
 * only: nothing is saved, nothing leaves the device.
 * 4477aau: a made-up empty share is accepted while the list is hidden — it
 * stands under „Listen" again; the setting is put back afterwards.
 * 7077: `joined` — the entries a person had before go to the household with
 * their „Annehmen"; `child` — so do a child's when the guardian's list came in
 * without a tap; `passed` (7077k) — a member's change goes on to those who are
 * no contacts of theirs (shopping-joined-check.ts).
 */
export default scenarioOf({
  id: 'calendar.shopping-household',
  texts: {
    title: 'Einkaufsliste im Haushalt',
    steps: {
      roster: 'Zwei Mitgliederlisten werden zusammengeführt, ein Austritt bleibt',
      ticks: 'Zwei „Gekauft“-Haken bleiben beide stehen',
      stranger: 'Eine Liste von Fremden wird abgelehnt',
      refused: 'Ein kaputtes Paket ändert nichts',
      accepted: 'Eine ausgeblendete Einkaufsliste steht nach „Annehmen“ wieder unter „Listen“',
      joined: 'Wer eine Einkaufsliste annimmt, dessen frühere Einträge gehen sofort an den ganzen Haushalt',
      child: 'Auch die früheren Einträge eines Kindes, das der Verwalter dazunimmt, gehen einmal an den Haushalt',
      passed: 'Neues von jemandem geht sofort weiter an Mitglieder, die nicht Kontakt dieser Person sind',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const name = (n: string) => wireName(n);
    await ctx.step('roster', async () => {
      const mine = [
        { deviceId: 'testlauf-a', name: name('A'), updatedAt: '2026-11-02T10:00:00.000Z' },
        { deviceId: 'testlauf-b', name: name('B'), updatedAt: '2026-11-02T10:00:00.000Z' },
      ];
      const theirs = [
        { deviceId: 'testlauf-b', name: name('B'), updatedAt: '2026-11-02T11:00:00.000Z', removed: true },
        { deviceId: 'testlauf-a', name: name('A'), updatedAt: '2026-11-02T09:00:00.000Z', removed: true },
      ];
      const got = mergeShoppingMembers(mine, theirs).map((m) => `${m.deviceId}:${m.removed ? 'left' : 'in'}`).join();
      if (got !== 'testlauf-a:in,testlauf-b:left') throw new Error(`the merged roster is ${got}`);
    });
    await ctx.step('ticks', async () => {
      const got = mergeBought(
        [{ deviceId: 'testlauf-a', name: name('A'), at: '2026-11-02T10:00:00.000Z', bought: true }],
        [{ deviceId: 'testlauf-b', name: name('B'), at: '2026-11-02T10:05:00.000Z', bought: true }],
      ).filter((b) => b.bought).map((b) => b.deviceId).sort().join();
      if (got !== 'testlauf-a,testlauf-b') throw new Error(`bought marks after the merge: ${got}`);
    });
    await ctx.step('stranger', async () => {
      const roster = [{ deviceId: 'testlauf-fremd', name: name('F'), updatedAt: '2026-11-02T10:00:00.000Z' }];
      if (isShoppingSenderMember('testlauf-fremd', roster)) throw new Error('a stranger counts as a household member');
    });
    await ctx.step('refused', async () => {
      const before = JSON.stringify([loadShoppingItems(), loadShoppingMembers()]);
      for (const packet of ['kein Paket', null, { items: 'x', members: 'y' }]) {
        if (applyReceivedShoppingList(packet)) throw new Error(`a packet out of shape was taken: ${JSON.stringify(packet)}`);
      }
      if (JSON.stringify([loadShoppingItems(), loadShoppingMembers()]) !== before) throw new Error('a refused packet changed the list');
    });
    await ctx.step('accepted', async () => {
      // An unproven account gets nothing parked (the gate drops it).
      if (isChildLocked()) return;
      const from = `testlauf-${newNonce()}`;
      const id = shareIdOf('shopping_list', from);
      const chosen = loadDayLayout().shoppingList;
      try {
        setShoppingListShown(false);
        const payload = { payload: { items: [], members: [] }, senderDeviceId: from, scope: null };
        const gate = gateIncomingShare({ kind: 'shopping_list', objectId: from, fromDeviceId: from, peerId: null, title: '', payload });
        if (gate !== 'held') throw new Error(`the made-up share was not parked: ${gate}`);
        if (isShoppingListShown()) throw new Error('the list came back before „Annehmen"');
        const answer = acceptPendingShareResult(id);
        if (answer !== 'accepted') throw new Error(`„Annehmen" came to ${answer}`);
        if (!isShoppingListShown()) throw new Error('the list stayed hidden after „Annehmen"');
      } finally {
        removePendingShare(id);
        updateDayLayout((l) => ({ ...l, shoppingList: chosen }));
      }
    });
    const { joinerEntriesGoOut, childEntriesGoOut, changesGoOnToNonContacts } = await import('@/app/lib/testmode/shopping-joined-check');
    await ctx.step('joined', async () => joinerEntriesGoOut(newNonce()));
    await ctx.step('child', async () => childEntriesGoOut(newNonce()));
    await ctx.step('passed', async () => changesGoOnToNonContacts(newNonce()));
  },
});
