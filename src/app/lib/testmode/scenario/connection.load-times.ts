import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadPersistedChats, loadHistory } from '@/app/lib/chats';
import { bootTimes, nextScreenTime } from '@/app/lib/load-times';
import { testNavigator, type TestScreen } from '@/app/lib/testmode/navigator';

/**
 * 4433t (card 0.136, cover 4433): the probe „Ladezeiten" on every test device
 * without a hand on it. On the tester's order — never in the round, it moves
 * the app's own screens:
 *   kz-host action app dev-testauftrag <rolle> connection.load-times
 * It reads this page's start (paint, vault, core, usable — the last start of
 * the test app or its reload) and then, twice, opens Menschen, Kreis, the chat
 * with the longest history and Spaces the way a tap does, each followed by the
 * start screen, and takes each opening time as the probe writes it. Green when
 * every screen stood; the numbers travel as the result's figures (`metrics`,
 * read at CC's `/api/testgeraete/ladezeiten`). A screen that did not stand in
 * 30 s is null and named in the step that failed.
 */
const LOAD_TIMES_SCREEN_WAIT_MS = 30_000;

const LOAD_TIMES_SCREENS = [
  { key: 'menschen', screen: 'menschen' },
  { key: 'kreis', screen: 'kreis' },
  { key: 'chat', screen: 'chatConversation' },
  { key: 'spaces', screen: 'spaces' },
] as const;

function longestChatId(): string | null {
  let best: { id: string; n: number } | null = null;
  for (const c of loadPersistedChats()) {
    const n = loadHistory(c.roomId).length;
    if (!best || n > best.n) best = { id: c.id, n };
  }
  return best && best.n > 0 ? best.id : null;
}

export default scenarioOf({
  id: 'connection.load-times',
  texts: {
    title: 'Ladezeiten: Start und Bildschirme',
    steps: {
      start: 'Der Start dieser Seite ist gemessen',
      round1: 'Erste Runde: Menschen, Kreis, Chat, Häuser',
      round2: 'Zweite Runde: dieselben Bildschirme noch einmal',
    },
  },
  onOrder: true,
  timeoutMs: 6 * 60_000,
  async run(ctx) {
    const nav = testNavigator();
    if (!nav) throw new Error('kein Test-Wirt: die App reicht ihre Bildschirme nicht herein');
    await ctx.step('start', async () => {
      const b = bootTimes();
      ctx.figures?.({ paint: b.paint, vault: b.vault, core: b.core, usable: b.usable });
      if (b.usable === null) throw new Error('der Start ist auf dieser Seite nicht gemessen');
    });
    const chatId = longestChatId();
    ctx.figures?.({ chatMessages: chatId ? loadHistory(loadPersistedChats().find((c) => c.id === chatId)!.roomId).length : null });
    // From the start screen: a screen asked for while it already stands would never be written.
    const home = nextScreenTime('dashboard', 5_000);
    nav.open('dashboard');
    await home;
    const missing: string[] = [];
    for (const round of [1, 2] as const) {
      await ctx.step(`round${round}`, async () => {
        for (const { key, screen } of LOAD_TIMES_SCREENS) {
          if (ctx.signal.aborted) throw new Error('abgebrochen');
          const took = nextScreenTime(screen, LOAD_TIMES_SCREEN_WAIT_MS);
          if (key === 'chat') {
            if (!chatId || !nav.openChat(chatId)) { ctx.figures?.({ [`${key}${round}`]: null }); continue; }
          } else {
            nav.open(screen as TestScreen);
          }
          const ms = await took;
          ctx.figures?.({ [`${key}${round}`]: ms === null ? null : Math.round(ms) });
          if (ms === null) missing.push(`${key}${round}`);
          const back = nextScreenTime('dashboard', LOAD_TIMES_SCREEN_WAIT_MS);
          nav.open('dashboard');
          const backMs = await back;
          ctx.figures?.({ [`back${key}${round}`]: backMs === null ? null : Math.round(backMs) });
        }
        if (missing.length) throw new Error(`nicht in ${LOAD_TIMES_SCREEN_WAIT_MS / 1000} s gestanden: ${missing.join(', ')}`);
      });
    }
  },
});
