import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSigningKey, loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7102 (cards 6.74, 10.7): the house cloud offers a decision on a delete
 * request and a delete only where the other members' devices take it
 * (house-delete-offers-check.ts, a made-up house, nothing leaves the device).
 * `admin`: an admin without the founder's authorisation is not asked to
 * decide. `authorised`: with it they are, live, until it ends. `founder`: always;
 * a plain member never. `founder-second`: the founder's second device decides
 * too and its record is taken; a stranger's and that of an admin's second
 * device are not. `second`: this device as the second one of a member with the
 * authorisation declines by the button, and the signed record is taken.
 * `room`: in a room's folder the tick there counts for
 * an admin too. `trash`: the same for bringing back and deleting for good.
 * `switched`: the founder's „Wer darf verwalten“ signs the admin's right at
 * once and takes it back at once (7102k); skipped where signing needs a touch.
 * That another account takes such a decision stays with two devices.
 */
export default scenarioOf({
  id: 'house.delete-offers',
  texts: {
    title: 'Haus-Wolke: Entscheiden und Löschen nur, wo es zählt',
    steps: {
      admin: 'Admin ohne Vollmacht wird nicht nach der Lösch-Anfrage gefragt',
      authorised: 'Mit Vollmacht erscheint die Anfrage, nach ihrem Ende geht sie',
      founder: 'Gründer darf immer entscheiden, ein einfaches Mitglied nie',
      'founder-second': 'Auch das zweite Gerät des Gründers entscheidet, und die anderen nehmen es an',
      second: 'Zweites Gerät einer Person mit Vollmacht lehnt ab, und die anderen nehmen es an',
      room: 'Im Ordner eines Raums steht „Löschen“ nur mit Häkchen dort',
      trash: 'Im Papierkorb gilt dasselbe',
      switched: 'Ein umgestelltes „Wer darf verwalten“ gilt sofort, auch beim Entziehen',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/house-delete-offers-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const p = await check.offersOpen(ctx.signal, { deviceId: me.deviceId, key: getSigningKey(me) });
      try {
        await ctx.step('admin', () => check.adminMayNotDecide(p));
        await ctx.step('authorised', () => check.authorisedDecides(p));
        await ctx.step('founder', async () => check.founderDecides(p));
        await ctx.step('founder-second', async () => check.founderSecondDevice(p));
        await ctx.step('second', () => check.authorisedSecondDevice(p));
        await ctx.step('room', () => check.roomNeedsTick(p));
        await ctx.step('trash', () => check.trashNeedsTick(p));
      } finally {
        p.done();
      }
      if (requiresTouchToSign(me)) ctx.skip('switched', 'diese Identität unterschreibt nur mit Berührung — der Testlauf berührt nicht');
      else await ctx.step('switched', () => check.switchedAtOnce(ctx.signal, { deviceId: me.deviceId, key: getSigningKey(me) }));
    });
  },
});
