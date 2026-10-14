/**
 * Test-Helfer zu `data-deletion-stages.spec.ts` (Aufgabe 3276h). Vom Vite-Dev-
 * Server ausgeliefert wie `rescue-profiles.mount.ts`; nie im Bau.
 *
 * Die Karte „Daten löschen" (DataDeletionSection) aufgeklappt — gefahren wird
 * „Daten auf diesem Gerät löschen": zwei Stufen, dann der Rettungs-Schritt.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DataDeletionSection from '@/app/components/settings/DataDeletionSection';
import i18n from '@/i18n/i18n';

export async function mountDataDeletion(): Promise<void> {
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.id = 'data-deletion-stages-host';
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement(DataDeletionSection, {
      t: i18n.t.bind(i18n),
      isOpen: true,
      onToggle: () => {},
    } as never),
  );
  await new Promise((r) => setTimeout(r, 150));
}
