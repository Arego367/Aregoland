import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified, isChildLocked } from '@/app/lib/child-lock';
import { requiresTouchToSign } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 7101 (card 4.36): sent while the receiver's app is closed, there after opening
 * (closed-receiver-check.ts). `closed` — only the receiver's house line stands,
 * the jobs stay; `frozen` — an inbox line nobody answers on, the jobs stay;
 * `opened` — both arrive and end; `answers` — this app confirms what it got.
 */
export default scenarioOf({
  id: 'connection.closed-receiver',
  texts: {
    title: 'Anfrage und Empfehlung an jemanden, dessen App zu ist',
    steps: {
      closed: 'Startet die App des Empfängers erst, bleiben Anfrage und Empfehlung in Zustellung',
      frozen: 'Antwortet seine App nicht, bleiben beide in Zustellung',
      opened: 'Läuft seine App, kommen beide an',
      answers: 'Diese App bestätigt eine Anfrage, die bei ihr ankommt',
    },
  },
  timeoutMs: 420_000,
  async run(ctx) {
    await whenCards();
    const { identity, manager } = getTestBridge();
    const why = isChildLocked() ? 'the account is locked: it asks and recommends nobody by itself'
      : isAccountUnverified() ? 'level 0 without proof meets the wall'
        : requiresTouchToSign(identity) ? 'the key asks for a touch: nothing goes out again by itself' : null;
    if (why) { for (const s of ['closed', 'frozen', 'opened', 'answers']) ctx.skip(s, why); return; }
    const { closedReceiverRun } = await import('@/app/lib/testmode/closed-receiver-check');
    let run: Awaited<ReturnType<typeof closedReceiverRun>> | null = null;
    try {
      await ctx.step('closed', async () => {
        run = await closedReceiverRun(identity, manager, VIRTUAL_SERVER, ctx.signal);
        await run.closed();
      });
      const r = run!;
      await ctx.step('frozen', () => r.frozen());
      await ctx.step('opened', () => r.opened());
      await ctx.step('answers', () => r.answers());
    } finally {
      (run as Awaited<ReturnType<typeof closedReceiverRun>> | null)?.end();
    }
  },
});
