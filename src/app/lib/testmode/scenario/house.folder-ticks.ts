import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7106 (cards 6 6.74, 10 10.7): the folder of a room offers a plain member
 * what its tick there allows, on the real „Wolke" tab of a made-up house
 * (house-folder-ticks-check.ts; nothing leaves the device).
 * `none`: only the download. `delete`: with „löschen" alone the trash, there
 * and back, and no change. `upload`: with „hochladen" alone every change and
 * no delete, an old tag and an old version stay. `mark`: every receiver takes
 * the signed deletion mark and its taking back, a device without the file too,
 * and refuses any other change under „löschen".
 */
export default scenarioOf({
  id: 'house.folder-ticks',
  texts: {
    title: 'Haus-Wolke: Im Ordner eines Raums gilt das Häkchen',
    steps: {
      none: 'Ohne Häkchen bleibt nur das Herunterladen',
      delete: 'Mit „löschen“ allein geht eine Datei in den Papierkorb und zurück, sonst nichts',
      upload: 'Mit „hochladen“ allein gehen alle Änderungen, aber kein Löschen',
      mark: 'Die anderen nehmen Löschen und Zurückholen an, eine andere Änderung nicht',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-folder-ticks-check');
    const x = await check.ticksOpen(ctx.signal, { deviceId: me.deviceId, key: getSigningKey(me) });
    try {
      await ctx.step('none', () => check.noTick(x));
      await ctx.step('delete', () => check.deleteTick(x));
      await ctx.step('upload', () => check.uploadTick(x));
      await ctx.step('mark', () => check.markTaken(x));
    } finally {
      x.done();
    }
  },
});
