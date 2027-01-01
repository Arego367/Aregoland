import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/** 4476ie (card 11 11.72, 11.75): child and guardian at the native app, asked as its Kotlin side asks (native-children-check.ts). */
export default scenarioOf({
  id: 'family.native-children',
  texts: {
    title: 'Native: Kind und Verwalter erkennen sich',
    steps: {
      status: 'Nur ein verankerter Verwalter wird übernommen',
      children: 'Die Kinder des Servers stehen da, ihre Geräte sind gemerkt',
      round: 'Von zwei Ständen, wer das Kind verwaltet, gilt der neuere',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/native-children-check');
    await ctx.step('status', async () => check.signInStatus());
    await ctx.step('children', async () => check.linkedChildren());
    await ctx.step('round', async () => check.familyRound());
  },
});
