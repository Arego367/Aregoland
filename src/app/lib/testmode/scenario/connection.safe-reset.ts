import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6660 (card 2 2.4.52): a child's reset to safe settings with stand-in
 * switches (safe-reset-check.ts) — this device's own stay as they are; the
 * real ones on a real child account are a person's check (P220).
 */
export default scenarioOf({
  id: 'connection.safe-reset',
  texts: {
    title: 'Kind: auf sichere Einstellungen zurücksetzen',
    steps: {
      place: 'Nur ein Kind ab 12 findet das Zurücksetzen unter „Kontakte“',
      cancel: 'Der Dialog sagt, was sich ändert, und „Abbrechen“ ändert nichts',
      reset: '„Ja, zurücksetzen“ schaltet Benachrichtigungen und alles von Unbekannten aus',
      offline: 'Ist der Server nicht erreichbar, steht das dabei',
      young: 'Unter 12 bleiben die Kontakt-Anfragen beim Verwalter',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/safe-reset-check');
    await ctx.step('place', () => check.safeResetPlace(ctx.signal));
    await ctx.step('cancel', () => check.safeResetCancel(ctx.signal));
    await ctx.step('reset', () => check.safeResetTap(ctx.signal, true));
    await ctx.step('offline', () => check.safeResetTap(ctx.signal, false));
    await ctx.step('young', () => check.safeResetYoung());
  },
});
