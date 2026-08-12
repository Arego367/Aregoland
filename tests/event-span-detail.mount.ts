/**
 * Test-Helfer zu `event-span-detail.spec.ts` — mountet den echten Detail-Dialog
 * (`EventDetailModal`, 5.25) mit einem mehrtägigen Termin (5.4.4). Liegt bewusst
 * unter tests/: der Dev-Server liefert und transformiert es, in den
 * Produktions-Build geht es nicht ein.
 *
 * Geprüft wird damit die Bedienung der ausgefallenen Tage: „Diesen Tag ausfallen
 * lassen" und das Zurücknehmen.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { EventDetailModal } from '@/app/components/CalendarScreen';
import type { CalendarEvent } from '@/app/types';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'event-span-detail-host';

/** Was der Dialog nach oben gemeldet hat. */
let calls: { kind: 'skip' | 'restore'; date: string }[] = [];

export async function mountDetail(event: Record<string, unknown>, instanceDate: string): Promise<void> {
  calls = [];
  await i18n.changeLanguage('de');

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(EventDetailModal, {
      event: event as unknown as CalendarEvent,
      instanceDate,
      onClose: () => {},
      onEdit: () => {},
      onDelete: () => {},
      onSkipDay: (date: string) => { calls.push({ kind: 'skip', date }); },
      onRestoreDay: (date: string) => { calls.push({ kind: 'restore', date }); },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
}

export function readCalls() {
  return calls;
}
