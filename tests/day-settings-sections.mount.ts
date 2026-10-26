/**
 * Test helper for `day-settings-sections.spec.ts` (3372f). Lives under tests/,
 * served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL sections of Settings → Alltag (DaySettingsSections.tsx) —
 * each under its own heading so the spec can scope to it — and reads back what
 * they stored through the real stores.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BirthdaysSection, DayLayoutSection, DaysViewSection, WeekPlanSection } from '@/app/components/settings/DaySettingsSections';
import { loadDayLayout } from '@/app/lib/day-layout';
import { loadDaysConfig } from '@/app/lib/days-config';
import { persistTimeBlockList } from '@/app/lib/time-blocks-store';
import { loadOwnBirthdays } from '@/app/lib/calendar-birthday-sources';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3897a: Settings → Alltag and the day stores run in the core's cards module;
// the real settings screen waits for it too.
await whenCards();

export const HOST_ID = 'day-settings-host';

export async function mountDaySettings(withBlock: boolean): Promise<void> {
  await i18n.changeLanguage('de');
  if (withBlock) {
    persistTimeBlockList([{ id: 'blk-1', name: 'Arbeit', daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '17:00', priority: 0, isInterruptible: false }] as never);
  }
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  const part = (id: string, el: React.ReactElement) => React.createElement('section', { id, 'aria-label': id }, el);
  createRoot(host).render(React.createElement(React.Fragment, null,
    part('layout', React.createElement(DayLayoutSection)),
    part('days', React.createElement(DaysViewSection)),
    part('birthdays', React.createElement(BirthdaysSection)),
    part('weekplan', React.createElement(WeekPlanSection)),
  ));
  await new Promise((r) => setTimeout(r, 300));
}

export function stored() {
  const l = loadDayLayout();
  return {
    cards: l.cards, order: l.order, weekPlan: l.weekPlan, birthdays: l.birthdays,
    days: loadDaysConfig(),
    own: loadOwnBirthdays().map((b) => ({ name: b.name, date: b.date, year: b.year ?? null })),
  };
}
