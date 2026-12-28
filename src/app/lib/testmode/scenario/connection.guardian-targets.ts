import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { checkGuardianTargets, checkStrangerTargets, WHOAMI_BRAKE_WAIT_MS } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER, virtualWorld } from '@/app/lib/testmode/scenario-shared';

/*
 * 2955iz (CEO 2955iw/2955iz): the next three run the SERVER half of their
 * sections only — as scenario accounts no app runs as (virtual-accounts.ts),
 * so the shared roles stay untouched. Without a scenario, and so with the
 * days on dev: 4.9 (the child's own app filters its contact list), 4.47 (the
 * receiving app's gate drops a revoked contact) — both need an app running as
 * the child — and 4.59 (accepting on a locked screen; a test device runs with
 * its app open).
 */

/** 4.57: the server resolves the child's devices for its guardian, and for nobody else. */
export default scenarioOf({
  id: 'connection.guardian-targets',
  texts: {
    title: 'Geräte des Kindes für den Verwalter',
    steps: {
      world: 'Szenario-Konten anmelden',
      guardian: 'Verwalter bekommt das Gerät des Kindes',
      stranger: 'Fremder bekommt nichts',
    },
  },
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('guardian', () => checkGuardianTargets(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerTargets(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});
