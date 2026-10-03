/**
 * Test helper for `termin-pille-weiss.spec.ts` (2844c, 2888). Mounts the real
 * CalendarScreen with two own appointments today — one all-day, one at 10:00 —
 * so each view (Monat, Tage, Alltag) draws its pills. Served by the Vite dev
 * server like the other `*.mount.ts`; never in the production build.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'termin-pille-host';
export const TITLES = ['Pille Ganztag', 'Pille Zehn'];

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function mountCalendar(): Promise<void> {
  await i18n.changeLanguage('de');
  // Colours are measured: the stylesheet must be in first.
  await import('@/styles/index.css');
  const today = iso(new Date());
  localStorage.setItem('aregoland_calendar_events', JSON.stringify([
    { id: 'ev-2888-a', title: TITLES[0], date: today, startTime: '00:00', duration: 'allday', reminder: 'none', color: 'teal' },
    { id: 'ev-2888-b', title: TITLES[1], date: today, startTime: '10:00', duration: '1h', reminder: 'none', color: 'amber' },
  ]));

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;overflow:auto;';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}

/**
 * Every pill that carries one of the titles: the nearest element painted with
 * a palette solid, and the colour its label is drawn in.
 */
export function pills(): { title: string; bg: string; color: string }[] {
  const out: { title: string; bg: string; color: string }[] = [];
  const host = document.getElementById(HOST_ID)!;
  for (const el of host.querySelectorAll<HTMLElement>('*')) {
    if (!/\bbg-icon-\w+-solid\b/.test(el.className)) continue;
    const title = TITLES.find((t) => el.textContent?.includes(t));
    if (!title) continue;
    const cs = getComputedStyle(el);
    out.push({ title, bg: el.className.match(/\bbg-icon-\w+-solid\b/)![0], color: cs.color });
  }
  return out;
}
