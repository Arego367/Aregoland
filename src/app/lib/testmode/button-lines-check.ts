/**
 * 7050 (card 0.1.124) — the buttons side by side in a page's bottom bar keep
 * their words whole, also at the largest text. The real `PageBarRow` is drawn
 * with the real `Button` and the app's own words in the language that is on:
 * delete and duplicate (appointment, task) and the contact page's three, on
 * phones 320, 360 and 384 px wide, with the text at 1, 1.5 and 2 times its
 * size. Buttons share a line only while each label stands on one line; every
 * line is filled and the order stays. Nothing of the person's is read, nothing
 * is stored or sent; the probe stands off-screen.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { Ban, Copy, Flag, Trash2, type LucideIcon } from 'lucide-react';
import i18n from '@/i18n/i18n';
import Button from '@/app/components/Button';
import { PageBarRow } from '@/app/components/PageBar';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const WIDTHS = [320, 360, 384];
const SIZES = [1, 1.5, 2];
/** The page's edge on both sides (`SCREEN_EDGE`). */
const EDGES = 32;
const SLACK = 1;

type Label = { icon: LucideIcon; key: string; tight?: boolean };
const ROWS: Label[][] = [
  [{ icon: Trash2, key: 'common.delete' }, { icon: Copy, key: 'calendar.duplicate' }],
  [
    { icon: Trash2, key: 'common.delete', tight: true },
    { icon: Ban, key: 'people.blockContact', tight: true },
    { icon: Flag, key: 'contactDetail.report', tight: true },
  ],
];

/** The lines a piece of text stands on, by the tops of its boxes. */
function linesOf(range: Range): number {
  const tops: number[] = [];
  for (const r of Array.from(range.getClientRects())) {
    if (r.width > 0 && !tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top);
  }
  return tops.length;
}

/** The width a word needs on one line, in the button's own font. */
function widthOf(word: string, button: HTMLElement): number {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;white-space:nowrap';
  probe.textContent = word;
  button.append(probe);
  const { width } = probe.getBoundingClientRect();
  probe.remove();
  return width;
}

/** Red when a word of the button is split although it would fit on a line of its own over the full width `room`. */
function wordsWhole(button: HTMLElement, room: number, where: string): number {
  const css = getComputedStyle(button);
  const icon = button.querySelector('svg')?.getBoundingClientRect().width ?? 0;
  const line = room - icon - (parseFloat(css.columnGap) || 0)
    - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth);
  const walk = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  let lines = 0;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.textContent ?? '';
    if (!text.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    lines = Math.max(lines, linesOf(range));
    for (const word of text.matchAll(/\S+/g)) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      if (linesOf(range) > 1 && widthOf(word[0], button) <= line) throw new Error(`${where}: „${word[0]}“ bricht mitten im Wort`);
    }
  }
  return lines;
}

export async function checkButtonLines(signal: AbortSignal): Promise<void> {
  const { root, host, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
  try {
    // The size the button's text has on this device, before it is enlarged here.
    flushSync(() => root.render(createElement(Button, { variant: 'secondary' }, 'x')));
    const own = parseFloat(getComputedStyle(host.querySelector('button')!).fontSize);
    for (const labels of ROWS) {
      for (const size of SIZES) {
        for (const width of WIDTHS) {
          await breathe(signal);
          const room = width - EDGES;
          flushSync(() => root.render(createElement('div', { style: { width: room } },
            createElement(PageBarRow, null, ...labels.map(({ icon, key, tight }) => createElement(
              Button,
              { key, variant: 'secondary', className: tight ? 'px-2' : undefined, style: { fontSize: own * size } },
              createElement(icon, { size: 16, 'aria-hidden': true }), ' ', i18n.t(key),
            ))))));
          const row = host.firstElementChild!.firstElementChild!.getBoundingClientRect();
          const buttons = Array.from(host.querySelectorAll<HTMLElement>('button'));
          const where = `${width} px, Schrift ${size}`;
          if (buttons.length !== labels.length) throw new Error(`${where}: ${buttons.length} statt ${labels.length} Knöpfe`);
          const boxes = buttons.map((b) => b.getBoundingClientRect());
          buttons.forEach((button, i) => {
            const box = boxes[i];
            const lines = wordsWhole(button, room, where);
            const name = `„${(button.textContent ?? '').trim()}“`;
            const beside = boxes.filter((o) => o.top < box.bottom && o.bottom > box.top);
            if (beside.length > 1 && lines > 1) throw new Error(`${where}: ${name} teilt sich die Zeile und braucht ${lines} Zeilen`);
            const filled = Math.max(...beside.map((o) => o.right)) - Math.min(...beside.map((o) => o.left));
            if (Math.abs(filled - row.width) > SLACK) throw new Error(`${where}: die Zeile mit ${name} ist ${Math.round(filled)} statt ${Math.round(row.width)} px breit`);
            const next = boxes[i + 1];
            if (next && next.top < box.top - SLACK) throw new Error(`${where}: nach ${name} steht der nächste Knopf darüber`);
          });
        }
      }
    }
  } finally {
    done();
  }
}
