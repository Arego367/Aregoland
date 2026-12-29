/**
 * 6879 (card 0.1.40) — the folder path on a phone's width: every step it shows
 * has a readable name, and nothing runs past the edge. A name is cut only when
 * the row is full, and never to less than another one gets: a short parent
 * beside a long current folder keeps its letters. Judged by the widths as drawn,
 * not by fixed names: with a large text size or a wide font even „Unter" does
 * not fit whole at 288 px (6879j). The real `Breadcrumb` is drawn with made-up
 * names; nothing is read, stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import Breadcrumb from '@/app/components/Breadcrumb';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const SLACK = 1;
const LONG = 'Sehr langer Ordnername der dritten Ebene';

const PATHS: { width: number; names: string[] }[] = [
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter'] },
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG] },
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG, 'Tief'] },
  { width: 288, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG] },
  { width: 288, names: ['Prüfhaus', LONG] },
];
/** The least a cut name may keep, in px of text. */
const LEAST = 24;
/** What rounding each step down to whole px may leave free at the end of a full row. */
const FREE = 6;

export function checkFolderPath(signal: AbortSignal): void {
  for (const { width, names } of PATHS) {
    const { host, root, done } = probeRoot(signal, `position:fixed;left:-10000px;top:0;width:${width}px;height:80px;visibility:hidden`);
    const where = `„${names.join(' › ')}“ bei ${width} px`;
    try {
      flushSync(() => root.render(createElement(Breadcrumb, {
        items: names.map((label, i) => ({ id: String(i), label })), onNavigate: () => {}, ariaLabel: 'Ordner-Pfad',
      })));
      const nav = host.querySelector<HTMLElement>('nav');
      const labels = [...host.querySelectorAll<HTMLElement>('nav ol .truncate')];
      if (!nav || labels.length === 0) throw new Error(`${where}: der Pfad fehlt`);
      const edge = nav.getBoundingClientRect();
      const text = getComputedStyle(labels[0]).fontSize;
      const drawn = labels.map((label) => ({
        name: label.textContent ?? '', at: label.getBoundingClientRect(),
        seen: label.clientWidth, cut: label.scrollWidth - label.clientWidth,
      }));
      const most = Math.max(...drawn.map((d) => d.seen));
      const last = drawn[drawn.length - 1];
      const step = labels[labels.length - 1].parentElement!.getBoundingClientRect();
      for (const { name, at, seen, cut } of drawn) {
        const what = `${where}, Schrift ${text}: „${name}“`;
        if (at.left < edge.left - SLACK || at.right > edge.right + SLACK) throw new Error(`${what} ragt aus der Zeile`);
        if (cut <= SLACK) continue;
        if (seen < most - SLACK) throw new Error(`${what} ist auf ${seen} px gekürzt, ein anderer Name hat ${most} px`);
        if (seen < LEAST) throw new Error(`${what} ist nur ${seen} px weit zu sehen`);
        if (edge.right - step.right > FREE) throw new Error(`${what} ist gekürzt, obwohl ${Math.round(edge.right - step.right)} px frei sind`);
      }
      // The place one stands in and its parent are always in the row.
      if (last.name !== names[names.length - 1] || !drawn.some((d) => d.name === names[names.length - 2])) {
        throw new Error(`${where}: der offene Ordner oder der darüber steht nicht im Pfad`);
      }
    } finally { done(); }
  }
}
