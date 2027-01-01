import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7260 (card 4 4.49, 4.89): „Nur lokal löschen" of a chat holds on the device
 * where it was done (cleared-here-check.ts) — against an own device or the Nest
 * that hands the messages back, and against a late copy from the contact. The
 * other own devices are told only of what nobody has yet. Linking a real second
 * device is the checklist's.
 */
export default scenarioOf({
  id: 'chat.cleared-here',
  texts: {
    title: 'Nur lokal gelöscht bleibt auf diesem Gerät gelöscht',
    steps: {
      returned: 'Text, Datei, Sprachnachricht und Anruf kommen von keinem eigenen Gerät zurück',
      later: 'Neue Nachrichten und ein vom Kontakt geholter Verlauf stehen im Chat',
      untold: 'Die anderen eigenen Geräte behalten ihren Verlauf',
      undelivered: 'Was noch niemand hatte, verschwindet auf allen eigenen Geräten',
      waiting: 'Ein neu verbundenes Gerät bekommt den geleerten Chat nicht von hier',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { clearedHereRun } = await import('@/app/lib/testmode/cleared-here-check');
    const run = await clearedHereRun(newNonce());
    try {
      await ctx.step('returned', () => run.returned());
      await ctx.step('later', () => run.later());
      await ctx.step('untold', () => run.untold());
      await ctx.step('undelivered', () => run.undelivered());
      await ctx.step('waiting', () => run.waiting());
    } finally {
      run.done();
    }
  },
});
