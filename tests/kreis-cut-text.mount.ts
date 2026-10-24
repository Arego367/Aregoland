/**
 * Cases for `kreis-cut-text.spec.ts` (3283: the Kreis text fixes 3272a,
 * 3110p, 3110s had no test). The base stock comes from
 * `ui-standard-audit.base.ts` (two linked children, no group); here stands
 * only the pocket money of Mia: a weekly credit since five weeks, so her
 * ledger holds about five bookings and its „Ganzes Kassenbuch ansehen (…)"
 * line is long.
 */
import React from 'react';

import KreisScreen from '@/app/components/KreisScreen';

import { heute, IDENTITY, makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

const MIA = 'AL-TEST-KIND-0009';

function daysAgo(n: number): string {
  const d = new Date(`${heute()}T12:00:00`);
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const CASES: AuditCases = {
  'kreis/taschengeld': {
    deck: '3283',
    modus: 'ansicht',
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
    seed: () => {
      localStorage.removeItem('aregoland_chats');
      localStorage.setItem('aregoland_pocket_money_ledger', '[]');
      localStorage.setItem('aregoland_pocket_money_requests', '[]');
      localStorage.setItem('aregoland_pocket_money_config', JSON.stringify({
        [MIA]: {
          childId: MIA, amountCents: 250, rhythm: 'weekly', weekday: new Date(`${heute()}T12:00:00`).getDay(),
          startDate: daysAgo(34), active: true, configuredBy: IDENTITY.deviceId,
          updatedAt: `${daysAgo(34)}T08:00:00.000Z`, history: [], carried: [],
        },
      }));
    },
  },
};

export const { mountCase, unmountCase } = makeCaseApi(CASES);
