import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { listEntriesNewToDevice, noteListUnseen, splitSyncRemovals } from '@/app/lib/space-list-deleted';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 6306 (card 6.50): a chat a guest lost sight of comes back when it is made
 * visible again. On this device: what an authoritative sync removed without
 * the sender naming it deleted is lost sight, not a deletion (it stays out of
 * the deletion record); the lost-sight record lets the chat back once a sync
 * shows it again; a stale copy that still carries the chat does not bring it
 * back while the sight is lost.
 *
 * 6525: in the standing Testhaus (card 6.73) — the chats that stay are the
 * Testhaus' own as this device holds them; the chat that goes out of sight
 * and the one deleted are „Prüf-…" ids that live only in this run. Nothing
 * is stored or sent. Between devices the chat made visible again runs in
 * checklist point P323.
 */
export default scenarioOf({
  id: 'house.list-sight-back',
  texts: {
    title: 'Haus: Chat wieder sichtbar für Gäste',
    steps: {
      split: 'Ein Chat, den der Gast nur nicht mehr sehen darf, gilt nicht als gelöscht; ein vom Gründer gelöschter schon',
      back: 'Wird der Chat wieder gezeigt, fällt der Vermerk „nicht sichtbar“ weg',
      stale: 'Eine alte Kopie bringt einen nicht mehr sichtbaren Chat nicht zurück',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.list-sight-back', ['split', 'back', 'stale']);
    if (!th) return;
    const { ctx, sp } = th;
    const stays = (sp.channels ?? []).map((c) => c.id);
    const nonce = newNonce();
    const unseenId = `pruef-unsichtbar-${nonce}`;
    const goneId = `pruef-weg-${nonce}`;
    await ctx.step('split', async () => {
      if (!stays.length) throw new Error('das Testhaus hält auf diesem Gerät keinen Chat');
      const removed = { channelIds: [unseenId, goneId], roomIds: [] as string[] };
      const named = { channelIds: [goneId], roomIds: [] as string[] };
      const { deleted, unseen } = splitSyncRemovals(removed, named);
      if (deleted.includes(unseenId)) throw new Error('ein nur nicht mehr sichtbarer Chat wurde als gelöscht vermerkt');
      if (!unseen.includes(unseenId)) throw new Error('ein nicht mehr sichtbarer Chat fehlt im Vermerk „nicht sichtbar“');
      if (!deleted.includes(goneId) || unseen.includes(goneId)) throw new Error('ein vom Gründer gelöschter Chat zählt nicht als gelöscht');
    });
    await ctx.step('back', async () => {
      const lost = noteListUnseen(undefined, [unseenId], stays);
      if (!lost?.includes(unseenId)) throw new Error('der Sichtverlust wurde nicht vermerkt');
      if (stays.some((id) => lost.includes(id))) throw new Error('ein gezeigter Chat des Testhauses wurde als nicht sichtbar vermerkt');
      const again = noteListUnseen(lost, [], [...stays, unseenId]);
      if (again?.includes(unseenId)) throw new Error('ein wieder gezeigter Chat bleibt als nicht sichtbar vermerkt');
    });
    await ctx.step('stale', async () => {
      const held = stays.map((id) => ({ id }));
      const incoming = [...held, { id: unseenId }];
      const stale = listEntriesNewToDevice({ localChannels: held, localRooms: [], incomingChannels: incoming, incomingRooms: [], deleted: new Set([unseenId]) });
      if (stale.channels.some(c => c.id === unseenId)) throw new Error('eine alte Kopie bringt einen nicht mehr sichtbaren Chat zurück');
      const fresh = listEntriesNewToDevice({ localChannels: held, localRooms: [], incomingChannels: incoming, incomingRooms: [], deleted: new Set() });
      if (!fresh.channels.some(c => c.id === unseenId)) throw new Error('ein neuer sichtbarer Chat kommt nicht an');
    });
  },
});
