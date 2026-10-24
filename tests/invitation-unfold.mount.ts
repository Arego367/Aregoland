/**
 * Mount helper for `invitation-unfold.spec.ts` (3190a, `5 Day Module.md`).
 *
 * Seeds received invitations that carry a series and a span (2944c #9) and
 * mounts the REAL calendar screen. Lies under tests/ (not src/): the dev server
 * serves it, the production build never sees it.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'invitation-unfold-host';

function iso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function invitation(eventId: string, title: string, extra: Record<string, unknown>) {
  return {
    eventId, title, date: iso(0), startTime: '10:00', duration: '1h',
    organizerDeviceId: 'AL-TEST-ORGA-3190', organizerName: 'Orga',
    myStatus: 'accepted', receivedAt: '2026-10-01T08:00:00.000Z', ...extra,
  };
}

export async function mountCalendarWithInvitations(): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AL-TEST-ICH-3190', displayName: 'Ich' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: 'AL-TEST-ORGA-3190', displayName: 'Orga' }]));
  localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([
    // Daily series of three, starting today.
    invitation('inv-3190-serie', 'Chorprobe', { rrule: 'FREQ=DAILY;COUNT=3' }),
    // Span from today to the day after tomorrow.
    invitation('inv-3190-spanne', 'Klassenfahrt', { duration: 'allday', endDate: iso(2) }),
    // Plain single invitation: stays one entry.
    invitation('inv-3190-einzeln', 'Zahnarzt', {}),
  ]));
  document.getElementById(HOST_ID)?.remove();
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const h = document.createElement('div');
  h.id = HOST_ID;
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#fff;display:flex;flex-direction:column;overflow:auto;';
  document.body.appendChild(h);
  createRoot(h).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}
