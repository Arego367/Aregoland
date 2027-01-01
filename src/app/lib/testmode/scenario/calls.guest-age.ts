import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { askGuestMayEnter } from '@/app/lib/call-guest-ticket';
import { hausIdentity, sessionTokenOfOwnDevice } from '@/app/lib/identities/haus-identity';
import { loadSpaces, spaceFskLevels } from '@/app/lib/spaces-domain';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

/**
 * 7197 (card 6 6.25/6.73): who lets a guest into the call of a house for 18
 * alone hears „not possible" before the guest's phone rings, and nobody can
 * ask for a level. `stranger` — no answer for a house this device is not in;
 * `levels` — levels the asker names himself are not answered; `open-house` —
 * no answer for a house open to younger ones; `young` — in a house for 18
 * alone a made-up id (an account nobody knows has the lowest level) is refused.
 * The last two are skipped on a device that is in no such house.
 */
export default scenarioOf({
  id: 'calls.guest-age',
  texts: {
    title: 'Haus-Anruf – Gast zu jung, kein Klingeln',
    steps: {
      stranger: 'Fremdes Haus: keine Auskunft',
      levels: 'Selbst genannte Altersstufen: keine Auskunft',
      'open-house': 'Haus auch für Jüngere: keine Auskunft',
      young: 'Haus nur ab 18: zu junger Gast wird vor dem Klingeln abgelehnt',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    const me = getTestBridge().identity.deviceId;
    const stamp = Date.now().toString(36);
    const young = `testlauf-jung-${stamp}`;
    const ask = (spaceId: string) => askGuestMayEnter(hausIdentity(spaceId)?.deviceId ?? me, young, spaceId);
    const houses = loadSpaces().map((s) => ({ id: s.id, adult: spaceFskLevels(s).join() === '18' }));
    await ctx.step('stranger', async () => {
      const got = await ask(`testlauf-haus-${stamp}`);
      if (got !== 'unknown') throw new Error(`der Server sagt: ${got}`);
    });
    await ctx.step('levels', async () => {
      const token = sessionTokenOfOwnDevice(me);
      if (!token) throw new Error('dieses Gerät ist am Server nicht angemeldet');
      const send = (body: object) => fetch(`${BASE}/call-guest-ask`, {
        method: 'POST', headers: { 'x-session-token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then((r) => r.status);
      const got = [await send({ device_id: young, levels: [0, 6] }), await send({ device_id: young, levels: [18], space_id: `testlauf-haus-${stamp}` })].join();
      if (got !== '400,404') throw new Error(`der Server antwortet mit ${got} statt 400,404`);
    });
    const open = houses.find((h) => !h.adult);
    if (!open) ctx.skip('open-house', 'this device is in no house open to younger ones');
    else await ctx.step('open-house', async () => {
      const got = await ask(open.id);
      if (got !== 'unknown') throw new Error(`der Server sagt: ${got}`);
    });
    // Our server may not know a house of this device's list: that one answers nothing.
    let answered = 'unknown';
    for (const h of houses.filter((x) => x.adult).slice(0, 4)) if (answered === 'unknown') answered = await ask(h.id);
    if (answered === 'unknown') ctx.skip('young', 'this device is in no house for 18 alone that our server knows');
    else await ctx.step('young', async () => {
      if (answered !== 'no') throw new Error(`der Server sagt: ${answered}`);
    });
  },
});
