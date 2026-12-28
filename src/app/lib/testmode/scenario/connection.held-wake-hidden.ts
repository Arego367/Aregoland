import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { wakePauseHoldUntil, wakeRhythmHold } from '@/app/lib/signal/push-wakeup';

/**
 * 6469 (card 2 2.4.10, card 4 4.92; diagnose #414): a chat occasion never
 * waits out a pause its last chat notice does not cover, and a catch-up
 * flushed as the page goes hidden never does either. Read on made-up series
 * through `wakePauseHoldUntil` and `wakeRhythmHold` (the 20 s, P341) — the
 * same decisions `wakeTarget` asks; nothing
 * is sent, no real series is touched. The hiding itself (the page frozen two
 * minutes after a held text) is the checklist's P341.
 */
export default scenarioOf({
  id: 'connection.held-wake-hidden',
  texts: {
    title: 'Eine neue Nachricht wartet keine Weckpause ab',
    steps: {
      'revoke-last': 'Eine Nachricht hinter einem stillen Weckruf klopft sofort, nicht erst nach der Pause',
      covered: 'Nur eine Nachricht, deren Hinweis für denselben Chat schon steht, wartet die Pause ab',
      'old-notice': 'Ein Hinweis, älter als 5 Minuten, deckt keine neue Nachricht mehr',
      flushed: 'Ein beim Verbergen der App losgeschickter Nachschlag wartet keine Pause ab',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const MIN = 60_000;
    const now = Date.now();
    // #414: a series running for days, in its 5-min pause, the last knock 49 s ago.
    const days = { firstAt: now - 112 * 60 * MIN, lastAt: now - 49_000, paused: 400 };
    await ctx.step('revoke-last', async () => {
      if (wakePauseHoldUntil(days, 'revoke', null, now) === 0) throw new Error('a silent knock inside the pause was not held — the pause no longer holds');
      if (wakePauseHoldUntil(days, 'message', ['room-a'], now) !== 0) throw new Error('a text behind a revoke knock waits out the pause (#414)');
      // P341, 23.12.: the revoke 7 s ago, the last text notice 7 min old, same chat.
      const knocked = { lastAnyAt: now - 7_000, lastSoundAt: now - 7 * MIN, lastChatKind: 'message' as const, lastChats: ['room-a'], lastChatAt: now - 7 * MIN };
      if (wakeRhythmHold(knocked, 'message', ['room-a'], now).until !== 0) throw new Error('a text 7 s behind a revoke knock is swallowed or waits (P341)');
      const calendar = wakeRhythmHold(knocked, 'calendar', null, now);
      if (calendar.until === 0 || !calendar.keep) throw new Error('an appointment behind a revoke knock is not kept for the end of the 20 s');
    });
    await ctx.step('covered', async () => {
      const told = { ...days, lastChatKind: 'message' as const, lastChats: ['room-a'], lastChatAt: now - 49_000 };
      if (wakePauseHoldUntil(told, 'message', ['room-a'], now) === 0) throw new Error('a text whose notice stands since 49 s knocks into the pause');
      if (wakePauseHoldUntil(told, 'message', ['room-b'], now) !== 0) throw new Error('a text for another chat waits out the pause');
      if (wakePauseHoldUntil(told, 'file', ['room-a'], now) !== 0) throw new Error('a file behind a text notice waits out the pause');
      const fresh = { lastAnyAt: now - 7_000, lastSoundAt: now - 7_000, lastChatKind: 'message' as const, lastChats: ['room-a'], lastChatAt: now - 7_000 };
      const same = wakeRhythmHold(fresh, 'message', ['room-a'], now);
      if (same.until === 0 || same.keep) throw new Error('a second text 7 s after the notice for its chat knocks again');
      const other = wakeRhythmHold(fresh, 'message', ['room-b'], now);
      if (other.until === 0 || !other.keep) throw new Error('a text for another chat 7 s after a notice is not kept for the end of the 20 s');
    });
    await ctx.step('old-notice', async () => {
      const old = { ...days, lastChatKind: 'message' as const, lastChats: ['room-a'], lastChatAt: now - 6 * MIN };
      if (wakePauseHoldUntil(old, 'message', ['room-a'], now) !== 0) throw new Error('a text behind a notice 6 min old waits out the pause');
    });
    await ctx.step('flushed', async () => {
      if (wakePauseHoldUntil(days, 'space', null, now, true) !== 0) throw new Error('a catch-up flushed at hiding waits out the pause');
      const busy = { lastAnyAt: now - 7_000, lastSoundAt: now - 7_000 };
      if (wakeRhythmHold(busy, 'space', null, now, true).until !== 0) throw new Error('a catch-up flushed at hiding waits for the 20 s');
    });
  },
});
