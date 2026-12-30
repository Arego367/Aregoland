import { keepSwipesInWindow } from '@/app/lib/window-swipe';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { AdaptiveSheet, CenteredDialog, DialogTitle } from '@/app/components/ui/AppDialog';

/**
 * 5137 (0.1, 0.1.8): a centred sheet stands where it is drawn. Renders the real
 * `AdaptiveSheet` (with a scrolling list of rows, like Kreis „Neue Gruppe")
 * and the real `CenteredDialog` in this device's engine, on the stacked layer,
 * and measures them once the open animation is over: no `translate`/`transform`
 * stays on the surface (a static translate made WebKit report every row of the
 * list as a box several rows tall, 5112), the card stands in the middle of the
 * visible area — from `sm:` for the sheet, below it at the bottom edge — and
 * the centre of every visible row hits that row and no other. Pure: nothing of
 * the person's is read or written; both surfaces are closed again.
 */
export default scenarioOf({
  id: 'connection.dialog-centre',
  texts: {
    title: 'Blätter stehen, wo sie gezeichnet sind',
    steps: {
      sheet: 'Blatt ohne Verschiebung in der Mitte',
      card: 'Dialog ohne Verschiebung in der Mitte',
      rows: 'Mitte jeder Zeile trifft diese Zeile',
      keyboard: 'Volle Liste bleibt über der Tastatur ganz im Bild',
      swipe: 'Wischen schiebt das Fenster nicht aus dem Bild',
    },
  },
  timeoutMs: 285_000,
  async run(ctx) {
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const MARK = 'testlauf-dialog-centre';
      // 5903: a hang here (kind2 hidden, no frames) left this sheet open on the
      // screen; the root now goes with the run's abort.
      const { root, done } = probeRoot(ctx.signal);
      const px = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
      const surface = () => {
        const el = document.querySelector(`.${MARK}`);
        if (!el) throw new Error('die Fläche ist nicht gezeichnet');
        return el as HTMLElement;
      };
      const rows = Array.from({ length: 12 }, (_, i) => `Zeile ${i + 1}`);
      const draw = async (kind: 'sheet' | 'card') => {
        const list = createElement('ul', { key: 'list', className: 'flex-1 overflow-y-auto divide-y divide-line', 'data-centre': 'list' },
          ...rows.map((label) => createElement('li', { key: label },
            createElement('button', { type: 'button', 'data-centre': 'row', className: 'w-full min-h-[44px] px-4 py-3 text-start' }, label))));
        const head = createElement(DialogTitle, { key: 'head', className: 'px-4 py-3 text-base font-bold' }, 'Testlauf');
        const props = { open: true, onClose: () => {}, layer: 'stacked' as const, padding: 'none' as const, ariaLabel: 'Testlauf' };
        flushSync(() => root.render(kind === 'sheet'
          ? createElement(AdaptiveSheet, { ...props, size: 'lg', className: `${MARK} flex flex-col overflow-hidden`, children: [head, list] })
          : createElement(CenteredDialog, { ...props, className: MARK, children: [head, createElement('p', { key: 'p', className: 'px-4 pb-4' }, 'Mitte')] })));
        // Open animations run 200–300 ms; measured before, the surface is still moving.
        // A slow engine (5206: kind2's WebKitGTK) may need longer than the nominal
        // time, so wait until the animations of the surface really ended, capped at 5 s.
        await new Promise((r) => setTimeout(r, 300));
        const el = document.querySelector(`.${MARK}`) as HTMLElement | null;
        const running = el?.getAnimations?.({ subtree: true }) ?? [];
        await Promise.race([
          Promise.allSettled(running.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 5_000)),
        ]);
        // 5903: a hidden window draws no frames — never wait for one unbounded.
        await Promise.race([
          new Promise((r) => requestAnimationFrame(() => r(null))),
          new Promise((r) => setTimeout(r, 1_000)),
        ]);
      };
      const still = (el: HTMLElement) => {
        const cs = getComputedStyle(el);
        for (const [prop, v] of [['translate', cs.translate], ['transform', cs.transform], ['scale', cs.scale]] as const) {
          if (v && v !== 'none') throw new Error(`nach dem Öffnen steht noch ${prop}: ${v}`);
        }
      };
      const centred = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        const top = px('--banner-row-bottom');
        const bottom = window.innerHeight - px('--kb-inset');
        const dx = r.left + r.width / 2 - window.innerWidth / 2;
        const dy = r.top + r.height / 2 - (top + bottom) / 2;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) throw new Error(`die Mitte liegt ${Math.round(dx)}/${Math.round(dy)} px daneben (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)})`);
        if (r.left < -1 || r.right > window.innerWidth + 1) throw new Error('die Fläche ragt seitlich aus dem Fenster');
      };
      try {
        await ctx.step('sheet', async () => {
          await draw('sheet');
          const el = surface();
          still(el);
          if (window.matchMedia('(min-width: 640px)').matches) centred(el);
          else {
            const r = el.getBoundingClientRect();
            const bottom = window.innerHeight - px('--kb-inset');
            if (Math.abs(r.bottom - bottom) > 2) throw new Error(`das Blatt endet bei ${Math.round(r.bottom)} statt am unteren Rand ${Math.round(bottom)}`);
          }
        });
        await ctx.step('card', async () => {
          await draw('card');
          const el = surface();
          still(el);
          centred(el);
        });
        await ctx.step('rows', async () => {
          await draw('sheet');
          const list = surface().querySelector('[data-centre="list"]');
          if (!list) throw new Error('keine Liste im Blatt');
          const box = list.getBoundingClientRect();
          let hit = 0;
          for (const b of list.querySelectorAll<HTMLElement>('[data-centre="row"]')) {
            const r = b.getBoundingClientRect();
            if (r.height > 120) throw new Error(`„${b.textContent}" ist ${Math.round(r.height)} px hoch`);
            // 5434: 1 px slack — a fractional scale (kind2's WebKitGTK) snaps the
            // row and the list box to different sub-pixels at the edges.
            if (r.top < box.top - 1 || r.bottom > box.bottom + 1) continue; // scrolled out of the list
            const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            const got = at?.closest('[data-centre="row"]');
            // 5534: an in-app toast (z-300, top centre) stands above every surface by design;
            // a real incoming request on the device may cover a row — not the sheet's fault.
            if (got !== b && at?.closest('[data-app-toast]')) continue;
            if (got !== b) {
              // 5263: name what covers the row (tag, class, text) so a one-off overlay is identifiable.
              const who = at ? `${at.tagName}${at.className && typeof at.className === 'string' ? `.${at.className.trim().split(/\s+/).slice(0, 4).join('.')}` : ''}${at.closest(`.${MARK}`) ? ' (im Blatt)' : ' (außerhalb des Blatts)'} „${(at.textContent ?? '').trim().slice(0, 40)}"` : 'nichts';
              throw new Error(`die Mitte von „${b.textContent}" trifft ${got ? `„${got.textContent}"` : who}`);
            }
            hit++;
          }
          if (!hit) {
            // 5434: name the measures so a red says whether the list collapsed or the window is too low.
            const first = list.querySelector<HTMLElement>('[data-centre="row"]')?.getBoundingClientRect();
            const sr = surface().getBoundingClientRect();
            const n = (v: number) => Math.round(v * 10) / 10;
            throw new Error(`keine Zeile sichtbar (Fenster ${window.innerWidth}×${window.innerHeight} @${n(window.devicePixelRatio)}, Blatt ${n(sr.top)}–${n(sr.bottom)}, Liste ${n(box.top)}–${n(box.bottom)}, Zeile 1 ${first ? `${n(first.top)}–${n(first.bottom)}` : 'fehlt'})`);
          }
        });
        // 6882: with the keyboard open a full dialog grew past the top of the screen
        // (weather city search): the window's own height limit had replaced the cap
        // that takes the keyboard off. The keyboard is stood in for by its inset; the
        // caller asks for a height of its own in both ways a caller can.
        await ctx.step('keyboard', async () => {
          const html = document.documentElement;
          const before = html.style.getPropertyValue('--kb-inset');
          const inset = Math.round(window.innerHeight * 0.45);
          const rowBefore = html.style.getPropertyValue('--banner-row-bottom');
          // 6882e: beside the real hint row also a tall one (an iPhone SE with the test
          // app's row): the card must USE what is left, not shrink to its floor.
          const tall = Math.round(window.innerHeight * 0.22);
          try {
           for (const row of [null, tall]) {
            for (const wish of ['', '[--sheet-max:80vh]', 'max-h-[80vh]']) {
              for (const [name, Surface] of [['Dialog', CenteredDialog], ['Blatt', AdaptiveSheet]] as const) {
                html.style.setProperty('--kb-inset', `${inset}px`);
                if (row !== null) html.style.setProperty('--banner-row-bottom', `${row}px`);
                flushSync(() => root.render(createElement(Surface, {
                  open: true, onClose: () => {}, layer: 'stacked', padding: 'none', ariaLabel: 'Testlauf',
                  className: `${MARK} flex flex-col overflow-hidden ${wish}`,
                  children: [
                    createElement(DialogTitle, { key: 'head', className: 'shrink-0 px-4 py-3 text-base font-bold', 'data-centre': 'head' } as never, 'Testlauf'),
                    createElement('ul', { key: 'list', className: 'flex-1 overflow-y-auto', 'data-centre': 'list' },
                      ...Array.from({ length: 40 }, (_, i) => createElement('li', { key: i, className: 'min-h-[44px] px-4 py-3' }, `Zeile ${i + 1}`))),
                  ],
                })));
                await new Promise((r) => setTimeout(r, 300));
                const el = surface();
                await Promise.race([
                  Promise.allSettled((el.getAnimations?.({ subtree: true }) ?? []).map((a) => a.finished)),
                  new Promise((r) => setTimeout(r, 2_000)),
                ]);
                const r = el.getBoundingClientRect();
                const top = px('--banner-row-bottom');
                const bottom = window.innerHeight - inset;
                // A window too low for the 6rem floor cannot hold it; nothing to measure there.
                if (bottom - top < 110) continue;
                if (r.top < top - 1 || r.bottom > bottom + 1) {
                  throw new Error(`${name}${wish ? ` mit ${wish}` : ''} steht bei ${Math.round(r.top)}–${Math.round(r.bottom)}, frei ist ${Math.round(top)}–${Math.round(bottom)}`);
                }
                // 40 rows always fill the card; 24 px slack for the air around it.
                const least = Math.min(bottom - top, window.innerHeight * 0.8) - 24;
                if (row !== null && r.height < least) {
                  throw new Error(`${name}${wish ? ` mit ${wish}` : ''} ist nur ${Math.round(r.height)} px hoch, frei sind ${Math.round(bottom - top)}`);
                }
              }
            }
           }
          } finally {
            if (rowBefore) html.style.setProperty('--banner-row-bottom', rowBefore);
            else html.style.removeProperty('--banner-row-bottom');
            if (before) html.style.setProperty('--kb-inset', before);
            else html.style.removeProperty('--kb-inset');
          }
        });
        // 6882k: a swipe with the keyboard open pushed the page, and the window with it,
        // off the top. No real keyboard here: the pushed area is stood in for by its
        // edges, the swipe by made-up touches: plain events carrying the touch list, because
        // Linux WebKit names `Touch` but refuses `new Touch()`, and desktop Safari has none (7026).
        await ctx.step('swipe', async () => {
          await draw('sheet');
          const html = document.documentElement;
          const pushed = Math.round(window.innerHeight * 0.4);
          const before = html.style.getPropertyValue('--vv-top');
          try {
            html.style.setProperty('--vv-top', `${pushed}px`);
            // The surface glides to its new place (`duration-300`).
            await new Promise((r) => setTimeout(r, 600));
            const r = surface().getBoundingClientRect();
            if (window.innerHeight - pushed >= 110 && r.top < pushed - 1) {
              throw new Error(`das Blatt beginnt bei ${Math.round(r.top)}, zu sehen ist erst ab ${pushed}`);
            }
            // 6911: the app itself follows too; its header used to stay above the screen.
            const shell = document.body.getBoundingClientRect();
            const end = window.innerHeight - px('--kb-inset');
            if (Math.abs(shell.top - pushed) > 2 || Math.abs(shell.bottom - end) > 2) {
              throw new Error(`die App steht bei ${Math.round(shell.top)}–${Math.round(shell.bottom)}, zu sehen ist ${pushed}–${Math.round(end)}`);
            }
          } finally {
            if (before) html.style.setProperty('--vv-top', before);
            else html.style.removeProperty('--vv-top');
          }
          const box = document.createElement('div');
          box.style.cssText = 'position:fixed;left:-10000px;top:0;width:200px;height:200px';
          box.innerHTML = '<p>Fuß</p><div style="height:100px;overflow-y:auto"><div style="height:600px">Liste</div></div>';
          document.body.append(box);
          const undo = keepSwipesInWindow(box, () => true);
          try {
            const foot = box.children[0] as HTMLElement;
            const list = box.children[1] as HTMLElement;
            const row = list.children[0] as HTMLElement;
            /** Moves a finger up by 40 px; true = the page does not get the swipe. */
            const swipe = (target: HTMLElement): boolean => {
              const send = (type: string, y: number) => {
                const touch = { identifier: 1, target, clientX: 50, clientY: y };
                const on = type === 'touchend' ? [] : [touch];
                const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: on, targetTouches: on, changedTouches: [touch] });
                return !target.dispatchEvent(event);
              };
              send('touchstart', 90);
              const kept = send('touchmove', 50);
              send('touchend', 50);
              return kept;
            };
            if (!swipe(foot)) throw new Error('ein Wischen neben der Liste bewegt die Seite');
            const kept = swipe(row);
            if (kept && list.scrollTop < 30) throw new Error(`die Liste rollt nicht mit (${Math.round(list.scrollTop)} px)`);
            if (!kept && CSS.supports('-webkit-touch-callout', 'none')) throw new Error('das iPhone bekommt das Wischen auf der Liste für die Seite');
            list.scrollTop = 500;
            if (!swipe(row)) throw new Error('am Ende der Liste bewegt ein Wischen die Seite');
          } finally {
            undo();
            box.remove();
          }
        });
      } finally {
        done();
      }
    });
  },
});
