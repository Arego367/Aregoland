import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6916 (card 0 0.48): the lists beside contacts and calendar keep what the
 * full key store refuses, and a permission on such a list never comes late
 * (full-store-rest-check.ts). `themes` — saved themes; `pictures` — pictures
 * waiting for Wi-Fi and which device holds one; `notices` — a house's new
 * address; `people` — learned keys and when a device was last seen. Two
 * entries each: refused they do not count, taken back one stays away and the
 * other counts once there is room: `consent` — the yes to a second guardian;
 * `devices` — an own device; `contact` — a contact's devices.
 * Made-up people and entries, nothing is sent, all of it goes again.
 */
export default scenarioOf({
  id: 'connection.full-store-rest',
  texts: {
    title: 'Weitere Listen – voller Speicher',
    steps: {
      themes: 'Gesicherte Designs bleiben',
      pictures: 'Wartende Bilder bleiben vorgemerkt',
      notices: 'Neue Adressen von Häusern bleiben',
      people: 'Gelernte Schlüssel bleiben',
      consent: 'Eine zurückgenommene Zustimmung gilt nicht',
      devices: 'Ein entferntes eigenes Gerät bleibt weg',
      contact: 'Ein entfernter Kontakt hat keine Geräte',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/full-store-rest-check');
    await ctx.step('themes', async () => check.themesKept());
    await ctx.step('pictures', async () => check.picturesKept());
    await ctx.step('notices', async () => check.noticesKept());
    await ctx.step('people', async () => check.peopleKept());
    await ctx.step('consent', async () => check.consentShut());
    await ctx.step('devices', async () => check.ownDevicesShut());
    await ctx.step('contact', async () => check.contactDevicesShut());
  },
});
