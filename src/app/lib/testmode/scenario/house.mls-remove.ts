import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { newNonce } from '@/app/lib/testmode/peer';
import { commitCarriesPath, groupOfThree, mlsEngine, readAfter, removeOne, send, type MlsEngine } from '@/app/lib/testmode/mls-lifecycle';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 3645c (card 6.27): the MLS group of a large house on this device's engine —
 * the core's MLS module the app ships (openmls, 3901a). A founder's
 * group lets two devices in by Welcome; the founder removes one of them alone;
 * that commit carries an UpdatePath (read with the removed device's old-epoch
 * keys, which it holds); the removed device cannot read the founder's next
 * message, the remaining one can.
 *
 * In memory, on one device: no house is founded and nothing reaches the
 * server or the device's MLS store (mls-lifecycle.ts says why). Between
 * devices MLS runs only in a house above the threshold (default 1000
 * members), which no test house reaches; what a device adds here is that its
 * engine runs the group's crypto and the removal locks out.
 * 6525: stays in memory — the standing Testhaus (card 6.73) stands far below
 * the MLS threshold, so it has no MLS group to remove a device from; a group
 * made for it would be one the house never uses.
 */
const MLS_ENGINE_WAIT_MS = 20_000;

export default scenarioOf({
  id: 'house.mls-remove',
  texts: {
    title: 'Großes Haus: Gerät entfernen',
    steps: {
      group: 'Gruppe gründen, zwei Geräte aufnehmen',
      remove: 'Ein Gerät allein entfernen, der Commit trägt einen neuen Schlüsselpfad',
      lockedOut: 'Entferntes Gerät liest die nächste Nachricht nicht',
      stays: 'Bleibendes Gerät liest die nächste Nachricht',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    // 3811: nothing runs between steps — an iPhone whose web view stood
    // still timed out here with no step named. The engine load (a lazy chunk)
    // names itself after MLS_ENGINE_WAIT_MS. 3915: together with a plain
    // health GET, so a stalled HTTP line tells itself apart from the library.
    let e!: MlsEngine;
    const g = await ctx.step('group', async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void httpProbe(VIRTUAL_SERVER).then((probe) => reject(new Error(`die MLS-Bibliothek lud nicht (${MLS_ENGINE_WAIT_MS / 1000} s gewartet); ${probe}`)));
        }, MLS_ENGINE_WAIT_MS);
      });
      try {
        e = await Promise.race([mlsEngine(), late]);
      } finally {
        clearTimeout(timer);
      }
      return groupOfThree(e, `testlauf-mls-${newNonce()}`);
    });
    const removed = await ctx.step('remove', async () => {
      const r = await removeOne(e, g);
      if (!(await commitCarriesPath(e, g.leaves, r.commit, g.name))) {
        throw new Error('der Commit, der ein einzelnes Gerät entfernt, trägt keinen UpdatePath — das entfernte Gerät könnte die neue Epoche ableiten');
      }
      return r;
    });
    const text = `nach dem Entfernen ${newNonce()}`;
    const message = await ctx.step('lockedOut', async () => {
      const message = await send(e, g, removed.founder, text);
      if ((await readAfter(e, g, g.leaves, removed.commit, message)) !== null) throw new Error('das entfernte Gerät liest die nächste Nachricht');
      return message;
    });
    await ctx.step('stays', async () => {
      const read = await readAfter(e, g, g.stays, removed.commit, message);
      if (read !== text) throw new Error(`das bleibende Gerät liest die nächste Nachricht nicht (${read === null ? 'nichts' : 'anderer Text'})`);
    });
  },
});
