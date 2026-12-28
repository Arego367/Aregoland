import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { newNonce } from '@/app/lib/testmode/peer';
import { addItemToList, buildExampleFilters, buildForLaterList, isSeen, listFilters, listLists, markSeen, removeFilter, removeItemFromList, removeList, saveFilter, saveList, unmarkSeen } from '@/app/lib/world-storage';
import { accountWorldFskCap, createContentSource, effectiveFskCap } from '@/app/lib/world-content-source';
import { VIRTUAL_SERVER, storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 3748e (card 7): the world as this device's core keeps it (cards module,
 * 0.134.5). A filter of its own is saved and reads back, its stricter age
 * override lowers the ceiling and never lifts it; the show search and the feed
 * hand nothing above the device's ceiling; a list of its own takes an item and
 * gives it back; an item is marked seen and unmarked. Everything it writes is
 * gone at the end — it is written on this device only and sent to no other.
 *
 * 3912: the feed's items are lazy chunks, the scenario's one fetch; on a
 * device whose HTTP line stood still the ceiling step timed out naming
 * nothing. It names itself after {@link WORLD_FEED_WAIT_MS} together with a
 * plain health GET, as the privacy page does.
 */
const WORLD_FEED_WAIT_MS = 15_000;

export default scenarioOf({
  id: 'connection.world',
  texts: {
    title: 'Welt: Filter, Altersgrenze, Liste, gesehen',
    steps: {
      filter: 'Eigenen Filter speichern und wieder lesen',
      override: 'Filter-Altersstufe macht nur strenger',
      ceiling: 'Sendungssuche und Feed bleiben unter der Altersgrenze',
      list: 'Inhalt in eigene Liste legen und wieder herausnehmen',
      seen: 'Inhalt als gesehen markieren und zurücknehmen',
      remove: 'Liste und Filter wieder löschen',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const filterId = `world-test-filter-${nonce}`;
    const listId = `world-test-list-${nonce}`;
    const itemId = `world-test-item-${nonce}`;
    const at = new Date().toISOString();
    const base = buildExampleFilters()[0];
    try {
      await ctx.step('filter', async () => {
        const saved = saveFilter({ ...base, id: filterId, name: `Testlauf ${nonce}`, broadcasters: [], categories: [], shows: [], hideKeywords: [], contentTypes: [], fskOverride: undefined, createdAt: at, updatedAt: at });
        if (!saved) throw storeNotSaved('der Welt-Filter', 'aregoland_world_filters');
        const found = listFilters().find((f) => f.id === filterId);
        if (!found || found.name !== `Testlauf ${nonce}`) throw new Error('the filter does not read back');
      });
      const cap = accountWorldFskCap();
      await ctx.step('override', async () => {
        const own = listFilters().find((f) => f.id === filterId);
        if (!own) throw new Error('the filter is gone');
        if (effectiveFskCap(own) !== cap) throw new Error(`without override ${effectiveFskCap(own)}, the device's ceiling is ${cap}`);
        const stricter = effectiveFskCap({ ...own, fskOverride: 0 });
        if (stricter !== Math.min(cap, 0)) throw new Error(`override 0 gives ${stricter}`);
        const looser = effectiveFskCap({ ...own, fskOverride: 18 });
        if (looser !== cap) throw new Error(`override 18 lifted the ceiling ${cap} to ${looser}`);
      });
      await ctx.step('ceiling', async () => {
        const own = listFilters().find((f) => f.id === filterId);
        if (!own) throw new Error('the filter is gone');
        const src = createContentSource(own.source);
        const above = src.listShows().filter((sh) => !(sh.fsk <= cap)).map((sh) => sh.name);
        if (above.length > 0) throw new Error(`the show search offers above ${cap}: ${above.join(', ')}`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void httpProbe(VIRTUAL_SERVER).then((probe) => reject(new Error(`die Welt-Inhalte luden nicht (${WORLD_FEED_WAIT_MS / 1000} s gewartet); ${probe}`)));
          }, WORLD_FEED_WAIT_MS);
        });
        let feed: Awaited<ReturnType<typeof src.fetchFeed>>;
        try {
          feed = await Promise.race([src.fetchFeed(own), late]);
        } finally {
          clearTimeout(timer);
        }
        const over = feed.filter((it) => !(it.fsk <= cap)).map((it) => it.id);
        if (over.length > 0) throw new Error(`the feed hands above ${cap}: ${over.join(', ')}`);
      });
      await ctx.step('list', async () => {
        const made = saveList({ ...buildForLaterList(), builtin: undefined, id: listId, name: `Testlauf ${nonce}`, itemIds: [], itemAddedAt: {}, itemRemovedAt: {}, createdAt: at, updatedAt: at });
        if (!made) throw storeNotSaved('die Welt-Liste', 'aregoland_world_lists');
        if (!addItemToList(listId, itemId)) throw new Error('the item was not taken');
        if (!listLists().find((l) => l.id === listId)?.itemIds.includes(itemId)) throw new Error('the item does not read back in the list');
        if (!removeItemFromList(listId, itemId)) throw new Error('the item was not given back');
        if (listLists().find((l) => l.id === listId)?.itemIds.includes(itemId)) throw new Error('the item is still in the list');
      });
      await ctx.step('seen', async () => {
        if (!markSeen(itemId) || !isSeen(itemId)) throw new Error('the item is not marked seen');
        if (!unmarkSeen(itemId) || isSeen(itemId)) throw new Error('the item is still marked seen');
      });
      await ctx.step('remove', async () => {
        removeList(listId);
        removeFilter(filterId);
        if (listLists().some((l) => l.id === listId)) throw new Error('the list is still there');
        if (listFilters().some((f) => f.id === filterId)) throw new Error('the filter is still there');
      });
    } finally {
      if (isSeen(itemId)) unmarkSeen(itemId);
      if (listLists().some((l) => l.id === listId)) removeList(listId);
      if (listFilters().some((f) => f.id === filterId)) removeFilter(filterId);
    }
  },
});
