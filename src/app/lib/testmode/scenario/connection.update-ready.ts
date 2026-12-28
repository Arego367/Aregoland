import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { UpdateReadyEntry, UpdateReadyGate } from '@/app/components/UpdateReadyBanner';

/**
 * 4193p: „Neue Version bereit" (0.1.79, state `update-ready`). Renders the
 * entry in this device's bundle off-screen with a stand-in restart; first a
 * ready state arriving mid-screen must stay hidden until the screen changes
 * (5408). Then it reads its
 * texts, taps „Jetzt neu starten" twice (one restart, the button turns grey
 * and says so) and the cross (the entry goes). Then the form of an older
 * phone app without its own restart (4193u): no button, the sentence asks to
 * close and reopen the app, the cross stays. Nothing restarts the device.
 */
export default scenarioOf({
  id: 'connection.update-ready',
  timeoutMs: 10_000,
  async run(ctx) {
    let restarts = 0;
    const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;visibility:hidden');
    const entry = () => probe.querySelector('[data-banner-entry="update-ready"]');
    const restartButton = () => [...probe.querySelectorAll('button')].find((b) => !b.hasAttribute('aria-label')) as HTMLButtonElement | undefined;
    try {
      const onRestart = () => { restarts++; return new Promise<void>(() => {}); };
      const gated = (ready: boolean, screen: string) => flushSync(() => root.render(createElement(
        UpdateReadyGate, { ready, screen, children: createElement(UpdateReadyEntry, { onRestart }) },
      )));
      await ctx.step('entry', async () => {
        // 5408: ready arriving mid-screen stays out of the row until the
        // next change of screen — nothing moves under the finger.
        gated(false, 'chatConversation');
        if (entry()) throw new Error('Eintrag steht, obwohl keine Version bereit ist');
        gated(true, 'chatConversation');
        if (entry()) throw new Error('Eintrag erschien mitten im Bildschirm statt beim nächsten Wechsel');
        gated(true, 'menschen');
        const e = entry();
        if (!e) throw new Error('kein Eintrag „update-ready" nach dem Bildschirmwechsel gezeichnet');
        const text = e.textContent ?? '';
        for (const want of [i18n.t('version.updateReadyTitle'), i18n.t('version.updateReadyDesc'), i18n.t('version.updateReadyRestart')]) {
          if (!text.includes(want)) throw new Error(`„${want}" fehlt im Eintrag`);
        }
        const cross = probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`);
        if (!cross) throw new Error('kein Kreuz „Hinweis schließen"');
      });
      await ctx.step('restart', async () => {
        const b = restartButton();
        if (!b) throw new Error('kein Knopf „Jetzt neu starten"');
        flushSync(() => b.click());
        flushSync(() => restartButton()?.click());
        if (restarts !== 1) throw new Error(`${restarts} Neustarts nach zwei Tipps (erwartet 1)`);
        const after = restartButton();
        if (!after?.disabled) throw new Error('Knopf nach dem Tipp nicht gesperrt');
        if (after.textContent?.trim() !== i18n.t('version.updateReadyRestarting')) throw new Error(`Knopf zeigt „${after.textContent?.trim()}"`);
      });
      await ctx.step('dismiss', async () => {
        const cross = probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`) as HTMLButtonElement | null;
        if (!cross) throw new Error('kein Kreuz');
        flushSync(() => cross.click());
        if (entry()) throw new Error('Eintrag steht nach dem Kreuz noch');
      });
      await ctx.step('reopen', async () => {
        flushSync(() => root.render(createElement(UpdateReadyEntry, { key: 'reopen', onRestart: null })));
        const e = entry();
        if (!e) throw new Error('kein Eintrag ohne Neustart gezeichnet');
        const text = e.textContent ?? '';
        if (!text.includes(i18n.t('version.updateReadyDescReopen'))) throw new Error('Satz „App ganz schließen" fehlt');
        if (text.includes(i18n.t('version.updateReadyRestart'))) throw new Error('Knopf „Jetzt neu starten" steht, obwohl kein Neustart geht');
        if (restartButton()) throw new Error('ein Knopf außer dem Kreuz steht');
        if (!probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`)) throw new Error('kein Kreuz');
      });
    } finally {
      done();
    }
  },
});
