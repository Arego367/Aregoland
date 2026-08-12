/**
 * Test-Helfer zu `event-span-view.spec.ts` — mountet die echte Tages-Ansicht
 * (`DayView`, 5.37) mit geseedeten Terminen, um zu prüfen, dass ein mehrtägiger
 * Termin (5.4.4) an JEDEM Tag seiner Spanne steht. Liegt bewusst unter tests/:
 * der Dev-Server liefert und transformiert es, in den Produktions-Build geht es
 * nicht ein. Vorbild: `calendar-overviews.mount.ts`.
 *
 * DayView liest seine Termine selbst aus dem Speicher — der Helfer setzt sie
 * dort ab und sagt nur, welcher Tag gezeigt werden soll.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DayView from '@/app/components/DayView';
import type { CalendarEvent } from '@/app/types';
import i18n from '@/i18n/i18n';

const EVENTS_KEY = 'aregoland_calendar_events';
export const HOST_ID = 'event-span-view-host';

/** Zuletzt angetippter Termin — so wie DayView ihn nach oben reicht. */
let opened: { id: string; date: string } | null = null;

export async function mountDay(events: CalendarEvent[], day: string): Promise<void> {
  opened = null;
  await i18n.changeLanguage('de');
  localStorage.setItem(EVENTS_KEY, JSON.stringify(events));

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--background);';
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(DayView, {
      day,
      onOpenEvent: (ev: CalendarEvent) => {
        opened = { id: ev.id, date: ev.date };
      },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 250));
}

export function readOpened() {
  return opened;
}
