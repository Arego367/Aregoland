import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { BEST_PRICE_PLAN, DEFAULT_PRICE_PLAN, PRICE_PLANS, centsPerMonth, discountPercent, formatEuro } from '@/app/lib/money-prices';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 3527 (card 9.9): the price view in Geld — what the tiles show is derived
 * from the price constants, and the buy button names the chosen plan in this
 * device's language and number format. Example only: nothing is bought,
 * nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.money-prices',
  texts: {
    title: 'Geld: Preis-Ansicht',
    steps: {
      plans: 'Kacheln aus den Preisen',
      button: 'Kaufen-Knopf nennt die Wahl',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('plans', async () => {
      // 3642v: card 9 lives in the core's cards module (card 0.134.5).
      await whenCards();
      const shown = PRICE_PLANS.map((p) => `${p.months}:${formatEuro(p.cents)}:${formatEuro(centsPerMonth(p))}:${discountPercent(p)}`).join(' ');
      if (shown.replace(/[\u00a0\u202f]/g, ' ') !== '1:1,00 €:1,00 €:0 6:4,50 €:0,75 €:25 12:8,00 €:0,67 €:33') throw new Error(`tiles: ${shown}`);
      if (BEST_PRICE_PLAN !== '12' || DEFAULT_PRICE_PLAN !== '12') throw new Error(`best ${BEST_PRICE_PLAN}, default ${DEFAULT_PRICE_PLAN}`);
    });
    await ctx.step('button', async () => {
      const plan = PRICE_PLANS.find((p) => p.id === DEFAULT_PRICE_PLAN)!;
      const label = i18n.t('money.pricesBuy', { price: formatEuro(plan.cents), period: i18n.t('money.pricesMonths', { count: plan.months }) });
      if (label.startsWith('money.') || !label.includes(formatEuro(plan.cents)) || !label.includes('12')) throw new Error(`buy button: ${label}`);
    });
  },
});
