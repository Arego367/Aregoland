/**
 * Mount helper for `day-approval-rows.spec.ts` (3203a, audit P8-2/P8-3/P8-4).
 *
 * The real day view for today with shared tasks in three situations:
 *  - `withdraw`: a daily approval series owned by someone else; I am a member
 *    and have reported today's occurrence (pending).
 *  - `ownerOnly`: my one-off task, shared with two members, me not taking part
 *    (5.66). Both members are done today; the master record still says open.
 *  - `ownerOnlyOpen`: the same, one member still open, while the master record
 *    carries a stale „done" from two days ago; plus a plain task of mine as the
 *    control for the hold menu.
 *  - `hold`: as `ownerOnlyOpen` with a master record that is not stale — the
 *    hold-menu case stands on its own fixture.
 * Lies under tests/: the dev server serves it, the production build never sees it.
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

export const HOST_ID = 'day-approval-rows-host';
const ME = 'AL-TEST-ICH-3203';
const OWNER = 'AL-TEST-MAMA-3203';

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function tasksFor(kind: string, day: string, nowIso: string) {
  if (kind === 'withdraw') {
    return [{
      id: 'task-3203-serie', title: 'Zimmer aufräumen', status: 'open', createdAt: `${day}T06:00:00.000Z`,
      updatedAt: nowIso, dueDate: day, recurrence: 'FREQ=DAILY', requiresApproval: true, invitedBy: OWNER,
      invitedMembers: [
        { deviceId: OWNER, name: 'Mama', status: 'open', updatedAt: nowIso },
        { deviceId: ME, name: 'Ich', status: 'open', updatedAt: nowIso, pendingApprovals: { [day]: { reportedAt: nowIso } } },
      ],
    }];
  }
  const second = kind === 'ownerOnly' ? 'done' : 'open';
  // `ownerOnlyOpen`: the master record carries a stale „done" from two days ago
  // (a mirrored status) — the members say it is still open.
  const stale = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const master = kind === 'ownerOnlyOpen'
    ? { status: 'done', completedAt: stale }
    : { status: 'open' };
  return [
    {
      id: 'task-3203-owner', title: 'Müll rausbringen', ...master, createdAt: `${day}T06:00:00.000Z`,
      updatedAt: `${day}T06:00:00.000Z`, dueDate: day, invitedBy: ME,
      invitedMembers: [
        { deviceId: 'AL-TEST-LEA-3203', name: 'Lea', status: 'done', updatedAt: nowIso },
        { deviceId: 'AL-TEST-TOM-3203', name: 'Tom', status: second, updatedAt: nowIso },
      ],
    },
    {
      id: 'task-3203-own', title: 'Blumen gießen', status: 'open', createdAt: `${day}T06:00:00.000Z`,
      updatedAt: `${day}T06:00:00.000Z`, dueDate: day,
    },
  ];
}

export async function mountDay(kind: 'withdraw' | 'ownerOnly' | 'ownerOnlyOpen' | 'hold'): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich' }));
  const day = today();
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasksFor(kind, day, new Date().toISOString())));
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
  await new Promise((r) => setTimeout(r, 250));
}

/** My member entry of the approval series, as stored. */
export function myEntry(): Record<string, unknown> | null {
  const list = JSON.parse(localStorage.getItem(TASKS_KEY) ?? '[]') as { id: string; invitedMembers?: { deviceId: string }[] }[];
  return (list.find((t) => t.id === 'task-3203-serie')?.invitedMembers?.find((m) => m.deviceId === ME) as Record<string, unknown>) ?? null;
}

export function storedTask(id: string): Record<string, unknown> | null {
  const list = JSON.parse(localStorage.getItem(TASKS_KEY) ?? '[]') as { id: string }[];
  return (list.find((t) => t.id === id) as Record<string, unknown>) ?? null;
}

export function todayIso(): string { return today(); }
