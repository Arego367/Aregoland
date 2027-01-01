import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { askGuestMayEnter } from '@/app/lib/call-guest-ticket';

/**
 * 7197 (card 6 6.25/6.73): who lets a guest into a house call hears „not
 * possible" before the guest's phone rings. `young` — somebody without the
 * house's level is refused (a made-up id: an account nobody knows has the
 * lowest level), the same question twice the same answer; `allowed` — this
 * account may enter a house open to every level; `one-set` — a second set of
 * levels for the same person gets no answer, so nobody narrows a level down.
 */
export default scenarioOf({
  id: 'calls.guest-age',
  texts: {
    title: 'Haus-Anruf – Gast zu jung, kein Klingeln',
    steps: {
      young: 'Zu junger Gast wird vor dem Klingeln abgelehnt',
      allowed: 'Erlaubter Gast wird zugelassen',
      'one-set': 'Die Altersstufe lässt sich nicht erfragen',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const me = getTestBridge().identity.deviceId;
    const young = `testlauf-jung-${Date.now().toString(36)}`;
    await ctx.step('young', async () => {
      const got = [await askGuestMayEnter(me, young, [18]), await askGuestMayEnter(me, young, [18])].join();
      if (got !== 'no,no') throw new Error(`der Server sagt: ${got}`);
    });
    await ctx.step('allowed', async () => {
      const got = await askGuestMayEnter(me, me, [0, 6, 12, 16, 18]);
      if (got !== 'yes') throw new Error(`der Server sagt: ${got}`);
    });
    await ctx.step('one-set', async () => {
      const got = await askGuestMayEnter(me, young, [0, 6, 12, 16, 18]);
      if (got !== 'unknown') throw new Error(`der Server sagt: ${got}`);
    });
  },
});
