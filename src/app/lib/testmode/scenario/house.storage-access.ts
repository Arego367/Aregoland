import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { getOpeningKey } from '@/app/lib/device-seal-key';

/**
 * 7107 (cards 6.74, 10.7): the access to a house's storage belongs to the
 * person, so every device of the founder and of each manager holds it
 * (house-storage-access-check.ts, a made-up house and a made-up storage,
 * nothing leaves the device). `holders`: who gets it and who is answered.
 * `taken`: who is told to drop it — the device taken off its account, then
 * all of a former manager's, said again until 30 days are over.
 * `founder-second` / `manager-second`: this device as the second one takes the
 * access sealed for it and accepts a delete request; the file goes at the
 * storage. `withdrawn`: the founder's word takes it, a later one gives it
 * again. `member`: asks for nothing, and hands nobody a storage.
 * `profile-second`: a separate profile's second device is named to the house
 * with its keys before it opens it (house-profile-device-check.ts).
 * That two real devices hand it over stays with the tester.
 */
export default scenarioOf({
  id: 'house.storage-access',
  texts: {
    title: 'Haus-Wolke: Speicherzugang auf jedem eigenen Gerät',
    steps: {
      holders: 'Alle Geräte von Gründer und Verwaltern bekommen den Zugang, sonst keines',
      taken: 'Ohne Recht oder ohne das Gerät im Konto wird der Zugang entzogen',
      'founder-second': 'Zweites Gerät des Gründers nimmt eine Lösch-Anfrage an, die Datei ist am Speicher weg',
      'manager-second': 'Zweites Gerät eines Verwalters nimmt eine Lösch-Anfrage an, die Datei ist am Speicher weg',
      withdrawn: 'Nach dem Entzug hat das zweite Gerät keinen Zugang, mit neuem Recht wieder',
      member: 'Ein einfaches Mitglied fragt nicht danach und kann keinen Zugang unterschieben',
      claimed: 'Ein Mitglied, das fremde Geräte als eigene ausgibt, bekommt keinen Zugang',
      'profile-second': 'Das zweite Gerät eines getrennten Profils ist dem Haus sofort bekannt',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    const openingKey = me && getOpeningKey(me);
    if (!me?.publicKeyJwk || !openingKey) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-storage-access-check');
    const p = check.storageOpen({ deviceId: me.deviceId, publicKey: me.publicKeyJwk, openingKey });
    try {
      await ctx.step('holders', async () => check.holdersArePersons(p));
      await ctx.step('taken', () => check.takenBack(p));
      await ctx.step('founder-second', () => check.acceptsAsSecond(p, 'founder'));
      await ctx.step('manager-second', () => check.acceptsAsSecond(p, 'manager'));
      await ctx.step('withdrawn', () => check.withdrawnHere(p));
      await ctx.step('member', () => check.memberNever(p));
      await ctx.step('claimed', () => check.claimedDevices(p));
      const profile = await import('@/app/lib/testmode/house-profile-device-check');
      await ctx.step('profile-second', () => profile.profileDeviceIsKnown());
    } finally {
      p.done();
    }
  },
});
