import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import SelectField from '@/app/components/SelectField';

/**
 * 3576au: a finger opens a selection field on tap, not on touch-down (0.1.32,
 * 0.1.33). On the Galaxy every swipe over the „Neue Aufgabe" sheet set down on
 * a field, opened it, and its catch cloth swallowed the scroll. This renders a
 * field in this device's bundle off-screen and sends it the pointer events of
 * a finger that starts to scroll (down, cancel), of a tap (down, up, click) and
 * of a mouse press, and reads whether it stood open after each.
 */
export default scenarioOf({
  id: 'connection.select-touch',
  texts: {
    title: 'Auswahlfeld öffnet beim Tippen',
    steps: {
      scroll: 'Aufgesetzter Finger öffnet nichts',
      tap: 'Tippen öffnet das Feld',
      mouse: 'Mausdruck öffnet das Feld',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
    const draw = () => flushSync(() => root.render(createElement(SelectField<string>, {
      value: 'a', onChange: () => {}, ariaLabel: 'Testlauf',
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
    })));
    const field = () => {
      const b = probe.querySelector('button[aria-haspopup]');
      if (!b) throw new Error('kein Auswahlfeld gezeichnet');
      return b as HTMLButtonElement;
    };
    const send = (type: string, pointerType: string) => {
      const init = { bubbles: true, cancelable: true, pointerType, isPrimary: true, pointerId: 7, button: 0, buttons: type === 'pointerdown' ? 1 : 0 };
      field().dispatchEvent(type === 'click' ? new MouseEvent('click', { bubbles: true, cancelable: true }) : new PointerEvent(type, init));
    };
    const settle = () => new Promise((r) => setTimeout(r, 50));
    const open = () => field().getAttribute('aria-expanded') === 'true';
    const fresh = async () => { root.render(createElement('div')); await settle(); draw(); await settle(); };
    try {
      draw();
      await ctx.step('scroll', async () => {
        send('pointerdown', 'touch');
        await settle();
        send('pointercancel', 'touch');
        await settle();
        if (open()) throw new Error('ein aufgesetzter Finger hat das Feld geöffnet');
      });
      await ctx.step('tap', async () => {
        await fresh();
        send('pointerdown', 'touch');
        send('pointerup', 'touch');
        send('click', 'touch');
        await settle();
        if (!open()) throw new Error('ein Tippen hat das Feld nicht geöffnet');
      });
      await ctx.step('mouse', async () => {
        await fresh();
        send('pointerdown', 'mouse');
        await settle();
        if (!open()) throw new Error('ein Mausdruck hat das Feld nicht geöffnet');
      });
    } finally {
      done();
    }
  },
});
