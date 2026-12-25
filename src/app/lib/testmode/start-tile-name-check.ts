/**
 * 6939 (card 3 3.3) — a start tile's name is whole at the phone's largest text
 * size and display zoom (text 1.7 times, 339 px): it gets smaller, only until
 * it fits, no word is split and it stays off the tile's edges. The real tiles
 * are drawn off-screen with two and with three columns. An own name too long
 * even for the smallest size is split, all of it inside the tile.
 * Nothing of the person's is read, nothing is stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { Users } from 'lucide-react';
import DashboardTile, { tileGridClass, type DashboardTileView } from '@/app/components/DashboardTile';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const LARGEST = 'position:fixed;left:-10000px;top:0;width:339px;height:740px;visibility:hidden;'
  + '--text-lg:calc(1.125rem * 1.7);--text-sm:calc(0.875rem * 1.7)';
/** Layout rounding. */
const SLACK = 0.5;
/** How far a name stays from the side edges, and icon and name from top and bottom. */
const SIDE_PX = { 2: 12, 3: 4 } as const;
const EDGE_PX = 8;
/** A name that had to shrink uses its room; less would be smaller than needed. */
const USED = 0.9;

const NAMES = ['Menschen', 'Entdecken', 'Tagebuch'];
/** 24 letters, the longest own name, and nowhere a place to wrap. */
const OWN = 'WWWWWWWWWWWWWWWWWWWWWWWW';

export type StartTileNameStep = 'two' | 'three' | 'own';

export async function checkStartTileName(step: StartTileNameStep, signal: AbortSignal): Promise<void> {
  await breathe(signal);
  if (step === 'own') {
    look(signal, 2, [OWN], false);
    await breathe(signal);
    look(signal, 3, [OWN], false);
  } else look(signal, step === 'two' ? 2 : 3, NAMES, true);
}

function look(signal: AbortSignal, columns: 2 | 3, names: readonly string[], wordsWhole: boolean): void {
  const { host, root, done } = probeRoot(signal, LARGEST);
  const nothing = () => {};
  try {
    flushSync(() => root.render(createElement('div', { className: 'px-4' },
      createElement('div', { className: tileGridClass(columns) }, names.map((label) => {
        const tile: DashboardTileView = { id: 'menschen', label, icon: Users, color: '', ring: '', image: null };
        return createElement(DashboardTile, {
          key: label, tile, three: columns === 3, index: 0, unread: 0, onOpen: nothing, onImageBroken: nothing,
        });
      })))));
    const tiles = [...host.querySelectorAll<HTMLElement>('button')];
    if (tiles.length !== names.length) throw new Error(`${tiles.length} Kacheln statt ${names.length}`);
    tiles.forEach((tile, i) => stands(tile, names[i], columns, wordsWhole));
  } finally { done(); }
}

function stands(tile: HTMLElement, label: string, columns: 2 | 3, wordsWhole: boolean): void {
  const at = `„${label}“ bei ${columns} Spalten`;
  const name = [...tile.querySelectorAll<HTMLElement>('span')].find((s) => s.textContent === label && s.firstChild?.nodeType === Node.TEXT_NODE);
  const icon = tile.querySelector('svg')?.parentElement;
  if (!name || !icon) throw new Error(`${at}: Name oder Bild fehlt`);
  const box = tile.getBoundingClientRect();
  // The entry animation scales the tile; all distances are read as laid out.
  const scale = box.width / parseFloat(getComputedStyle(tile).width);
  const text = document.createRange();
  text.selectNodeContents(name);
  const ink = text.getBoundingClientRect();
  const side = Math.min(ink.left - box.left, box.right - ink.right) / scale;
  if (side < SIDE_PX[columns] - SLACK) throw new Error(`${at}: nur ${side.toFixed(1)} px bis zum Seitenrand`);
  const edge = Math.min(icon.getBoundingClientRect().top - box.top, box.bottom - name.getBoundingClientRect().bottom) / scale;
  if (edge < EDGE_PX - SLACK) throw new Error(`${at}: nur ${edge.toFixed(1)} px bis zum oberen oder unteren Rand`);
  if (!wordsWhole) return;
  const lines = new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size;
  if (lines !== 1) throw new Error(`${at}: das Wort ist auf ${lines} Zeilen geteilt`);
  const room = box.width / scale - 2 * SIDE_PX[columns];
  if (name.style.fontSize !== '' && ink.width / scale < room * USED) {
    throw new Error(`${at}: kleiner als nötig (${(ink.width / scale).toFixed(1)} von ${room.toFixed(1)} px)`);
  }
}
