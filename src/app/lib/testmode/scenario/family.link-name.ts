import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { requiresTouchToSign } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 7105 (cards 2.5.3a, 2.5.3b): the guardian reads who asks to become his child
 * (child-link-name-check.ts). A made-up child asks this device, then this
 * device asks a made-up guardian; nobody confirms, nothing is linked.
 */
export default scenarioOf({
  id: 'family.link-name',
  texts: {
    title: 'Wer als Kind verknüpft werden will, steht mit Namen da',
    steps: {
      asked: 'Kommt eine Bitte ohne Namen, fragt dieses Gerät nach',
      named: 'Danach steht der Name an der Bitte',
      kept: 'Eine spätere Bitte ohne Namen nimmt ihn nicht weg',
      shut: 'Lässt sich der Name nicht öffnen, hört das Nachfragen auf',
      told: 'Den eigenen Namen erfährt nur der Verwalter, dessen Code eingegeben wurde',
      second: 'Der vorhandene Verwalter liest, wer der zweite werden soll',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    await whenCards();
    const { identity } = getTestBridge();
    const { linkNameRun } = await import('@/app/lib/testmode/child-link-name-check');
    const run = await linkNameRun(identity, VIRTUAL_SERVER, ctx.signal);
    try {
      for (const step of ['asked', 'named', 'kept', 'shut'] as const) await ctx.step(step, () => run[step]());
      const why = requiresTouchToSign(identity) ? 'the key asks for a touch: this device signs no request by itself' : null;
      for (const step of ['told', 'second'] as const) { if (why) ctx.skip(step, why); else await ctx.step(step, () => run[step]()); }
    } finally {
      run.end();
    }
  },
});
