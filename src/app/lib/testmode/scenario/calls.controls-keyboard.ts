import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement, useRef, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import CallControlsLayer from '@/app/components/CallControlsLayer';
import { useCallControlsAutoHide } from '@/app/hooks/use-call-controls-auto-hide';

/**
 * 6735: the controls of a running video call (house, group and 1:1 call) hide
 * after a while, but stay reachable by keyboard and screen reader. Draws the
 * shared layer with the shared auto-hide off screen (a short delay instead of
 * 3–4 s): `hidden` — after the delay the layer is hidden, its button still in
 * the page and taps pass through; `key` — a key anywhere brings it back;
 * `focus` — focus on its button brings it back and keeps it while it sits
 * there, and it hides again once focus leaves; in a window without system
 * focus the step sends the focusin the browser holds back (6777). Nothing
 * stored or sent.
 */
function ControlsProbe6735({ delayMs }: { delayMs: number }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const { visible, show } = useCallControlsAutoHide(ref, true, delayMs);
  return createElement('div', { ref, onClick: show },
    createElement(CallControlsLayer, {
      shown: visible,
      offsetY: 40,
      children: createElement('button', { type: 'button', 'data-probe-6735': 'hangup' }, 'Testlauf'),
    }));
}

export default scenarioOf({
  id: 'calls.controls-keyboard',
  texts: {
    title: 'Anruf-Knöpfe – mit Tastatur und Vorleser erreichbar',
    steps: {
      hidden: 'Ausgeblendet bleiben die Knöpfe erreichbar',
      key: 'Eine Taste blendet die Knöpfe ein',
      focus: 'Fokus auf einem Knopf hält sie sichtbar',
    },
  },
  timeoutMs: 255_000,
  async run(ctx) {
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const delayMs = 200;
      const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
      const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Focusable, so not visibility:hidden — off screen and see-through instead.
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;opacity:0');
      try {
        flushSync(() => root.render(createElement(ControlsProbe6735, { delayMs })));
        const layer = () => host.querySelector<HTMLElement>('[data-probe-6735]')?.parentElement ?? null;
        const button = () => host.querySelector<HTMLButtonElement>('[data-probe-6735]');
        const hidden = () => layer()?.getAttribute('data-controls-hidden') === 'true';
        await ctx.step('hidden', async () => {
          if (hidden()) throw new Error('hidden right at the start');
          await wait(delayMs + 300);
          if (!hidden()) throw new Error('did not hide after the delay');
          if (!button()) throw new Error('the button left the page while hidden');
          const pe = getComputedStyle(layer()!).pointerEvents;
          if (pe !== 'none') throw new Error(`hidden layer still catches taps (pointer-events ${pe})`);
        });
        await ctx.step('key', async () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
          await wait(50);
          if (hidden()) throw new Error('a key did not show the controls');
          await wait(delayMs + 300);
          if (!hidden()) throw new Error('did not hide again after the key');
        });
        await ctx.step('focus', async () => {
          let focusins = 0;
          const count = () => { focusins += 1; };
          host.addEventListener('focusin', count);
          try {
            button()!.focus();
            await wait(50);
            if (document.activeElement !== button()) throw new Error('the hidden button takes no focus');
            // 6777: without system focus the browser holds focusin back until the window gets it.
            const windowFocus = document.hasFocus();
            const native = focusins;
            if (!windowFocus && native === 0) {
              button()!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
              await wait(50);
            }
            if (hidden()) throw new Error(`focus did not show the controls (window focus ${windowFocus}, focusin ${native})`);
          } finally {
            host.removeEventListener('focusin', count);
          }
          await wait(delayMs * 2 + 300);
          if (hidden()) throw new Error('hid while focus sat on the button');
          button()!.blur();
          await wait(delayMs + 300);
          if (!hidden()) throw new Error('did not hide after focus left');
        });
      } finally {
        done();
        try { before?.focus(); } catch { /* the page moved on */ }
      }
    });
  },
});
