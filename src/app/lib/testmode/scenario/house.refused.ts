import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';
import { forgetHouseRefusal, noteHouseElsewhere, noteHouseLetIn, noteHouseRefused, refusedHouses } from '@/app/lib/house-refused';
import { formatSpaceBanDay } from '@/app/lib/space-bans';
import RefusedHouseCard from '@/app/components/spaces/RefusedHouseCard';
import { SpaceTileStateLabel } from '@/app/components/SpaceTileState';

/**
 * 5530ip (card 6.73 „A house whose server refuses this person"):
 *  - `mark`: on a made-up house, through the app's own rule — the refusal is
 *    kept with its reason and the ban's end, goes when the server lets the
 *    person in or turns out to serve another house (5530ld), and never stands
 *    for the founder.
 *  - `device` (5530jo): this device as a further one of a member — a refusal
 *    before the server ever let it in marks nothing (the house does not know
 *    the new device yet), after that it does; a ban always does.
 *  - `card`: the real card, row label and leave window — a member reads that
 *    the house's server does not list them, a banned person the ban's notice
 *    with its end; only the first is told of a new invitation when leaving.
 * Nothing is asked of a server or sent, nobody leaves a house.
 */
export default scenarioOf({
  id: 'house.refused',
  texts: {
    title: 'Ein Haus, dessen Server mich nicht einlässt, sagt es und bietet das Verlassen an',
    steps: {
      mark: 'Die Absage des Haus-Servers bleibt gemerkt, geht mit dem Einlass und gilt nie für den Gründer',
      device: 'Ein neu verknüpftes Gerät liest nicht „Kein Zugang“, solange der Server es noch nicht kennt',
      card: 'Karte, Zeile und Verlassen-Fenster: kein Mitglied und gesperrt lesen je ihren Satz',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const id = `pruef-abgewiesen-${newNonce()}`;
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await ctx.step('mark', async () => {
      const seen = () => refusedHouses().get(id);
      try {
        layMadeUpHouse({ id, me: identity.deviceId, role: 'member' });
        if (seen()) throw new Error('ein neues Haus gilt schon als abgewiesen');
        noteHouseRefused(id, 'not_member', until);
        if (seen()?.why !== 'not_member' || seen()?.until !== null) throw new Error('„kein Mitglied“ ist nicht gemerkt');
        noteHouseRefused(id, 'banned', until);
        if (seen()?.why !== 'banned' || seen()?.until !== until) throw new Error('die Sperre ist nicht mit ihrem Ende gemerkt');
        noteHouseRefused(id, 'banned', 'kein Datum');
        if (seen()?.until !== null) throw new Error('ein unlesbares Ende steht als Ende da');
        noteHouseLetIn(id);
        if (seen()) throw new Error('nach dem Einlass gilt das Haus noch als abgewiesen');
        noteHouseRefused(id, 'not_member');
        noteHouseElsewhere(id);
        if (seen()) throw new Error('der Server dient einem anderen Haus, und dieses gilt noch als abgewiesen');
        dropMadeUpHouse(id);
        layMadeUpHouse({ id, me: identity.deviceId, role: 'founder', founder: identity.deviceId });
        noteHouseRefused(id, 'not_member');
        if (seen()) throw new Error('der Gründer liest sein eigenes Haus als abgewiesen');
      } finally {
        noteHouseLetIn(id);
        dropMadeUpHouse(id);
      }
    });

    await ctx.step('device', async () => {
      const seen = () => refusedHouses().get(id)?.why;
      try {
        layMadeUpHouse({ id, me: identity.deviceId, role: 'member', owner: 'testlauf-erstes-geraet' });
        noteHouseRefused(id, 'not_member');
        if (seen()) throw new Error('ein neues Gerät liest „Kein Zugang“, obwohl der Server es nur noch nicht kennt');
        noteHouseRefused(id, 'banned', until);
        if (seen() !== 'banned') throw new Error('eine Sperre gilt am neuen Gerät nicht');
        noteHouseLetIn(id);
        if (seen()) throw new Error('nach dem Einlass gilt das Haus noch als abgewiesen');
        noteHouseRefused(id, 'not_member');
        if (seen() !== 'not_member') throw new Error('ein schon eingelassenes Gerät merkt die Absage nicht');
        forgetHouseRefusal(id);
        noteHouseRefused(id, 'not_member');
        if (seen()) throw new Error('der Einlass ist nach dem Verlassen noch gemerkt');
      } finally {
        forgetHouseRefusal(id);
        dropMadeUpHouse(id);
      }
    });

    await ctx.step('card', async () => {
      const settle = () => new Promise((r) => setTimeout(r, 80));
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const space = { id, name: `Prüf-Haus ${newNonce().slice(0, 6)}` };
      const leave = i18n.t('hausSettings.leave');
      const back = i18n.t('hausSettings.leaveRefusedBack');
      try {
        flushSync(() => root.render(createElement(SpaceTileStateLabel, { kind: 'refused', inkMutedClass: '' })));
        if (!host.textContent?.includes(i18n.t('spaces.refusedListLabel'))) throw new Error('die Zeile sagt nicht „Kein Zugang“');
        for (const [who, refusal, sentence] of [
          ['kein Mitglied', { why: 'not_member', until: null }, i18n.t('spaces.refusedDesc')],
          ['gesperrt', { why: 'banned', until: null }, i18n.t('spaces.banNotice')],
          ['gesperrt bis', { why: 'banned', until }, i18n.t('spaces.banNoticeUntil', { date: formatSpaceBanDay(until) })],
        ] as const) {
          flushSync(() => root.render(createElement(RefusedHouseCard, { key: who, space, refusal })));
          for (const text of [i18n.t('spaces.refusedTitle'), sentence, i18n.t('spaces.refusedKeepHint')]) {
            if (!host.textContent?.includes(text)) throw new Error(`${who}: auf der Karte fehlt „${text}“`);
          }
          Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === leave)?.click();
          await settle();
          const window = openDialogs().map((d) => d.textContent ?? '').join(' ');
          if (!window.includes(i18n.t('hausSettings.leaveRefusedDesc'))) throw new Error(`${who}: „${leave}“ öffnet sein Fenster nicht`);
          if (window.includes(back) !== (refusal.why === 'not_member')) throw new Error(`${who}: der Satz über eine neue Einladung ${refusal.why === 'not_member' ? 'fehlt' : 'steht da'}`);
          flushSync(() => root.render(null));
          await settle();
        }
      } finally {
        done();
      }
    });
  },
});
