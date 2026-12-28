import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isTauri } from '@/app/lib/tauri-bridge';
import { getNestByteTransport, nestStandIns, nestsWithout } from '@/app/lib/nest/nest-byte-transport';
import { readOwnClusterDevices } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';

/**
 * 6280d (card 10 10.66, 2.7.9; Aras Q1664–Q1667): every own Nest of the
 * account has its row in „Geräte“ and its full page in the app, also where
 * this device has no saved address for it. `rule`: a storage device without
 * an entry gets ONE stand-in `http://nest-<16 hex>.local:8765`; one with an
 * entry (own or guest place, the id in either form) gets none. `local`: the
 * stand-ins are never written — the saved list (which travels to the sister
 * devices) stays exactly as it was. `row`: every storage device of the
 * account stands in the list the Geräte page and the Wolke read (app only;
 * skipped without a Nest in the account). `used` (6590): and in the list the
 * rounds read (mail, own card, pots) — shown is used. `words`: the second stage of
 * „Gerät entfernen“ on the Nest page has its three texts, the old address
 * „Entfernen“ texts are gone. The two confirmations themselves: P339.
 */
export default scenarioOf({
  id: 'connection.nest-stand-in',
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const stored = [
        { url: 'http://al-nest.local:8765', deviceId: 'AC-AAAA-BBBB-CCCC-DDDD' },
        { url: 'https://gast.example.com', deviceId: 'EEEEFFFF00001111', guest: true as const, placeId: 'p1', ownerName: 'Testlauf' },
      ];
      const got = nestStandIns(stored, ['AAAABBBBCCCCDDDD', 'EEEEFFFF00001111', '1234567890ABCDEF99', '1234567890abcdef99']);
      if (got.length !== 1) throw new Error(`erwartet ein Ersatz-Eintrag, bekommen ${got.length}`);
      if (got[0].url !== 'http://nest-1234567890abcdef.local:8765' || got[0].deviceId !== '1234567890ABCDEF99') throw new Error(`falsche Form: ${got[0].url}`);
      // 6632: a removed Nest takes its address along, its id in either form; the others stay.
      const rest = nestsWithout([...stored, { url: 'http://ohne-kennung.local:8765' }], ['AAAABBBBCCCCDDDD']);
      if (rest.map((e) => e.url).join() !== 'https://gast.example.com,http://ohne-kennung.local:8765') throw new Error(`nach dem Entfernen eines Nests bleiben die falschen Adressen: ${rest.map((e) => e.url).join()}`);
    });
    const transport = getNestByteTransport();
    await ctx.step('local', async () => {
      const before = JSON.stringify(transport.getStoredEndpoints());
      const shown = transport.getShownEndpoints();
      if (JSON.stringify(transport.getStoredEndpoints()) !== before) throw new Error('das Lesen hat die gespeicherte Liste verändert');
      const stored = transport.getStoredEndpoints();
      if (JSON.stringify(shown.slice(0, stored.length)) !== JSON.stringify(stored)) throw new Error('die gezeigte Liste beginnt nicht mit der gespeicherten');
      for (const e of shown.slice(stored.length)) {
        if (!transport.isStandIn(e.url)) throw new Error(`gezeigter Eintrag ${e.url} ist weder gespeichert noch Ersatz`);
        if (stored.some((x) => x.url === e.url)) throw new Error('ein Ersatz-Eintrag steht in der gespeicherten Liste');
      }
    });
    if (!isTauri()) {
      ctx.skip('row', 'the Nest page stands only in the app');
    } else {
      const snap = await readOwnClusterDevices();
      const nests = snap.self === 'listed' ? snap.devices.filter((d) => d.isStorageDevice).map((d) => d.deviceId) : [];
      if (!nests.length) {
        ctx.skip('row', snap.self === 'listed' ? 'no Nest in the account' : `device list not answered (${snap.self})`);
      } else {
        await ctx.step('row', async () => {
          transport.noteAccountNests(nests);
          const hex = (id: string) => id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
          const shown = transport.getShownEndpoints();
          const missing = nests.filter((id) => !shown.some((e) => !!e.deviceId && hex(e.deviceId) === hex(id)));
          if (missing.length) throw new Error(`${missing.length} Nest(s) des Kontos ohne Zeile und Seite`);
        });
        // 6590: the Nest the page shows is also the one the rounds use — the
        // mail round, the own card, the pots read getEndpoints(). Before, a
        // re-paired Nest without a stored address stood on the page while no
        // round ever asked it for mail and no card named it.
        await ctx.step('used', async () => {
          const hex = (id: string) => id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
          const used = transport.getEndpoints();
          const unused = nests.filter((id) => !used.some((e) => !!e.deviceId && hex(e.deviceId) === hex(id)));
          if (unused.length) throw new Error(`${unused.length} Nest(s) des Kontos gezeigt, aber von keiner Runde benutzt`);
        });
      }
    }
    await ctx.step('words', async () => {
      for (const key of ['cloud.nestPage.removeFinalTitle', 'cloud.nestPage.removeFinalBody', 'cloud.nestPage.removeFinalConfirm']) {
        if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
      }
      if (!i18n.t('cloud.nestPage.removeFinalBody', { device: 'Testnest' }).includes('Testnest')) throw new Error('the second stage does not name the Nest');
      for (const gone of ['settings.nestStorageRemove', 'settings.nestStorageRemoveAria']) {
        if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} is still there`);
      }
    });
  },
});
