/**
 * Test-Helfer zu `ics-import-rows.spec.ts`. Liegt unter tests/, wird vom
 * Vite-Dev-Server ausgeliefert und transformiert; in den Produktions-Build geht
 * es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import IcsImportModal from '@/app/components/IcsImportModal';
import i18n from '@/i18n/i18n';

/** Mountet das Import-Blatt; `existing` sind Ids, die schon im Kalender stehen. */
export async function mountIcsImport(existing: string[]): Promise<void> {
  await i18n.changeLanguage('de');
  document.getElementById('ics-host')?.remove();
  const host = document.createElement('div');
  host.id = 'ics-host';
  document.body.appendChild(host);
  const w = window as unknown as { __icsImported?: string[][] };
  w.__icsImported = [];
  createRoot(host).render(
    React.createElement(IcsImportModal, {
      onImport: (events) => { w.__icsImported!.push(events.map((e) => e.id)); return false; },
      onClose: () => {},
      existingIds: new Set(existing),
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
