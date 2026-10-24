/**
 * Mount helper for `invitation-edits.spec.ts` (3194a, audit P6-7 / P7-4).
 *
 * The real calendar screen with one own daily series and one received
 * invitation, both today. `deleteSeriesElsewhere()` removes the series the
 * way the device sync does (store written, change event fired), while the
 * edit form for one occurrence stands open.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import { subscribeAppToast } from '@/app/lib/app-toast';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'invitation-edits-host';
export const SERIES_ID = 'own-3194-serie';

// The rig mounts no toast host; it records what the toast channel was given.
const toastTexts: string[] = [];
let toastSubscribed = false;

function iso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function mountCalendar(): Promise<void> {
  await i18n.changeLanguage('de');
  toastTexts.length = 0;
  if (!toastSubscribed) {
    toastSubscribed = true;
    subscribeAppToast((list) => { for (const t of list) if (!toastTexts.includes(t.text)) toastTexts.push(t.text); });
  }
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AL-TEST-ICH-3194', displayName: 'Ich' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: 'AL-TEST-ORGA-3194', displayName: 'Orga' }]));
  localStorage.setItem('aregoland_calendar_events', JSON.stringify([{
    id: SERIES_ID, title: 'Laufen', date: iso(0), startTime: '07:00', duration: '1h',
    reminder: 'none', color: 'blue', rrule: 'FREQ=DAILY;COUNT=5', organizerDeviceId: 'AL-TEST-ICH-3194',
  }]));
  localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([{
    eventId: 'inv-3194-fremd', title: 'Elternabend', date: iso(0), startTime: '19:00', duration: '1h',
    organizerDeviceId: 'AL-TEST-ORGA-3194', organizerName: 'Orga',
    myStatus: 'accepted', receivedAt: '2026-10-01T08:00:00.000Z',
  }]));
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

/** Another device deleted the series: the store loses it, the screen hears it. */
export function deleteSeriesElsewhere(): void {
  const list = JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]') as { id: string }[];
  localStorage.setItem('aregoland_calendar_events', JSON.stringify(list.filter((e) => e.id !== SERIES_ID)));
  window.dispatchEvent(new Event('aregoland-calendar-events-changed'));
}

export function storedEvents(): { id: string; title: string; rrule?: string; date: string }[] {
  return JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]');
}

export function shownToasts(): string[] {
  return [...toastTexts];
}
