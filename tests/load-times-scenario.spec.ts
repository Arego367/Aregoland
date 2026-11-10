import { test, expect } from '@playwright/test';

/**
 * 4433t: the on-order scenario `connection.load-times` (card 0.136) in a real
 * page, with a stand-in for App's screens: `open` renders the screen the way
 * App does (`noteScreenRender`) and stands it a moment later
 * (`noteScreenStanding`, as ScreenStanding.tsx does after two frames).
 * Holds: the start's figures (paint/vault/core/usable), two rounds of
 * Menschen, Kreis, the chat with the longest history and Spaces, each with
 * its way back; the longest chat is the one opened; a screen that never
 * stands turns the round red and is null; without a test host it says so.
 * Mutant (`tests/mutants/tests/load-times-scenario.spec.ts.patch`): the
 * scenario opens the first chat instead of the longest → red.
 */
test('load times: two rounds with the longest chat, figures, a screen that never stands', async ({ page }) => {
  test.setTimeout(120_000); // the red run waits the scenario's 30 s for the screen that never stands
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const r = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const lt = await import('/src/app/lib/load-times.ts');
    const nav = await import('/src/app/lib/testmode/navigator.ts');
    const chats = await import('/src/app/lib/chats.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.load-times');
    if (!s) return { missing: true };
    // Three chats, one long.
    const msg = (i: number) => ({ id: `m${i}`, text: `n${i}`, sender: 'them', timestamp: '10:00', at: 1_700_000_000_000 + i, status: 'read', type: 'text' });
    // The long chat in the middle — by any order of the list (saved, sort key), it is never the first.
    chats.savePersistedChat({ id: 'short', name: 'Kurz', avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 3, unreadCount: 0, roomId: 'AC-A:AC-S' } as never);
    chats.savePersistedChat({ id: 'long', name: 'Lang', avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 2, unreadCount: 0, roomId: 'AC-A:AC-L' } as never);
    chats.savePersistedChat({ id: 'short2', name: 'Kurz 2', avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 1, unreadCount: 0, roomId: 'AC-A:AC-T' } as never);
    chats.saveHistory('AC-A:AC-S', [msg(1), msg(2)] as never);
    chats.saveHistory('AC-A:AC-T', [msg(1)] as never);
    chats.saveHistory('AC-A:AC-L', Array.from({ length: 30 }, (_, i) => msg(i)) as never);

    const opened: string[] = [];
    const run = async (never: string | null) => {
      lt.resetLoadTimesForTest();
      lt.markBoot('vault', 200);
      lt.markBoot('core', 400);
      lt.finishBoot(() => {}, 900);
      lt.noteScreenRender('dashboard');
      const show = (screen: string) => {
        lt.noteScreenRender(screen);
        if (screen !== never) setTimeout(() => lt.noteScreenStanding(screen), 20);
      };
      nav.setTestNavigator({
        open: (screen) => { opened.push(screen); show(screen); },
        openChat: (id) => { opened.push(`chat:${id}`); show('chatConversation'); return true; },
      });
      const figures: Record<string, number | null> = {};
      let failed: string | null = null;
      const ctl = new AbortController();
      try {
        await s.run({
          role: 'test', signal: ctl.signal,
          step: async (name, fn) => { try { return await fn(); } catch (e) { failed = `${name}: ${(e as Error).message}`; throw e; } },
          figures: (m) => Object.assign(figures, m),
        });
      } catch { /* failed holds it */ }
      nav.setTestNavigator(null);
      return { figures, failed };
    };
    const green = await run(null);
    const greenOpened = [...opened];
    opened.length = 0;
    const red = await run('kreis');
    nav.setTestNavigator(null);
    let noHost: string | null = null;
    try { await s.run({ role: 'test', signal: new AbortController().signal, step: async (_n, fn) => fn() }); } catch (e) { noHost = (e as Error).message; }
    return { green, greenOpened, red, noHost, onOrder: s.onOrder === true };
  });
  expect(r).not.toHaveProperty('missing');
  const { green, greenOpened, red, noHost, onOrder } = r as never as {
    green: { figures: Record<string, number | null>; failed: string | null };
    greenOpened: string[];
    red: { figures: Record<string, number | null>; failed: string | null };
    noHost: string | null;
    onOrder: boolean;
  };
  expect(onOrder).toBe(true);
  expect(green.failed).toBeNull();
  expect(green.figures.vault).toBe(200);
  expect(green.figures.core).toBe(400);
  expect(green.figures.usable).toBe(900);
  expect(green.figures.chatMessages).toBe(30);
  for (const k of ['menschen', 'kreis', 'chat', 'spaces']) {
    for (const round of [1, 2]) {
      expect(typeof green.figures[`${k}${round}`], `${k}${round}`).toBe('number');
      expect(typeof green.figures[`back${k}${round}`], `back${k}${round}`).toBe('number');
    }
  }
  expect(greenOpened.filter((x) => x.startsWith('chat:'))).toEqual(['chat:long', 'chat:long']);
  expect(greenOpened.slice(0, 3)).toEqual(['dashboard', 'menschen', 'dashboard']);
  expect(red.failed).toMatch(/^round1: .*kreis1/);
  expect(red.figures.kreis1).toBeNull();
  expect(typeof red.figures.menschen1).toBe('number');
  expect(noHost).toMatch(/kein Test-Wirt/);
});
