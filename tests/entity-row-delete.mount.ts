/**
 * Test-Helfer zu `entity-row-delete.spec.ts` (Aufgabe 3276k). Vom Vite-Dev-
 * Server ausgeliefert wie `dialog-escape.mount.ts`; nie im Bau.
 *
 * Eine `EntityManagerRow` mit Löschen. Ein Knopf „Neu aufbauen" nimmt die
 * Zeile für einen Takt aus dem Baum und setzt sie wieder ein — wie es der
 * laufende Abgleich tut (1292). Gelöscht-Zähler im DOM.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EntityManagerRow } from '@/app/components/EntityManagerSheet';
import i18n from '@/i18n/i18n';

const h = React.createElement;

function Harness() {
  const [shown, setShown] = useState(true);
  const [deleted, setDeleted] = useState(0);
  const rebuild = () => {
    setShown(false);
    setTimeout(() => setShown(true), 80);
  };
  return h(
    'div',
    { style: { width: 360 } },
    h('div', { 'data-testid': 'deleted' }, String(deleted)),
    h('button', { type: 'button', 'data-testid': 'rebuild', onClick: rebuild }, 'Neu aufbauen'),
    shown && h(EntityManagerRow, {
      entryId: 'test-zeile:1',
      preview: h('span', null, 'Spaghetti'),
      expandedContent: h('p', null, 'Zutaten'),
      onDelete: () => setDeleted((n) => n + 1),
      deleteTitle: 'Rezept „Spaghetti“ löschen?',
      deleteFinal: '„Spaghetti“ ist danach aus deinem Kochbuch weg.',
      deleteLabel: 'Löschen',
    }),
  );
}

export async function mountEntityRowDelete(): Promise<void> {
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.id = 'entity-row-delete-host';
  document.body.appendChild(host);
  createRoot(host).render(h(Harness));
  await new Promise((r) => setTimeout(r, 120));
}
