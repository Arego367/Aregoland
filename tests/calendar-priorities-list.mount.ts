/**
 * Test helper for `calendar-priorities-list.spec.ts` (3372g). Lives under
 * tests/, served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL priorities list from Settings → Alltag with two layers and a
 * subscription, on a stored order the test sets through the real store.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarPrioritiesList } from '@/app/components/CalendarPrioritiesList';
import { loadCalendarPriorities, saveCalendarPriorities } from '@/app/lib/calendar-priorities';
import { dropLocal } from '@/app/lib/local-store';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'prio-host';

/** `stored` null = nothing stored yet (the list seeds its own order). */
export async function mountPriorities(stored: string[] | null): Promise<void> {
  await i18n.changeLanguage('de');
  dropLocal('aregoland_calendar_priorities');
  if (stored) saveCalendarPriorities(stored);
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement(CalendarPrioritiesList, {
      layers: [
        { spaceId: 'A', spaceName: 'Schule', color: 'blue', visible: true },
        { spaceId: 'B', spaceName: 'Verein', color: 'green', colorOverride: 'pink', visible: true },
      ],
      subscriptions: [
        // B again as a subscription: one row only, the layer's.
        { spaceId: 'B', spaceName: 'Verein (Abo)', spaceColor: 'green', subToken: 't1', subscribedAt: '2026-10-01T00:00:00Z', lastSyncedAt: null, visible: true },
        { spaceId: 'C', spaceName: 'Chor', spaceColor: 'amber', subToken: 't2', subscribedAt: '2026-10-01T00:00:00Z', lastSyncedAt: null, visible: true },
      ] as never,
    }),
  );
  await new Promise((r) => setTimeout(r, 200));
}

/** What the store holds now. */
export function storedOrder(): string[] {
  return loadCalendarPriorities();
}
