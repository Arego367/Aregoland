/**
 * 6879 (card 0.1.40) — the folder path on a phone's width: every step it shows
 * has a readable name. A short parent beside a long current folder stays whole,
 * only the long names end in „…", and nothing runs past the edge. The real
 * `Breadcrumb` is drawn with made-up names; nothing is read, stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import Breadcrumb from '@/app/components/Breadcrumb';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const SLACK = 1;
const LONG = 'Sehr langer Ordnername der dritten Ebene';

/** `whole` = the names that may not be cut at this width. */
const PATHS: { width: number; names: string[]; whole: string[] }[] = [
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter'], whole: ['Prüfhaus', 'Hausordner', 'Unter'] },
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG], whole: ['Prüfhaus', 'Unter'] },
  { width: 388, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG, 'Tief'], whole: ['Prüfhaus', 'Tief'] },
  { width: 288, names: ['Prüfhaus', 'Hausordner', 'Unter', LONG], whole: ['Unter'] },
  { width: 288, names: ['Prüfhaus', LONG], whole: ['Prüfhaus'] },
];
/** The least a cut name may keep, in px of text. */
const LEAST = 24;

export function checkFolderPath(signal: AbortSignal): void {
  for (const { width, names, whole } of PATHS) {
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
      for (const label of labels) {
        const name = label.textContent ?? '';
        const at = label.getBoundingClientRect();
        if (at.left < edge.left - SLACK || at.right > edge.right + SLACK) throw new Error(`${where}: „${name}“ ragt aus der Zeile`);
        const cut = label.scrollWidth - label.clientWidth;
        if (cut > SLACK && whole.includes(name)) throw new Error(`${where}: „${name}“ ist abgeschnitten (${cut} px)`);
        if (cut > SLACK && label.clientWidth < LEAST) throw new Error(`${where}: von „${name}“ sind nur ${label.clientWidth} px zu sehen`);
      }
      for (const name of [...whole, names[names.length - 1]]) {
        if (!labels.some((l) => l.textContent === name)) throw new Error(`${where}: „${name}“ steht nicht im Pfad`);
      }
    } finally { done(); }
  }
}
