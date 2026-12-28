import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { getOwnDeviceOrder } from '@/app/auth/identity';
import { actsForFounder, isFounderDevice } from '@/app/lib/founder-acting';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { isSpaceDead } from '@/app/lib/space-death';
import { getDeviceSync } from '@/app/lib/device-sync';

/**
 * 3510ae: the founder's duties run on the device of the founder's account that
 * is there — the oldest own device present acts, every other founder device
 * leaves it to that one (founder-acting.ts). Checked here on this device with
 * its live election order and the own devices the device sync sees: for each
 * house it founded (or a sibling of it founded) it acts exactly when no older
 * own device is present; for a house of someone else it never acts. The other
 * half — the main device off, the second admits a member who gets the house —
 * needs two linked devices of one account, which the test world has not:
 * `tests/house-second-device.spec.ts` („3510ae") runs it in the rig, card 6.73
 * P160 on two real devices.
 */
export default scenarioOf({
  id: 'connection.founder-devices',
  timeoutMs: 20_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const order = getOwnDeviceOrder();
    const present = new Set(getDeviceSync().presentOwnDeviceIds());
    const olderPresent = order.length > 0 && order.includes(identity.deviceId)
      && order.slice(0, order.indexOf(identity.deviceId)).some((id) => present.has(id));
    const houses = loadSpaces().filter((s) => !isSpaceDead(s.id));
    await ctx.step('own-houses', async () => {
      for (const s of houses.filter((h) => isFounderDevice(h, identity))) {
        const acts = actsForFounder(s, identity);
        if (order.length > 0 && acts === olderPresent) {
          throw new Error(`„${s.name}": ${acts ? 'handelt, obwohl ein älteres eigenes Gerät da ist' : 'handelt nicht, obwohl kein älteres eigenes Gerät da ist'}`);
        }
      }
    });
    await ctx.step('other-houses', async () => {
      const wrong = houses.filter((h) => !isFounderDevice(h, identity) && actsForFounder(h, identity));
      if (wrong.length) throw new Error(`handelt für fremde Häuser: ${wrong.map((h) => h.name).join(', ')}`);
    });
  },
});
