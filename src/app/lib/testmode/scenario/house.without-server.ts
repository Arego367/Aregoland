import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';
import { setServerlessTestHouse } from '@/app/lib/testmode/test-text';
import { housesWithoutServer, noteHouseNodeList } from '@/app/lib/house-without-server';
import type { SpaceNode } from '@/app/lib/space-nodes';
import { ServerlessHouseRow, ServerlessHouseWindow } from '@/app/components/spaces/ServerlessHouse';

/**
 * 5530dz (card 6.73 „A house without a server"): a house is closed only when
 * its node list was read and names no active main node for the whole house.
 *  - `list`: on a made-up house, through the app's own rule — an unread list
 *    closes nothing; an empty one closes it, and so does one that names only a
 *    traffic node, a node for single rooms or a removed one; an unread list
 *    after that leaves it closed, a main node opens it.
 *  - `window`: the real row and window — a member reads who can open the house
 *    and has „Schließen“ only; whoever runs it has „Server verbinden“, the
 *    founder also „Löschen“.
 * Nothing is asked of a server or sent; the made-up house goes at the end.
 */
export default scenarioOf({
  id: 'house.without-server',
  texts: {
    title: 'Ein Haus ohne Server ist geschlossen und öffnet sich mit einem Server wieder',
    steps: {
      list: 'Nur eine gelesene Liste ohne Haupt-Knoten schließt das Haus, ein Haupt-Knoten öffnet es',
      window: 'Zeile und Fenster: Mitglied nur „Schließen“, wer es führt „Server verbinden“, der Gründer auch „Löschen“',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const id = `pruef-ohne-server-${newNonce()}`;
    await ctx.step('list', async () => {
      const node = (over: Partial<SpaceNode>) => ({ id: 'n', space_id: id, status: 'active', kind: 'main', scoped_rooms: [], ...over }) as unknown as SpaceNode;
      const expectClosed = (want: boolean, when: string) => {
        if (housesWithoutServer().has(id) !== want) throw new Error(`${when}: das Haus ist ${want ? 'offen' : 'geschlossen'}`);
      };
      layMadeUpHouse({ id, me: identity.deviceId, role: 'member' });
      setServerlessTestHouse(id);
      try {
        noteHouseNodeList(id, null);
        expectClosed(false, 'Liste nicht lesbar');
        for (const [what, nodes] of [
          ['leere Liste', []],
          ['nur ein Verkehrs-Knoten', [node({ kind: 'traffic' })]],
          ['nur ein Knoten für einen Raum', [node({ scoped_rooms: ['r'] })]],
          ['nur ein entfernter Knoten', [node({ status: 'revoked' })]],
        ] as [string, SpaceNode[]][]) {
          noteHouseNodeList(id, nodes);
          expectClosed(true, what);
          noteHouseNodeList(id, null);
          expectClosed(true, `${what}, danach nicht lesbar`);
          noteHouseNodeList(id, [node({})]);
          expectClosed(false, `Haupt-Knoten nach „${what}“`);
        }
      } finally {
        setServerlessTestHouse(null);
        dropMadeUpHouse(id);
        noteHouseNodeList(id, [node({})]);
      }
    });

    await ctx.step('window', async () => {
      const settle = () => new Promise((r) => setTimeout(r, 80));
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const house = { id, name: `Prüf-Haus ${newNonce().slice(0, 6)}` };
      const text = () => openDialogs().map((d) => d.textContent ?? '').join(' ');
      const buttons = () => openDialogs().flatMap((d) => Array.from(d.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? ''));
      const connect = i18n.t('spaces.pendingHouseConnect');
      const del = i18n.t('common.delete');
      try {
        let opened = 0;
        flushSync(() => root.render(createElement(ServerlessHouseRow, { house, onOpen: () => { opened += 1; } })));
        if (!host.textContent?.includes(i18n.t('spaces.pendingHouseState'))) throw new Error('die Zeile sagt nicht, dass das Haus auf seinen Server wartet');
        host.querySelector('button')?.click();
        if (opened !== 1) throw new Error('ein Tippen auf die Zeile öffnet das Fenster nicht');
        for (const [who, runs, founder] of [['Mitglied', false, false], ['Admin', true, false], ['Gründer', true, true]] as const) {
          let connected = 0;
          flushSync(() => root.render(createElement(ServerlessHouseWindow, {
            house, onClose: () => {}, onConnect: runs ? () => { connected += 1; } : undefined, onDelete: founder ? () => {} : undefined,
          })));
          await settle();
          if (!text().includes(house.name)) throw new Error(`${who}: das Fenster nennt das Haus nicht`);
          if (!text().includes(i18n.t(runs ? 'spaces.serverlessHouseBody' : 'spaces.serverlessHouseBodyMember'))) throw new Error(`${who}: das Fenster sagt nicht, wer das Haus wieder öffnet`);
          if (buttons().includes(connect) !== runs) throw new Error(`${who}: „${connect}“ ${runs ? 'fehlt' : 'steht da'}`);
          if (buttons().includes(del) !== founder) throw new Error(`${who}: „${del}“ ${founder ? 'fehlt' : 'steht da'}`);
          if (!buttons().includes(i18n.t('common.close'))) throw new Error(`${who}: „Schließen“ fehlt`);
          if (runs) {
            openDialogs().flatMap((d) => Array.from(d.querySelectorAll('button'))).find((b) => b.textContent?.trim() === connect)?.click();
            if (connected !== 1) throw new Error(`${who}: „${connect}“ führt nirgends hin`);
          }
          flushSync(() => root.render(null));
          await settle();
        }
      } finally {
        done();
      }
    });
  },
});
