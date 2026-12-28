import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7170 (cards 6.11, 6.12): a booking template and an absence belong to the
 * person, on every own device (house-booking-devices-check.ts). This device
 * as a further device of a member of a made-up house; the day lies in the
 * past, so the template never travels. Nothing is sent.
 */
export default scenarioOf({
  id: 'house.booking-devices',
  texts: {
    title: 'Haus: Termine und Abwesenheiten auf jedem eigenen Gerät',
    steps: {
      maker: 'Eine Terminvorlage lässt sich auf jedem eigenen Gerät führen',
      both: 'Antworten zwei eigene Geräte zugleich, bleiben beide Buchungen',
      late: 'Eine verspätete Buchung bucht nach der Absage nicht noch einmal',
      member: 'Meine Buchung steht auf jedem eigenen Gerät und lässt sich dort absagen',
      absence: 'Eine Abwesenheit steht auf jedem eigenen Gerät dessen, der sie gemeldet hat',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const { checkBookingDevices } = await import('@/app/lib/testmode/house-booking-devices-check');
    for (const step of ['maker', 'both', 'late', 'member', 'absence'] as const) {
      await ctx.step(step, async () => checkBookingDevices(step, me.deviceId));
    }
  },
});
