import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { checkApprove, checkStrangerApprove, WHOAMI_BRAKE_WAIT_MS } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER, virtualWorld } from '@/app/lib/testmode/scenario-shared';

/** 4.26: the guardian's signed insert at the child is taken, nobody else's. */
export default scenarioOf({
  id: 'connection.guardian-approve',
  texts: {
    title: 'Kontakt beim Kind einfügen',
    steps: {
      world: 'Szenario-Konten anmelden',
      guardian: 'Verwalter fügt einen Kontakt ein',
      stranger: 'Fremder darf es nicht',
    },
  },
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('guardian', () => checkApprove(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerApprove(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});
