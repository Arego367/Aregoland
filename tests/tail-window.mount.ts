/**
 * Test helper for `tail-window.spec.ts` (4433e, card 0.1.118). Served by the
 * Vite dev server like the other `*.mount.ts`.
 *
 * A chat-shaped list: `n` messages of 40 px in a scrolling box of 400 px,
 * drawn through the real `useTailWindow`, opened at the bottom like a chat.
 */
import React, { useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTailWindow, type TailWindow } from '@/app/hooks/use-tail-window';

let root: Root | null = null;
let api: TailWindow<{ id: string }> | null = null;
export const BOX_ID = 'tail-window-box';

function Chat({ n, room }: { n: number; room: string }) {
  const items = React.useMemo(() => Array.from({ length: n }, (_, i) => ({ id: `${room}-m${i}` })), [n, room]);
  const ref = useRef<HTMLDivElement>(null);
  const tail = useTailWindow(items, room, ref);
  api = tail;
  useEffect(() => { const a = ref.current; if (a) a.scrollTop = a.scrollHeight; }, [room]);
  return React.createElement('div', { id: BOX_ID, ref, style: { height: 400, overflowY: 'auto', overflowAnchor: 'none' } },
    tail.hiddenCount > 0 ? React.createElement('div', { ref: tail.sentinelRef, style: { height: 1 } }) : null,
    tail.shown.map((m) => React.createElement('div', { key: m.id, 'data-msg-id': m.id, style: { height: 40 } }, m.id)),
  );
}

export async function mount(n = 300, room = 'r1'): Promise<void> {
  unmount();
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.id = 'tail-window-host';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(Chat, { n, room }));
  await settle();
}

export async function render(n: number, room: string): Promise<void> {
  root?.render(React.createElement(Chat, { n, room }));
  await settle();
}

export async function settle(): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise((r) => setTimeout(r, 120));
}

export function drawn(): string[] {
  return [...document.querySelectorAll<HTMLElement>(`#${BOX_ID} [data-msg-id]`)].map((e) => e.dataset.msgId!);
}

/** The message at the top edge of the box and how far below that edge it starts. */
export function topVisible(): { id: string; offset: number } | null {
  const box = document.getElementById(BOX_ID)!;
  const top = box.getBoundingClientRect().top;
  for (const el of box.querySelectorAll<HTMLElement>('[data-msg-id]')) {
    const r = el.getBoundingClientRect();
    if (r.bottom > top + 1) return { id: el.dataset.msgId!, offset: Math.round(r.top - top) };
  }
  return null;
}

export function scrollTo(px: number): void {
  document.getElementById(BOX_ID)!.scrollTop = px;
}

export function reveal(id: string): boolean {
  return api!.reveal(id);
}

export function unmount(): void {
  root?.unmount();
  root = null;
  api = null;
  document.getElementById('tail-window-host')?.remove();
}
