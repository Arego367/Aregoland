import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getGroupUnread, loadPersistedChats } from '@/app/lib/chats';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { isHiddenConversation } from '@/app/lib/identities/hidden-identities';
import { isKreisNewsArea, kreisNewsKeys, noteKreisNews, takeKreisNews } from '@/app/lib/kreis-news';
import { circleQueueLive, circleQueueLiveRooms } from '@/app/lib/circle-receipt-queues';

export default scenarioOf({
  id: 'connection.circle-core',
  texts: {
    title: 'Kreis: Zähler, „Neu“ und Warteschlangen',
    steps: {
      tile: 'Kreis-Kachel zählt die ungelesenen Gruppen',
      news: '„Neu“ merken und beim Öffnen abnehmen',
      queues: 'Wartende Kreis-Räume stimmen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    await ctx.step('tile', async () => {
      const shown = loadPersistedChats().reduce((sum, c) => (c.isGroup && !isHiddenConversation(c) ? sum + c.unreadCount : sum), 0);
      const tile = getGroupUnread();
      if (tile === null) throw new Error('the tile has no number although the cards module stands');
      if (tile !== shown) throw new Error(`the tile says ${tile}, the Kreis list holds ${shown} unread`);
    });
    await ctx.step('news', async () => {
      const key = `testlauf-${nonce}`;
      try {
        if (!isKreisNewsArea('moments') || isKreisNewsArea('testlauf')) throw new Error('the areas a „Neu" stands on are wrong');
        noteKreisNews(key, 'moments');
        const keys = kreisNewsKeys();
        if (keys[0] !== key) throw new Error(`the new place is not first: ${keys.slice(0, 3).join(', ') || 'nothing'}`);
        const taken = takeKreisNews(key);
        if (JSON.stringify(taken) !== '["moments"]') throw new Error(`opening it handed over ${JSON.stringify(taken)}`);
        if (kreisNewsKeys().includes(key)) throw new Error('the „Neu" stays after opening');
      } finally {
        if (kreisNewsKeys().includes(key)) takeKreisNews(key);
      }
    });
    await ctx.step('queues', async () => {
      const rooms = circleQueueLiveRooms();
      const dead = rooms.filter((r) => !circleQueueLive(r));
      if (dead.length) throw new Error(`named as waiting but not live: ${dead.join(', ')}`);
      if (circleQueueLive(`testlauf-${nonce}:testlauf`)) throw new Error('a made-up room counts as waiting');
    });
  },
});
