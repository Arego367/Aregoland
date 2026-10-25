import { test, expect } from '@playwright/test';

/**
 * 3830c: the test-device scenario `connection.circle-core` (card 11) runs green
 * in a real page — with a group chat holding unread messages, the tile counts
 * them; a „Neu" is noted and taken; the circle queues answer — and the Kreis
 * news record is the same after it as before.
 */
test('circle core: green on the app, and the Kreis news come back as they were', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const news = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    return (await import('/src/app/lib/kreis-news.ts')).loadKreisNews();
  });
  await page.evaluate(async () => {
    const { savePersistedChat, incrementChatUnread } = await import('/src/app/lib/chats.ts');
    savePersistedChat({ id: 'group-3830c', name: 'Zählprobe', avatarUrl: '', isGroup: true, lastMessage: 'Hallo', roomId: 'group-3830c', time: '10:00', sortKey: Date.now(), unreadCount: 0 });
    for (let i = 0; i < 2; i++) incrementChatUnread('group-3830c');
  });
  const before = await news();
  const result = await page.evaluate(async () => {
    const { getGroupUnread } = await import('/src/app/lib/chats.ts');
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.circle-core');
    if (!s) return 'missing';
    if (getGroupUnread() !== 2) return `tile ${getGroupUnread()} before the run`;
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await news()).toEqual(before);
});
