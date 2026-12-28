import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import ReadingPlaceholder from '@/app/components/ReadingPlaceholder';
import LiveRegion from '@/app/components/LiveRegion';
import InlineError from '@/app/components/InlineError';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 5969 (0.1.13, 0.1.64): an announcement that appears is announced. A reader
 * speaks a live region only when its CONTENT changes while it already stands;
 * one that comes together with its text stays silent. Renders the real
 * `LiveRegion`, `InlineError` and `ReadingPlaceholder` in this device's
 * engine: the empty region already stands with its role and takes no room
 * (`empty:sr-only`), and when the text comes it lands in the SAME node with
 * the SAME role — never a new node, never a role switched on. Pure: nothing
 * of the person's is read or written; the probe stands off-screen.
 */
export default scenarioOf({
  id: 'connection.live-region',
  texts: {
    title: 'Ansagen werden vorgelesen',
    steps: {
      frame: 'Leerer Ansage-Bereich steht schon, Text kommt hinein',
      error: 'Fehlerzeile steht schon, Fehler kommt hinein',
      late: 'Lade-Hinweis kommt in denselben Bereich',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;');
    const draw = (el: ReturnType<typeof createElement>) => flushSync(() => root.render(el));
    const region = (role: string): HTMLElement => {
      const el = host.querySelector<HTMLElement>(`[role="${role}"]`);
      if (!el) throw new Error(`keine Region mit role="${role}" steht`);
      return el;
    };
    const hidden = (el: HTMLElement) => {
      const cs = getComputedStyle(el);
      return cs.position === 'absolute' && el.getBoundingClientRect().width <= 1;
    };
    const same = (before: HTMLElement, role: string, live: string, text: string) => {
      const after = region(role);
      if (after !== before) throw new Error('die Region wurde mit dem Text neu eingehängt — sie bleibt stumm');
      if (after.getAttribute('aria-live') !== live) throw new Error(`aria-live ist „${after.getAttribute('aria-live')}" statt „${live}"`);
      if (!(after.textContent ?? '').includes(text)) throw new Error(`der Text „${text}" steht nicht in der Region`);
      if (hidden(after)) throw new Error('die gefüllte Region ist noch unsichtbar (sr-only)');
    };
    try {
      await ctx.step('frame', async () => {
        draw(createElement(LiveRegion, { tone: 'polite' }, null));
        const before = region('status');
        if (before.getAttribute('aria-live') !== 'polite') throw new Error('die leere Region sagt nicht aria-live="polite"');
        if (!hidden(before)) throw new Error(`die leere Region nimmt Platz ein (${Math.round(before.getBoundingClientRect().width)} px breit)`);
        draw(createElement(LiveRegion, { tone: 'polite' }, createElement('p', null, 'Ansage')));
        same(before, 'status', 'polite', 'Ansage');
      });
      await ctx.step('error', async () => {
        draw(createElement(InlineError, null, null));
        const before = region('alert');
        if (!hidden(before)) throw new Error('die leere Fehlerzeile nimmt Platz ein');
        draw(createElement(InlineError, null, 'Speichern ging nicht'));
        same(before, 'alert', 'assertive', 'Speichern ging nicht');
      });
      await ctx.step('late', async () => {
        draw(createElement(ReadingPlaceholder, { phase: 'grey', shape: 'rows', count: 2 }));
        const before = region('status');
        if (!before.querySelector('[data-reading-placeholder]')) throw new Error('die grauen Zeilen stehen nicht in der Region');
        const title = i18n.t('common.readingLateTitle');
        draw(createElement(ReadingPlaceholder, { phase: 'late', shape: 'rows', count: 2 }));
        same(before, 'status', 'polite', title);
      });
    } finally {
      done();
    }
  },
});
