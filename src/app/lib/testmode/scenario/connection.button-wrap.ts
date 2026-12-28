import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import Button from '@/app/components/Button';

/**
 * 5900 (0.1.7): a button label never runs past its button. Renders the real
 * `Button` in this device's engine: three `flex-1` buttons sharing one row as
 * wide as a 390-px phone's sheet (342 px) — a long phrase, one long German
 * word, a short label — the form that ran „…eder in Betrieb nehm…" past both
 * edges (5356ce). Each label must stay inside its button (it wraps instead),
 * the row must not run past its width, and every button keeps its 44 × 44 tap
 * floor. Pure: nothing of the person's is read or written; the probe stands
 * off-screen and is removed again.
 */
export default scenarioOf({
  id: 'connection.button-wrap',
  texts: {
    title: 'Knopf-Beschriftungen bleiben im Knopf',
    steps: {
      row: 'Langer Satz bricht im halben Knopf um',
      word: 'Langes Wort bricht im Knopf um',
      tap: 'Jeder Knopf bleibt mindestens 44 × 44 groß',
      lines: 'Knöpfe der unteren Leiste brechen bei großer Schrift kein Wort',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:358px;');
    const labels = ['Wieder in Betrieb nehmen', 'Wiederherstellungsschlüsselverwaltung', 'Notfall'];
    const draw = async () => {
      flushSync(() => root.render(createElement('div', { 'data-wrap': 'row', style: { display: 'flex', gap: 8, width: 342 } },
        ...labels.map((label, i) => createElement(Button, { key: label, size: i === 1 ? 'sm' : 'md', className: 'flex-1', 'data-wrap': 'button' } as never, label)))));
      // Fonts and layout settle within a frame; a hidden window draws none (5903).
      await Promise.race([
        new Promise((r) => requestAnimationFrame(() => r(null))),
        new Promise((r) => setTimeout(r, 1_000)),
      ]);
    };
    const buttons = () => Array.from(host.querySelectorAll<HTMLElement>('[data-wrap="button"]'));
    const past = (el: HTMLElement) => el.scrollWidth - el.clientWidth;
    try {
      await ctx.step('row', async () => {
        await draw();
        const row = host.querySelector<HTMLElement>('[data-wrap="row"]');
        if (!row || buttons().length !== 3) throw new Error('die Knopf-Reihe ist nicht gezeichnet');
        const over = past(row);
        if (over > 1) throw new Error(`die Reihe läuft ${over} px über ihre Breite`);
        const first = buttons()[0];
        if (past(first) > 1) throw new Error(`„${labels[0]}" läuft ${past(first)} px über seinen Knopf`);
        const lines = Math.round(first.getBoundingClientRect().height);
        ctx.figures?.({ phraseHeight: lines });
      });
      await ctx.step('word', async () => {
        const word = buttons()[1];
        if (!word) throw new Error('der Knopf mit dem langen Wort fehlt');
        if (past(word) > 1) throw new Error(`„${labels[1]}" läuft ${past(word)} px über seinen Knopf`);
      });
      await ctx.step('tap', async () => {
        for (const b of buttons()) {
          const r = b.getBoundingClientRect();
          if (r.width < 43.5 || r.height < 43.5) throw new Error(`„${b.textContent}" misst nur ${Math.round(r.width)}×${Math.round(r.height)} px`);
        }
      });
      // 7050: the bottom bar's row keeps every word whole, also at double text size.
      await ctx.step('lines', async () => {
        const { checkButtonLines } = await import('@/app/lib/testmode/button-lines-check');
        await checkButtonLines(ctx.signal);
      });
    } finally {
      done();
    }
  },
});
