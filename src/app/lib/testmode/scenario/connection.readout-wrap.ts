import { scenarioOf } from '@/app/lib/testmode/scenarios';
import ReadoutField from '@/app/components/ReadoutField';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 6391 (0.1.46): a long line in the readout box wraps on a phone instead of
 * running past the edge. Renders the real `ReadoutField` 360 px wide (a phone)
 * with a delivery dump: a short line and a long „nest hand-over device=… way=…
 * card=…" line. The box must not scroll sideways, the long line must wrap with
 * its continuation 4 characters in (hanging indent) and end inside the box,
 * both line starts stand in one column, and „Kopieren" hands out the text
 * exactly as given — no inserted breaks. Pure: nothing of the person's is read
 * or written; the clipboard is stood in for during the copy only; the probe
 * stands off-screen and is removed again.
 */
export default scenarioOf({
  id: 'connection.readout-wrap',
  texts: {
    title: 'Lange Zeilen im Diagnose-Kasten brechen um',
    steps: {
      draw: 'Kasten steht Zeile für Zeile auf Handy-Breite',
      'no-sideways': 'Kasten scrollt nicht seitwärts',
      wrap: 'Lange Zeile bricht um, Fortsetzung 4 Zeichen eingerückt, Ende im Kasten',
      copy: 'Kopieren gibt den Text ohne eingefügte Umbrüche heraus',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
    const short = '12:00:01.234  +12ms  delivery start';
    const long = '12:00:01.250  +16ms  nest hand-over device=AC-7f3a9c2e81b44d0f9e6a5b3c2d1e0f98 way=nest-line card=3f9e1a7c-55b2-4c81-9d0e-6a2b7c4d8e1f done';
    const value = `${short}\n${long}`;
    const pre = () => host.querySelector<HTMLElement>('pre');
    const lineOf = (i: number) => pre()?.querySelectorAll<HTMLElement>(':scope > span')[i] ?? null;
    try {
      await ctx.step('draw', async () => {
        flushSync(() => root.render(createElement(ReadoutField, { value, label: 'Probe', rows: 12 })));
        await Promise.race([
          new Promise((r) => requestAnimationFrame(() => r(null))),
          new Promise((r) => setTimeout(r, 1_000)),
        ]);
        if (!pre() || !lineOf(1)) throw new Error('the readout box is not drawn line by line');
      });
      await ctx.step('no-sideways', async () => {
        const box = pre()!;
        const over = box.scrollWidth - box.clientWidth;
        if (over > 1) throw new Error(`the box runs ${over} px past its width (sideways scroll)`);
      });
      await ctx.step('wrap', async () => {
        const box = pre()!;
        const span = lineOf(1)!;
        const text = span.firstChild;
        if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error('the long line has no text');
        const range = document.createRange();
        range.selectNodeContents(text);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (rects.length < 2) throw new Error(`the long line stands on ${rects.length} line(s) — it does not wrap`);
        const one = document.createRange();
        one.setStart(text, 0);
        one.setEnd(text, 1);
        const ch = one.getBoundingClientRect().width;
        const indent = (rects[1].left - rects[0].left) / ch;
        if (Math.abs(indent - 4) > 0.5) throw new Error(`the continuation stands ${indent.toFixed(1)} characters in, not 4`);
        const last = document.createRange();
        last.setStart(text, long.length - 1);
        last.setEnd(text, long.length);
        const end = last.getBoundingClientRect();
        const inner = box.getBoundingClientRect();
        if (end.right > inner.right - box.clientLeft + 0.5) throw new Error('the end of the long line stands past the box edge');
        const first = document.createRange();
        first.selectNodeContents(lineOf(0)!.firstChild!);
        const shortLeft = first.getClientRects()[0]?.left ?? NaN;
        if (Math.abs(shortLeft - rects[0].left) > 0.5) throw new Error('the two line starts do not stand in one column');
        ctx.figures?.({ wrappedLines: rects.length });
      });
      await ctx.step('copy', async () => {
        const nav = navigator as Navigator & { clipboard?: Clipboard };
        const seen: { text: string | null } = { text: null };
        const stand = async (t: string) => { seen.text = t; };
        const had = nav.clipboard;
        const slot = had as unknown as { writeText?: (t: string) => Promise<void> } | undefined;
        const own = slot ? Object.prototype.hasOwnProperty.call(slot, 'writeText') : false;
        const prev = own ? slot!.writeText : undefined;
        if (had) (had as unknown as { writeText: (t: string) => Promise<void> }).writeText = stand;
        else Object.defineProperty(navigator, 'clipboard', { value: { writeText: stand }, configurable: true });
        try {
          const btn = [...host.querySelectorAll<HTMLButtonElement>('button')][0];
          if (!btn) throw new Error('the copy button is missing');
          btn.click();
          await new Promise((r) => setTimeout(r, 50));
        } finally {
          if (slot) { if (own) slot.writeText = prev; else delete slot.writeText; }
          else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
        }
        const got = seen.text;
        if (got !== value) throw new Error(`copy handed out ${got === null ? 'nothing' : `${got.length} chars that differ from the stored ${value.length}`}`);
      });
    } finally {
      done();
    }
  },
});
