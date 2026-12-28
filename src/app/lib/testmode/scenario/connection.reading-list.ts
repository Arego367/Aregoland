import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { useReadPhase, READ_LATE_AFTER_MS } from '@/app/hooks/use-read-phase';
import ReadingPlaceholder from '@/app/components/ReadingPlaceholder';
import { createElement, useState } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4433ae (card 0.1.116): the grey placeholder of a list that is still being
 * read, on this device — a list of its own, unseen over the page (opacity 0,
 * no pointer), whose read the scenario ends by hand. Steps: `quiet` — a read
 * that ends within 150 ms shows no placeholder at all; `grey` — a slower one
 * shows the grey rows (aria-busy, pulsing) and the list the instant it ends;
 * `late` — past 10 s the notice „Die Liste ist noch nicht gelesen." with
 * „Neu laden" stands instead, and the list replaces it when the read ends.
 * A busy device's timers fire late (4671): early is red, late within 5 s green.
 * Pure: nothing stored, nothing sent.
 */
/** 4671: how long a busy device may take past the 150 ms before the grey rows must stand. */
const READ_GREY_BOUND_MS = 5_000;

/** The card's own 150 ms (0.1.116) — not the hook's constant, so a hook that shows grey at once is caught. */
const CARD_GREY_AFTER_MS = 150;

export default scenarioOf({
  id: 'connection.reading-list',
  texts: {
    title: 'Graue Platzhalter beim Lesen einer Liste',
    steps: {
      quiet: 'Schnelles Lesen zeigt nichts dazwischen',
      grey: 'Langsames Lesen zeigt graue Zeilen, dann sofort die Liste',
      late: 'Nach 10 Sekunden steht der Hinweis mit „Neu laden“',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:0;top:0;width:320px;height:400px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1', { 'aria-hidden': 'true' });
    let setReading: (v: boolean) => void = () => {};
    const List = () => {
      const [reading, set] = useState(false);
      setReading = set;
      const phase = useReadPhase(reading);
      return reading
        ? (phase === 'idle' ? null : createElement(ReadingPlaceholder, { phase, shape: 'rows', count: 3 }))
        : createElement('div', { 'data-probe-list': '1' });
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const grey = () => host.querySelector('[data-reading-placeholder]');
    try {
      flushSync(() => root.render(createElement(List)));
      // 4671: a busy device (kind, Android) fires the 150 ms timer late — so
      // every step judges by when a thing appeared, not by what stands at a
      // fixed wall-clock moment: early is red, late within a bound is green.
      await ctx.step('quiet', async () => {
        let seenAfter = -1;
        let startedAt = 0;
        const obs = new MutationObserver(() => { if (seenAfter < 0 && grey()) seenAfter = performance.now() - startedAt; });
        obs.observe(host, { childList: true, subtree: true });
        startedAt = performance.now();
        flushSync(() => setReading(true));
        await wait(60);
        flushSync(() => setReading(false));
        await wait(250);
        obs.disconnect();
        if (seenAfter >= 0 && seenAfter < CARD_GREY_AFTER_MS) throw new Error(`ein Lesen unter 150 ms hat graue Zeilen gezeigt (nach ${Math.round(seenAfter)} ms)`);
      });
      await ctx.step('grey', async () => {
        const startedAt = performance.now();
        flushSync(() => setReading(true));
        let g = grey();
        while (!g && performance.now() - startedAt < READ_GREY_BOUND_MS) { await wait(20); g = grey(); }
        if (!g) throw new Error(`nach ${READ_GREY_BOUND_MS / 1000} s Lesen stehen keine grauen Zeilen`);
        if (g.getAttribute('aria-busy') !== 'true') throw new Error('die Liste sagt nicht aria-busy');
        if (!g.querySelector('.animate-pulse')) throw new Error('die grauen Zeilen pulsieren nicht');
        flushSync(() => setReading(false));
        if (grey() || !host.querySelector('[data-probe-list]')) throw new Error('nach dem Lesen steht nicht sofort die Liste');
      });
      await ctx.step('late', async () => {
        const title = i18n.t('common.readingLateTitle');
        const startedAt = performance.now();
        flushSync(() => setReading(true));
        let shownAfter = -1;
        while (performance.now() - startedAt < READ_LATE_AFTER_MS + READ_GREY_BOUND_MS) {
          await wait(100);
          if ((host.textContent ?? '').includes(title)) { shownAfter = performance.now() - startedAt; break; }
        }
        if (shownAfter < 0) throw new Error(`nach ${(READ_LATE_AFTER_MS + READ_GREY_BOUND_MS) / 1000} s steht der Hinweis nicht`);
        if (shownAfter < READ_LATE_AFTER_MS) throw new Error(`der Hinweis kam schon nach ${Math.round(shownAfter)} ms, nicht erst nach 10 s`);
        if (!host.querySelector('button')) throw new Error('der Hinweis hat keinen Knopf „Neu laden"');
        flushSync(() => setReading(false));
        if (!host.querySelector('[data-probe-list]')) throw new Error('das späte Ende ersetzt den Hinweis nicht');
      });
    } finally {
      done();
    }
  },
});
