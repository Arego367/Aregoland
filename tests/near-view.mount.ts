/**
 * Test helper for `near-view.spec.ts` (4433d, card 0.1.117). Served by the
 * Vite dev server like the other `*.mount.ts`.
 *
 * 300 tiles of 100 px in a scrolling box of 600 px — the shape of a long
 * moment grid. Each tile uses the real `useNearView` and writes down when it
 * came near; that is exactly the moment a list tile would read its bytes.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useNearView, nearViewWaitingCount } from '@/app/hooks/use-near-view';

let root: Root | null = null;
const near = new Set<number>();

function Tile({ i }: { i: number }) {
  const [ref, isNear] = useNearView<HTMLDivElement>();
  if (isNear) near.add(i);
  return React.createElement('div', { ref, 'data-i': i, 'data-near': isNear ? '1' : '0', style: { height: 100 } }, String(i));
}

function List({ count }: { count: number }) {
  return React.createElement(React.Fragment, null, Array.from({ length: count }, (_, i) => React.createElement(Tile, { key: i, i })));
}

export const BOX_ID = 'near-view-box';

export async function mount(count = 300): Promise<void> {
  unmount();
  near.clear();
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  // The observer's root is the viewport, so the page itself scrolls: a
  // 600 px window over a 30,000 px column.
  document.documentElement.style.height = 'auto';
  const host = document.createElement('div');
  host.id = BOX_ID;
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(List, { count }));
  await settle();
}

export async function render(count: number): Promise<void> {
  root?.render(React.createElement(List, { count }));
  await settle();
}

export async function settle(): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise((r) => setTimeout(r, 100));
}

export function nearList(): number[] {
  return [...near].sort((a, b) => a - b);
}

export function waiting(): number {
  return nearViewWaitingCount();
}

export function unmount(): void {
  root?.unmount();
  root = null;
  document.getElementById(BOX_ID)?.remove();
  window.scrollTo(0, 0);
}
