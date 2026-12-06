/**
 * Mount helper for `calendar-forms.spec.ts` (3197a, calendar form fixes).
 *
 * Mounts the REAL forms from CalendarScreen.tsx: the time-block editor (its list
 * held in state above it, as in CalendarScreen), the event form, and the whole
 * calendar screen for the birthday sheet. Lies under tests/: the dev server
 * serves it, the production build never sees it.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen, { EventFormModal } from '@/app/components/CalendarScreen';
import { TimeBlockEditor } from '@/app/components/TimeBlockEditor';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import type { CalendarEvent, TimeBlock } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'calendar-forms-host';

let savedBlocks: TimeBlock[] | null = null;
let savedEvent: CalendarEvent | null = null;

function host(): HTMLElement {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const h = document.createElement('div');
  h.id = HOST_ID;
  // 5812: z-index 0 — pages portal to the body at z-40 and above (0.1.124);
  // the app root and splash are hidden, nothing else needs covering.
  h.style.cssText = 'position:fixed;inset:0;z-index:0;background:#fff;display:flex;flex-direction:column;overflow:auto;';
  document.body.appendChild(h);
  return h;
}

async function seed(): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AL-TEST-ICH-3197', displayName: 'Ich' }));
}

export const block = (over: Partial<TimeBlock>): TimeBlock => ({
  id: 'tb-3197', name: 'Arbeit', priority: 0, daysOfWeek: [0, 1, 2, 3, 4], startTime: '08:00', endTime: '12:00',
  isInterruptible: false, blockType: 'work', color: 'blue', ...over,
});

function BlockHost({ initial }: { initial: TimeBlock[] }) {
  const [blocks, setBlocks] = useState(initial);
  return React.createElement(TimeBlockEditor, {
    blocks,
    onSave: (next: TimeBlock[]) => { savedBlocks = next; setBlocks(next); },
    onClose: () => {},
  });
}

export async function mountBlocks(initial: TimeBlock[]): Promise<void> {
  await seed();
  savedBlocks = null;
  createRoot(host()).render(React.createElement(BlockHost, { initial }));
  await new Promise((r) => setTimeout(r, 200));
}

export function getSavedBlocks(): TimeBlock[] | null { return savedBlocks; }

/** The event form on an existing entry labelled „Sport" in red; the stored label „Sport" is blue. */
export async function mountEventForm(): Promise<void> {
  await seed();
  savedEvent = null;
  localStorage.setItem('aregoland_calendar_labels', JSON.stringify([
    { id: 'lbl-sport', name: 'Sport', color: 'blue', updatedAt: '2026-10-01T08:00:00.000Z' },
  ]));
  const initial: CalendarEvent = {
    id: 'ev-3197', title: 'Laufen', date: '2026-10-20', startTime: '07:00', duration: '1h',
    reminder: 'none', color: 'red', label: 'Sport', organizerDeviceId: 'AL-TEST-ICH-3197',
  } as CalendarEvent;
  createRoot(host()).render(React.createElement(EventFormModal, {
    initial, defaultDate: '2026-10-20',
    onSave: (ev: CalendarEvent) => { savedEvent = ev; },
    onClose: () => {},
  }));
  await new Promise((r) => setTimeout(r, 200));
}

/** A NEW appointment (4115): the second-round form with nothing filled in. */
export async function mountNewEventForm(): Promise<void> {
  await seed();
  savedEvent = null;
  localStorage.removeItem('aregoland_calendar_color_row');
  createRoot(host()).render(React.createElement(EventFormModal, {
    initial: null, defaultDate: '2026-11-02',
    onSave: (ev: CalendarEvent) => { savedEvent = ev; },
    onClose: () => {},
  }));
  await new Promise((r) => setTimeout(r, 200));
}

export function storedColorRow(): string[] | null {
  const raw = localStorage.getItem('aregoland_calendar_color_row');
  return raw ? JSON.parse(raw) : null;
}

export function getSavedEvent(): CalendarEvent | null { return savedEvent; }

export function storedLabels(): { id: string; name: string; color: string }[] {
  return JSON.parse(localStorage.getItem('aregoland_calendar_labels') ?? '[]');
}

/** The calendar with no own birthday yet — one is entered in Einstellungen → Alltag → Geburtstage. */
export async function mountCalendarWithBirthday(): Promise<void> {
  await seed();
  localStorage.setItem('aregoland_calendar_birthdays', '[]');
  createRoot(host()).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function storedBirthdays(): { id: string; name: string; date: string; year?: number }[] {
  return JSON.parse(localStorage.getItem('aregoland_calendar_birthdays') ?? '[]');
}
