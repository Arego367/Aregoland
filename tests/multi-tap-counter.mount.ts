/**
 * Test helper for `multi-tap-counter.spec.ts` (0 App Module.md 0.1.83) —
 * mounts the real day view with one daily task that allows multi-tap and was
 * done three times today, so the counter row is the one under measure.
 * Lives under tests/: the dev server serves it, the production build never
 * sees it. Model: `event-span-view.mount.ts`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DayView from '@/app/components/DayView';
import { TASKS_KEY } from '@/app/lib/tasks';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'multi-tap-counter-host';

/** `extra` (5267v): more fields of the task, e.g. `{ timesPerDay: 3 }`. */
export async function mountCounter(day: string, count: number, dark: boolean, extra: Record<string, unknown> = {}): Promise<void> {
  await i18n.changeLanguage('de');
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  localStorage.setItem(
    TASKS_KEY,
    JSON.stringify([
      {
        id: 'task-multi',
        title: 'Ein Glas Wasser, jedes Mal wenn ich aufstehe',
        status: 'open',
        createdAt: `${day}T06:00:00.000Z`,
        updatedAt: `${day}T06:00:00.000Z`,
        dueDate: day,
        recurrence: 'FREQ=DAILY',
        allowMultiTap: true,
        completedDates: { [day]: count },
        ...extra,
      },
    ]),
  );

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // 5812: z-index 0 — pages portal to the body at z-40 (0.1.124); the app root is hidden.
  host.style.cssText = 'position:fixed;inset:0;z-index:0;overflow:auto;background:var(--background);';
  document.body.appendChild(host);

  createRoot(host).render(React.createElement(DayView, { day, onOpenEvent: () => {} }));
  await new Promise((resolve) => setTimeout(resolve, 250));
}
