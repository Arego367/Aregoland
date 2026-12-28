import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { SwipeArea } from '@/app/components/ui/Swipe';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4935 (card 0.1.55 „Mouse wheel", 5.70): the mouse wheel pages where only a
 * swipe did. Renders the swipe area (`SwipeArea`) off-screen in this device's
 * bundle and turns the wheel over it: the plain wheel pages when nothing
 * scrolls (down forward, up back), a burst of wheel events is one step, over a
 * list that scrolls the plain wheel stays the list's while Umschalt + Rad and
 * the wheel across still page, an input field keeps its wheel. Pure: nothing
 * of the person's is read or written.
 */
export default scenarioOf({
  id: 'calendar.wheel',
  timeoutMs: 15_000,
  async run(ctx) {
    const quiet = () => new Promise((r) => setTimeout(r, 320));
    const mount = (rolls: boolean) => {
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;height:400px;visibility:hidden');
      const got: number[] = [];
      flushSync(() => root.render(createElement(SwipeArea, {
        style: { height: '400px', display: 'flex', flexDirection: 'column' },
        onSwipe: (d: -1 | 1) => { got.push(d); },
      }, createElement('div', { 'data-wheel': 'list', style: { flex: 1, minHeight: 0, overflowY: 'auto' } },
        createElement('div', { 'data-wheel': 'spot', style: { height: '100px' } }),
        createElement('input', { 'data-wheel': 'field' }),
        rolls ? createElement('div', { style: { height: '2000px' } }) : null,
      ))));
      const at = (name: string) => host.querySelector(`[data-wheel="${name}"]`)!;
      const turn = (name: string, init: WheelEventInit) => {
        const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
        at(name).dispatchEvent(e);
        return e.defaultPrevented;
      };
      return { got, turn, done };
    };
    await ctx.step('plain', async () => {
      const m = mount(false);
      try {
        m.turn('spot', { deltaY: 100 });
        await quiet();
        m.turn('spot', { deltaY: -100 });
        if (m.got.join() !== '1,-1') throw new Error(`Rad runter, hoch blätterte ${JSON.stringify(m.got)}`);
      } finally { m.done(); }
    });
    await ctx.step('burst', async () => {
      const m = mount(false);
      try {
        for (let i = 0; i < 8; i++) m.turn('spot', { deltaY: 30 });
        await quiet();
        if (m.got.length !== 1) throw new Error(`ein Schwall blätterte ${m.got.length}-mal`);
        m.turn('spot', { deltaY: 10 });
        await quiet();
        if (m.got.length !== 1) throw new Error('ein Zucken blätterte');
      } finally { m.done(); }
    });
    await ctx.step('held', async () => {
      const m = mount(true);
      try {
        if (m.turn('spot', { deltaY: 100 }) || m.got.length) throw new Error('das Rad über einer rollenden Liste blätterte');
        m.turn('spot', { deltaY: 100, shiftKey: true });
        await quiet();
        if (m.got.join() !== '1') throw new Error(`Umschalt + Rad blätterte ${JSON.stringify(m.got)}`);
      } finally { m.done(); }
    });
    await ctx.step('across', async () => {
      const m = mount(true);
      try {
        m.turn('spot', { deltaX: -100 });
        await quiet();
        if (m.got.join() !== '-1') throw new Error(`das Rad quer blätterte ${JSON.stringify(m.got)}`);
        m.turn('field', { deltaX: 100 });
        await quiet();
        if (m.got.length !== 1) throw new Error('das Rad über dem Eingabefeld blätterte');
      } finally { m.done(); }
    });
  },
});
