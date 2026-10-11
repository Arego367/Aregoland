/**
 * Test-Helfer zu `dialog-escape.spec.ts` (P5-3, Aufgabe 3205). Liegt unter
 * tests/, wird vom Vite-Dev-Server ausgeliefert — wie `drag-drop.mount.ts`.
 *
 * Ein offenes `AdaptiveSheet` (wie die Wochenplanung) mit einem Feld MIT
 * Vorschlägen und einer Sortier-Liste. Geprüft wird, dass Esc in der
 * Vorschlagsliste oder mitten im Ziehen nur das Innere schließt, nicht das
 * Sheet. Der Zustand steht im DOM (`data-testid`).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import TextField from '@/app/components/TextField';
import { AdaptiveSheet } from '@/app/components/ui/AppDialog';
import { SortableList, moveItem, useSortableItem } from '@/app/components/ui/DragDrop';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'dialog-escape-host';

const h = React.createElement;

function Row({ id }: { id: string }) {
  const { setNodeRef, handleProps, transform, transition } = useSortableItem(id);
  return h(
    'li',
    { ref: setNodeRef, 'data-testid': `row-${id}`, style: { transform, transition, height: 60, display: 'flex', alignItems: 'center' } },
    h('button', { type: 'button', ...handleProps, 'data-testid': `grip-${id}`, 'aria-label': `Zeile ${id} verschieben`, style: { width: 44, height: 44 } }, '::'),
    h('span', null, `Zeile ${id}`),
  );
}

function Harness() {
  const [open, setOpen] = useState(true);
  const [meal, setMeal] = useState('');
  const [rows, setRows] = useState(['a', 'b', 'c']);
  return h(
    'div',
    null,
    h('div', { 'data-testid': 'sheet-state' }, open ? 'offen' : 'zu'),
    h('div', { 'data-testid': 'order' }, rows.join(',')),
    h(
      AdaptiveSheet,
      { open, onClose: () => setOpen(false), ariaLabel: 'Wochenplan' },
      h(TextField, {
        label: 'Mahlzeit',
        value: meal,
        suggestions: [{ value: 'Nudelauflauf' }, { value: 'Nudelsalat' }],
        onChange: (v: string) => setMeal(v),
      }),
      h(
        SortableList,
        {
          items: rows,
          activation: { distance: 8 },
          onReorder: (from: number, to: number) => setRows((prev) => moveItem(prev, from, to)),
        },
        h('ul', { style: { listStyle: 'none', margin: 0, padding: 0, width: 300 } }, rows.map((id) => h(Row, { key: id, id }))),
      ),
    ),
  );
}

export async function mountDialogEscape(): Promise<void> {
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(h(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}
