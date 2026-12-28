import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7102 (cards 6.74, 10.7): a delete request of a house, its reason and its
 * answer are only for those whose decision counts and the person who asked,
 * all devices of each (house-delete-readers-check.ts, a made-up house, nothing
 * leaves the device). `sent`: whom request and answer would go to. `snapshot`:
 * what a member who asks for the index would get. `kept`: a device it does not
 * concern keeps nothing an older app sends it; decider and asker do. `old`:
 * what lies here from before goes, without a note — a later decider gets it.
 */
export default scenarioOf({
  id: 'house.delete-readers',
  texts: {
    title: 'Haus-Wolke: Lösch-Anfragen nur an Beteiligte',
    steps: {
      sent: 'Anfrage und Antwort gehen nur an Entscheider und die Person, die gefragt hat',
      snapshot: 'Auch ein Nachholen bringt sie keinem Unbeteiligten',
      kept: 'Ein unbeteiligtes Gerät behält nichts davon, auch von einer älteren App',
      old: 'Alte Einträge gehen, wer später entscheiden darf, bekommt sie wieder',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-delete-readers-check');
    const p = check.readersOpen(me.deviceId);
    try {
      await ctx.step('sent', async () => check.sentToReaders(p));
      await ctx.step('snapshot', async () => check.snapshotForReaders(p));
      await ctx.step('kept', async () => check.keptByReaders(p));
      await ctx.step('old', async () => check.oldGoes(p));
    } finally {
      p.done();
    }
  },
});
