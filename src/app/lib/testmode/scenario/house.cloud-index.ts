import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6575ao (card 10.53): the index of a house's cloud on this device
 * (house-cloud-index-check.ts, two made-up houses, nothing leaves the device;
 * what comes in is signed with this device's account key and goes the real way
 * in). `newest`: an older state or one without a time never replaces a newer.
 * `apart`: the same id in another house neither overwrites nor removes.
 * `signed`: unsigned, altered, from outside the house, for another house or
 * ahead of the clock is refused, the signed one taken. `maker`: a false maker
 * is replaced by the signer. `waits`: a file before its folder waits for it.
 * `deleted`: only a signed deletion newer than the file takes it, and an old
 * copy does not bring it back. `caught-up`: a snapshot carries this house only
 * and gives the same index when taken in. Who is told of a change is
 * `media.member-outbox`, step `own-devices`.
 */
export default scenarioOf({
  id: 'house.cloud-index',
  texts: {
    title: 'Haus-Wolke: Was in der Liste der Dateien gilt',
    steps: {
      newest: 'Der neueste Stand einer Datei gilt',
      apart: 'Ein Haus ändert und löscht nichts in einem anderen',
      signed: 'Nur Unterschriebenes von Mitgliedern des Hauses kommt an',
      maker: 'Niemand legt eine Datei unter fremdem Namen an',
      waits: 'Eine Datei wartet auf ihren Ordner',
      deleted: 'Gelöschtes bleibt gelöscht, aber nur mit Unterschrift',
      'caught-up': 'Wer nachholt, bekommt dieses Haus und kein anderes',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-cloud-index-check');
    const p = check.indexOpen(me.deviceId);
    try {
      await ctx.step('newest', async () => check.newestCounts(p));
      await ctx.step('apart', async () => check.housesApart(p));
      await ctx.step('signed', () => check.onlySigned(p));
      await ctx.step('maker', () => check.makerProven(p));
      await ctx.step('waits', () => check.fileWaits(p));
      await ctx.step('deleted', () => check.deletedStays(p));
      await ctx.step('caught-up', () => check.caughtUp(p));
    } finally {
      p.done();
    }
  },
});
