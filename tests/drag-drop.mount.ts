/**
 * Test-Helfer zu `drag-drop.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Vorbild: `app-lock-settings.mount.ts` (derselbe Aufbau).
 *
 * Gebaut wird eine Miniatur beider Ebenen aus `ui/DragDrop`:
 *   - eine Sortier-Liste aus vier Zeilen mit festen Maßen (damit die Geometrie
 *     im Test vorhersagbar ist). Jede Zeile hat einen Griff UND einen eigenen
 *     Knopf — so lässt sich prüfen, dass ein Zug den Knopf-Klick verschluckt,
 *     ein reiner Klick ihn aber durchlässt.
 *   - eine freie Zieh-Fläche mit einem Chip und zwei Ablege-Feldern.
 *
 * Der Zustand steht im DOM (`data-testid`), damit der Test ihn ohne Umwege liest.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DragArea,
  DragPreview,
  SortableList,
  moveItem,
  useDraggable,
  useDropTarget,
  useSortableItem,
  type DragMoveInfo,
} from '@/app/components/ui/DragDrop';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'drag-drop-host';

/** Zeilen-Höhe in px — der Test rechnet damit, wie weit er ziehen muss. */
export const ROW_HEIGHT = 60;

const INITIAL_ROWS = ['a', 'b', 'c', 'd'];

const h = React.createElement;

function Row({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(id);
  return h(
    'li',
    {
      ref: setNodeRef,
      'data-testid': `row-${id}`,
      style: {
        transform,
        transition,
        height: ROW_HEIGHT,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        border: '1px solid #888',
        background: isDragging ? '#eee' : '#fff',
      },
    },
    h(
      'button',
      {
        type: 'button',
        ...handleProps,
        'data-testid': `grip-${id}`,
        'aria-label': `Zeile ${id} verschieben`,
        style: { width: 44, height: 44 },
      },
      '::',
    ),
    h(
      'button',
      { type: 'button', 'data-testid': `open-${id}`, onClick: () => onOpen(id), style: { flex: 1, height: 44 } },
      `Zeile ${id}`,
    ),
  );
}

/**
 * Zweite Bauform: die GANZE Zeile ist der Griff und enthält selbst einen Knopf
 * — so sind die Haus-Kacheln gebaut (`spaces/SortableTile.tsx`). Damit lässt
 * sich prüfen, dass ein Zug den Kachel-Klick verschluckt.
 */
function Tile({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const { setNodeRef, handleProps, transform, transition } = useSortableItem(id);
  return h(
    'div',
    {
      ref: setNodeRef,
      ...handleProps,
      'aria-label': `Kachel ${id} verschieben`,
      'data-testid': `tile-${id}`,
      style: { transform, transition, height: ROW_HEIGHT, boxSizing: 'border-box' },
    },
    h(
      'button',
      {
        type: 'button',
        'data-testid': `tileopen-${id}`,
        onClick: () => onOpen(id),
        style: { width: '100%', height: '100%', border: '1px solid #888' },
      },
      `Kachel ${id}`,
    ),
  );
}

function Chip() {
  const { setNodeRef, handleProps, isDragging } = useDraggable({ id: 'chip' });
  return h(
    'div',
    {
      ref: setNodeRef,
      ...handleProps,
      'data-testid': 'chip',
      style: { width: 80, height: 40, background: isDragging ? '#ccc' : '#9cf', touchAction: 'none' },
    },
    'Chip',
  );
}

function Zone({ id }: { id: string }) {
  const { setNodeRef, isOver } = useDropTarget({ id });
  return h(
    'div',
    {
      ref: setNodeRef,
      'data-testid': `zone-${id}`,
      'data-over': isOver ? 'yes' : 'no',
      style: { width: 120, height: 80, background: isOver ? '#fc9' : '#eee' },
    },
    `Feld ${id}`,
  );
}

function Harness() {
  const [rows, setRows] = useState<string[]>(INITIAL_ROWS);
  const [tiles, setTiles] = useState<string[]>(INITIAL_ROWS);
  const [clicks, setClicks] = useState<string[]>([]);
  const [lastDrop, setLastDrop] = useState('');
  const noteClick = (clicked: string) => setClicks((prev) => [...prev, clicked]);

  return h(
    'div',
    { style: { padding: 20 } },
    h('div', { 'data-testid': 'order' }, rows.join(',')),
    h('div', { 'data-testid': 'tileorder' }, tiles.join(',')),
    h('div', { 'data-testid': 'clicks' }, clicks.join(',')),
    h('div', { 'data-testid': 'lastdrop' }, lastDrop),
    h(
      SortableList,
      {
        items: rows,
        activation: { distance: 8 },
        touchActivation: { delay: 200, tolerance: 5 },
        onReorder: (from: number, to: number) => setRows((prev) => moveItem(prev, from, to)),
      },
      h(
        'ul',
        { style: { listStyle: 'none', margin: 0, padding: 0, width: 300 } },
        rows.map((id) => h(Row, { key: id, id, onOpen: noteClick })),
      ),
    ),
    h(
      SortableList,
      {
        items: tiles,
        activation: { distance: 8 },
        touchActivation: { delay: 200, tolerance: 5 },
        onReorder: (from: number, to: number) => setTiles((prev) => moveItem(prev, from, to)),
      },
      h(
        'div',
        { style: { width: 300, marginTop: 20 } },
        tiles.map((id) => h(Tile, { key: id, id, onOpen: noteClick })),
      ),
    ),
    h(
      DragArea,
      {
        collision: 'center',
        activation: { distance: 6 },
        onDragEnd: (info: DragMoveInfo) => setLastDrop(`${info.active.id}->${info.over?.id ?? 'nichts'}`),
        onDragCancel: () => setLastDrop('abgebrochen'),
      },
      h(
        'div',
        { style: { display: 'flex', gap: 40, marginTop: 40, alignItems: 'flex-start' } },
        h(Chip, null),
        h(Zone, { id: '1' }),
        h(Zone, { id: '2' }),
      ),
      h(DragPreview, null, h('span', { 'data-testid': 'preview' }, 'Chip')),
    ),
  );
}

export async function mountDragDrop(): Promise<void> {
  await i18n.changeLanguage('de');

  // Die echte App aus dem Weg räumen: sonst hängt der Aufbau unter ihr und liegt
  // außerhalb des sichtbaren Bereichs — Playwright kann dann nicht ziehen.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(h(Harness));

  await new Promise((r) => setTimeout(r, 250));
}
