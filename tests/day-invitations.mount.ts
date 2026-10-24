/**
 * Test-Helfer für `day-invitations.spec.ts` (3192f). Legt eine angenommene
 * empfangene Einladung für heute in den Speicher und mountet die ECHTE
 * Alltag-Ansicht (`DayView`) für diesen Tag.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DayView from '@/app/components/DayView';
import { saveInvitations } from '@/app/lib/calendar-invitations';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'day-invitations-host';

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function mountDayWithInvitation(): Promise<void> {
  await i18n.changeLanguage('de');
  const day = today();
  saveInvitations([{
    eventId: 'ev-3192f', title: 'Prüf-Antwort', date: day, startTime: '10:00', duration: '1h',
    organizerDeviceId: 'AL-TEST-A-3192F', organizerName: 'Prüf-A' as never,
    myStatus: 'accepted', receivedAt: new Date().toISOString(),
  }]);
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--background);';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(DayView, { day, onOpenEvent: () => {} }));
}
