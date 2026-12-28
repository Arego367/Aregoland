import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 5356ci (card 0 0.1.14, card 2 2.7.15): warnings and buttons stay whole on a
 * phone-wide screen (360 px), drawn off-screen — nothing stored or sent.
 * `rows`: a danger or warning ActionRow wraps its subtitle (the warning is
 * read whole); a plain row keeps it on one cut line. `suspended`: the window
 * of a remotely suspended device — „Wieder in Betrieb nehmen" and the
 * emergency button each stay inside the row, no label runs past its button.
 */
export default scenarioOf({
  id: 'connection.wrap-rows',
  texts: {
    title: 'Warnungen und Knöpfe bleiben auf dem Handy ganz',
    steps: {
      rows: 'Warn-Zeile bricht um, normale Zeile bleibt einzeilig',
      suspended: 'Stillgelegtes Gerät: beide Knöpfe passen in die Zeile',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const phone = 'position:fixed;left:-10000px;top:0;width:360px;height:720px;visibility:hidden;transform:translateZ(0)';
    const whole = (el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1;
    await ctx.step('rows', async () => {
      const { default: ActionRow } = await import('@/app/components/ActionRow');
      const warning = 'Danach gibt es kein Zurück: Konto, AL-ID und alle Daten auf diesem Gerät sind weg und kommen nicht wieder.';
      for (const [kind, props, wraps] of [
        ['danger', { actionVariant: 'danger' as const }, true],
        ['warn', { actionVariant: 'warn' as const }, true],
        ['danger icon', { iconTone: 'danger' as const }, true],
        ['plain', {}, false],
      ] as const) {
        const { host, root, done } = probeRoot(ctx.signal, phone);
        try {
          flushSync(() => root.render(createElement(ActionRow, { title: 'Prüfzeile', subtitle: warning, actionLabel: 'Löschen', onAction: () => {}, ...props })));
          const sub = [...host.querySelectorAll<HTMLElement>('div')].find((d) => d.textContent === warning && d.children.length === 0);
          if (!sub) throw new Error(`${kind}: no subtitle drawn`);
          if (wraps && !whole(sub)) throw new Error(`${kind}: the warning is cut (${sub.scrollWidth} px in ${sub.clientWidth} px)`);
          if (wraps && sub.getBoundingClientRect().height < 24) throw new Error(`${kind}: the warning stands on one line`);
          if (!wraps && whole(sub)) throw new Error(`${kind}: a plain row's subtitle wraps instead of staying on one line`);
          const btn = host.querySelector<HTMLButtonElement>('button');
          if (!btn || !whole(btn)) throw new Error(`${kind}: the button label runs past its button`);
        } finally { done(); }
      }
    });
    await ctx.step('suspended', async () => {
      const { default: AccountLockedModal } = await import('@/app/components/AccountLockedModal');
      const before = document.activeElement as HTMLElement | null;
      const { host, root, done } = probeRoot(ctx.signal, phone);
      try {
        flushSync(() => root.render(createElement(AccountLockedModal, { variant: 'device-suspended', onUnlock: () => {} })));
        const label = i18n.t('settings.deviceSuspendedUnlockBtn');
        const unlock = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes(label));
        if (!unlock) throw new Error(`no button „${label}"`);
        const row = unlock.parentElement!;
        const buttons = [...row.querySelectorAll<HTMLButtonElement>(':scope > button')];
        if (buttons.length !== 2) throw new Error(`${buttons.length} buttons in the row instead of 2`);
        const box = row.getBoundingClientRect();
        for (const b of buttons) {
          const r = b.getBoundingClientRect();
          const name = (b.textContent ?? '').trim();
          if (r.left < box.left - 1 || r.right > box.right + 1) throw new Error(`„${name}" stands outside its row`);
          if (!whole(b)) throw new Error(`the label „${name}" runs past its button (${b.scrollWidth} px in ${b.clientWidth} px)`);
        }
      } finally {
        done();
        before?.focus?.();
      }
    });
  },
});
