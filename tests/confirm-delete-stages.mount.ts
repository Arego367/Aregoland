/**
 * Test-Helfer zu `confirm-delete-stages.spec.ts` (Aufgabe 3276, 0.1.8). Liegt
 * unter tests/, wird vom Vite-Dev-Server ausgeliefert — wie
 * `dialog-escape.mount.ts`.
 *
 * Ein offener `ConfirmDialog` mit `variant="delete"`. Gezählt wird, wie oft
 * wirklich gelöscht wurde, und ob der Dialog noch offen ist — beides im DOM
 * (`data-testid`), damit der Test nur hinsehen muss.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmDialog } from '@/app/components/ui/AppDialog';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'confirm-delete-stages-host';

const h = React.createElement;

function Harness({ longText, failing }: { longText: boolean; failing: boolean }) {
  const [open, setOpen] = useState(true);
  const [deleted, setDeleted] = useState(0);
  const [error, setError] = useState<string | null>(null);
  return h(
    'div',
    null,
    h('div', { 'data-testid': 'dialog-state' }, open ? 'offen' : 'zu'),
    h('div', { 'data-testid': 'deleted' }, String(deleted)),
    h('button', { type: 'button', 'data-testid': 'reopen', onClick: () => setOpen(true) }, 'Wieder öffnen'),
    h(ConfirmDialog, {
      open,
      onOpenChange: setOpen,
      title: 'Liste löschen?',
      description: longText
        ? 'Die Liste und alle Einträge darin werden von diesem Gerät entfernt. Wer die Liste mit dir teilt, behält seine Fassung. Das lässt sich nicht rückgängig machen, auch nicht über eine Sicherung.'
        : 'Die Liste wird entfernt.',
      confirmLabel: 'Löschen',
      variant: 'delete',
      // `failing`: das Löschen scheitert — der Dialog bleibt offen und sagt es.
      closeOnConfirm: !failing,
      error: error ? h('p', null, error) : null,
      onConfirm: () => {
        if (failing) { setError('Das Löschen hat nicht geklappt.'); return; }
        setDeleted((n) => n + 1);
      },
    }),
  );
}

export async function mountConfirmDeleteStages(longText: boolean, failing = false): Promise<void> {
  await i18n.changeLanguage('de');
  // Gemessen werden Lage und Größe der Knöpfe — erst mit dem App-Stil rendern.
  await import('@/styles/index.css');
  await document.fonts.ready;
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(h(Harness, { longText, failing }));
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 120)));
}
