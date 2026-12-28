import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { nestTakeoverFor, takeoverDeviceIds } from '@/app/lib/nest-pairing';
import { loadIdentity, readOwnClusterDevices } from '@/app/auth/identity';
import { throwawayNodeKey } from '@/app/lib/testmode/scenario-shared';

/**
 * 5357 (card 10.87): the Nest take-over by code — which Code S turns „Nest
 * hinzufügen" into „Dein Nest übernehmen", and which devices that dialog
 * offers to sign off. Reads only: nothing is linked, paired or signed off — a
 * test device must never sign off the rig's other devices; the sign-off is the
 * device list's one way (removeOtherDevices), walked by hand in P272.
 *  - `rule`: the rule on a made-up list — only a storage device of the list is
 *    a take-over, and the offer is every other person device, never this one,
 *    never a Nest;
 *  - `foreign`: a Nest key outside the account is no take-over (first pairing);
 *  - `own`: the account's own Nest is one, and the offer is exactly the other
 *    person devices of the real device list (skipped without a Nest).
 */
export default scenarioOf({
  id: 'connection.nest-takeover',
  texts: {
    title: 'Nest übernehmen per Code',
    steps: {
      rule: 'Nur ein Nest des Kontos gilt als Übernahme',
      foreign: 'Ein fremdes Nest wird normal verbunden',
      own: 'Das eigene Nest bietet die anderen Geräte zum Abmelden an',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const same = (a: string, b: string) => a === b;
      const list = [
        { deviceId: 'ich', isStorageDevice: false },
        { deviceId: 'handy', isStorageDevice: false },
        { deviceId: 'nest', isStorageDevice: true },
        { deviceId: 'nest2', isStorageDevice: true },
      ];
      const offer = takeoverDeviceIds(list, 'ich', 'nest', same);
      if (JSON.stringify(offer) !== '["handy"]') throw new Error(`angeboten: ${JSON.stringify(offer)} statt ["handy"]`);
      if (takeoverDeviceIds(list, 'ich', 'fremd', same) !== null) throw new Error('ein fremdes Nest galt als Übernahme');
      if (takeoverDeviceIds(list, 'ich', 'handy', same) !== null) throw new Error('ein Personen-Gerät galt als Nest');
    });
    await ctx.step('foreign', async () => {
      const key = await throwawayNodeKey();
      const got = await nestTakeoverFor(key.deviceId);
      if (got !== null) throw new Error('ein Nest außerhalb des Kontos wurde zur Übernahme angeboten');
    });
    const me = loadIdentity()?.deviceId;
    const snap = await readOwnClusterDevices();
    if (!me || snap.self !== 'listed') throw new Error(`Geräte-Liste nicht lesbar (${snap.self})`);
    const nest = snap.devices.find((d) => d.isStorageDevice);
    if (!nest) { ctx.skip('own', 'kein Nest in diesem Konto'); return; }
    await ctx.step('own', async () => {
      const got = await nestTakeoverFor(nest.deviceId);
      if (!got) throw new Error('das eigene Nest galt nicht als Übernahme');
      const want = snap.devices.filter((d) => !d.isStorageDevice && d.deviceId !== me).map((d) => d.deviceId).sort();
      const offered = got.map((d) => d.deviceId).sort();
      if (JSON.stringify(offered) !== JSON.stringify(want)) throw new Error(`angeboten ${offered.length}, erwartet ${want.length} Geräte`);
      ctx.figures?.({ offered: offered.length });
    });
  },
});
