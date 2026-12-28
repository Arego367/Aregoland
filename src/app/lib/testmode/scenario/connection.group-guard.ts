import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6785 (card 4.80): who may write into a group (group-guard-check.ts) — made-up
 * messages handed to the app's own receive handler. `member` — a member's
 * message is confirmed; `removed` — somebody taken out writes nothing more;
 * `posing` — a sender naming another device than its line's; `unknown` — no
 * group comes into being through somebody its own list lacks.
 */
export default scenarioOf({
  id: 'connection.group-guard',
  texts: {
    title: 'Gruppen-Chat: nur wer dazugehört, schreibt hinein',
    steps: {
      member: 'Die Nachricht eines Mitglieds wird angenommen',
      removed: 'Wer aus der Gruppe entfernt wurde, schreibt nichts mehr hinein',
      posing: 'Wer sich als jemand anderes ausgibt, wird abgewiesen',
      unknown: 'Eine unbekannte Gruppe entsteht nicht durch einen Fremden',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const { identity, manager } = getTestBridge();
    const { groupGuardRun } = await import('@/app/lib/testmode/group-guard-check');
    const run = await groupGuardRun(identity, manager);
    try {
      await ctx.step('member', () => run.member());
      await ctx.step('removed', () => run.removed());
      await ctx.step('posing', () => run.posing());
      await ctx.step('unknown', () => run.unknown());
    } finally {
      run.end();
    }
  },
});
