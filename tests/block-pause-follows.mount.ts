/**
 * Mount helper for `block-pause-follows.spec.ts` (3485).
 *
 * The real calendar screen (Alltag) with one non-interruptible block „Arbeit"
 * on every day 08:00–17:00 — the new-appointment form starts at 09:00, inside
 * it. `mountEditor()` opens the real time-block editor on what is stored.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import { TimeBlockEditor } from '@/app/components/TimeBlockEditor';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import type { CalendarEvent, TimeBlock } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'block-pause-host';
const BLOCKS_KEY = 'aregoland_calendar_time_blocks';
const EVENTS_KEY = 'aregoland_calendar_events';

function host(): HTMLElement {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const h = document.createElement('div');
  h.id = HOST_ID;
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#fff;display:flex;flex-direction:column;overflow:auto;';
  document.body.appendChild(h);
  return h;
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `handPause`: a pause the user laid by hand under „Urlaub / Auszeit" for today. */
export async function mountCalendar(handPause = false): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AL-TEST-ICH-3485', displayName: 'Ich' }));
  const block: TimeBlock = {
    id: 'tb-arbeit-3485', name: 'Arbeit', priority: 0, daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '08:00', endTime: '17:00', isInterruptible: false, blockType: 'work', color: 'blue',
    ...(handPause ? { exceptions: [{ id: 'exc-hand-3485', startDate: today(), endDate: today() }] } : {}),
  };
  localStorage.setItem(BLOCKS_KEY, JSON.stringify([block]));
  createRoot(host()).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function storedBlocks(): TimeBlock[] {
  return JSON.parse(localStorage.getItem(BLOCKS_KEY) ?? '[]');
}

export function storedEvents(): CalendarEvent[] {
  return JSON.parse(localStorage.getItem(EVENTS_KEY) ?? '[]');
}

function EditorHost() {
  const [blocks, setBlocks] = useState<TimeBlock[]>(storedBlocks);
  return React.createElement(TimeBlockEditor, { blocks, onSave: setBlocks, onClose: () => {} });
}

export async function mountEditor(): Promise<void> {
  createRoot(host()).render(React.createElement(EditorHost));
  await new Promise((r) => setTimeout(r, 300));
}
