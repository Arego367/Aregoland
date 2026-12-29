import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7167 (cards 6.9, 6.34, 6.34a, 6.68, 6.100, 10.14a): a right in a house is the person's, not
 * the one device's (house-own-devices-check.ts). This device as a further
 * device of a member of a made-up house: the rooms it leads, the rooms it may
 * enter, the house tasks given to it, whom a house task goes to and what a
 * device linked later gets of them, photos included. Nothing is sent.
 */
export default scenarioOf({
  id: 'house.own-devices',
  texts: {
    title: 'Haus: Rechte gelten auf jedem eigenen Gerät',
    steps: {
      rooms: '„Meine Räume“ zeigt auf jedem eigenen Gerät dieselben Räume',
      access: 'Ein eigener Raum ist auf jedem eigenen Gerät offen, ein fremder auf keinem',
      tasks: 'Eine Haus-Aufgabe für mich steht auch auf dem zweiten Gerät im Alltag',
      sent: 'Eine Haus-Aufgabe geht an jedes Gerät der anderen Mitglieder',
      linked: 'Ein später verknüpftes Gerät bekommt die Haus-Aufgaben samt Kommentaren',
      photos: 'Ein später verknüpftes Gerät holt die Fotos der Haus-Aufgaben von allein',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { checkOwnDevices } = await import('@/app/lib/testmode/house-own-devices-check');
    for (const step of ['rooms', 'access', 'tasks', 'sent', 'linked', 'photos'] as const) {
      await ctx.step(step, () => checkOwnDevices(step, me.deviceId, ctx.signal));
    }
  },
});
