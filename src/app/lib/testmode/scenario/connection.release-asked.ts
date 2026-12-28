import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { linkedScriptChild, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660: somebody asked the child first, the guardian says yes under „Familie &
 * Kinder". `asked` — the request lies with the guardian; `answered` — the
 * child's app answers with its pairing and sends no request of its own (4:P77);
 * `gone` — taken back. One release of the guardian's five an hour.
 */
export default scenarioOf({
  id: 'connection.release-asked',
  onOrder: true,
  timeoutMs: 8 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    await whenCards();
    const { identity } = getTestBridge();
    const child = await ctx.step('linked', linkedScriptChild);
    const { releaseAnswerRun } = await import('@/app/lib/testmode/release-answer-check');
    const run = await releaseAnswerRun(identity, VIRTUAL_SERVER, child, ctx.signal);
    try {
      await ctx.step('asked', () => run.asked());
      await ctx.step('answered', () => run.answered());
      await ctx.step('gone', () => run.gone());
    } finally {
      await run.end();
    }
  },
});
