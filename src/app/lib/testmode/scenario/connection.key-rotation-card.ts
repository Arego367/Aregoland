import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { actCard, CoreCard, queryCard } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import KeyRotationPendingCard from '@/app/components/settings/KeyRotationPendingCard';

/**
 * 6040 (card 2.7.11): „Schlüssel-Wechsel steht noch aus". `prune`: the
 * remover's open list on this device's core is brought to the account's
 * device list — a made-up list of two targets, one of them gone from the
 * account, keeps only the linked one; nothing gone keeps it as it is; the last
 * one gone says the rotation is over. The person's own open list (if any) is
 * read before and written back in the same synchronous turn, so nothing of
 * theirs changes and nothing is sent. `lines`: the real card with two made-up
 * devices that this device never saw — the description without names, one
 * line each with its name, „von hier aus noch nie gesehen" and „Öffnen", and
 * the remove hint. `open`: „Öffnen" opens exactly that device. `empty`: no
 * waiting device, no card. Off-screen, for a moment only.
 */
export default scenarioOf({
  id: 'connection.key-rotation-card',
  texts: {
    title: 'Schlüssel-Wechsel steht noch aus',
    steps: {
      prune: 'Ein Gerät, das nicht mehr im Konto ist, fällt aus der offenen Liste',
      lines: 'Je wartendem Gerät eine Zeile mit „Öffnen“',
      open: '„Öffnen“ öffnet genau dieses Gerät',
      empty: 'Ohne wartendes Gerät keine Karte',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const rot = (q: Record<string, unknown>) => queryCard<string | null>(CoreCard.Account, { rotation: q });
    const act = (a: Record<string, unknown>) => actCard<string | null>(CoreCard.Account, { rotation: a });
    const gone = `testlauf-weg-${newNonce()}`;
    const kept = `testlauf-da-${newNonce()}`;
    await ctx.step('prune', async () => {
      const own = rot({ q: 'pending' });
      const results: string[] = [];
      let left: unknown = null;
      try {
        act({ op: 'save', pending: JSON.stringify({ rotatedAt: '2026-01-01T00:00:00.000Z', targets: [gone, kept] }) });
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([kept, gone]) })));
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([kept]) })));
        const text = rot({ q: 'pending' });
        left = text === null ? null : (JSON.parse(text) as { targets?: unknown }).targets;
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([]) })));
      } finally {
        act({ op: 'save', pending: own ?? undefined });
      }
      if (rot({ q: 'pending' }) !== own) throw new Error('die eigene offene Liste kam nicht unverändert zurück');
      if (results[0] !== 'none') throw new Error(`beide noch im Konto: „${results[0]}" statt „none"`);
      if (results[1] !== 'rest') throw new Error(`eins weg: „${results[1]}" statt „rest"`);
      if (JSON.stringify(left) !== JSON.stringify([kept])) throw new Error(`übrig blieb ${JSON.stringify(left)} statt nur das verknüpfte Gerät`);
      if (results[2] !== 'last') throw new Error(`das letzte weg: „${results[2]}" statt „last"`);
    });
    const names: Record<string, string> = { [gone]: 'Prüf-Gerät 1', [kept]: 'Prüf-Gerät 2' };
    let opened: string[] = [];
    const render = (ids: string[]) => {
      const pr = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      flushSync(() => pr.root.render(createElement(KeyRotationPendingCard, {
        ids,
        labelOf: (id: string) => names[id] ?? id,
        onOpen: (id: string) => { opened.push(id); },
      })));
      return pr;
    };
    await ctx.step('lines', async () => {
      const { host, done } = render([gone, kept]);
      try {
        const text = host.textContent ?? '';
        const want = [
          i18n.t('settings.deviceKeyRotationPendingTitle'),
          i18n.t('settings.deviceKeyRotationPendingDesc'),
          i18n.t('settings.deviceKeyRotationRemoveHint'),
          'Prüf-Gerät 1', 'Prüf-Gerät 2',
        ];
        for (const w of want) if (!text.includes(w)) throw new Error(`die Karte zeigt „${w}" nicht`);
        const never = i18n.t('settings.deviceKeyRotationNeverSeen');
        if (text.split(never).length - 1 !== 2) throw new Error(`„${never}" steht nicht bei beiden Geräten`);
        const buttons = Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.trim() === i18n.t('common.open'));
        if (buttons.length !== 2) throw new Error(`${buttons.length} Knöpfe „${i18n.t('common.open')}" statt 2`);
      } finally {
        done();
      }
    });
    await ctx.step('open', async () => {
      opened = [];
      const { host, done } = render([gone, kept]);
      try {
        const aria = i18n.t('settings.deviceOpenAria', { device: 'Prüf-Gerät 2' });
        const b = host.querySelector<HTMLButtonElement>(`button[aria-label="${aria}"]`);
        if (!b) throw new Error(`kein Knopf „${aria}"`);
        b.click();
        if (JSON.stringify(opened) !== JSON.stringify([kept])) throw new Error(`„Öffnen" öffnete ${JSON.stringify(opened)} statt Prüf-Gerät 2`);
      } finally {
        done();
      }
    });
    await ctx.step('empty', async () => {
      const { host, done } = render([]);
      try {
        if ((host.textContent ?? '').includes(i18n.t('settings.deviceKeyRotationPendingTitle'))) throw new Error('ohne wartendes Gerät steht die Karte da');
      } finally {
        done();
      }
    });
  },
});
