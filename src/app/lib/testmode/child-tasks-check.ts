/**
 * 4477acb (card 6 6.34d) — the two halves of `house.child-tasks`: what the
 * parent's reader finds in a real house, and the section it draws.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { RoomTask } from '@/app/types';
import { ChildFromSpacesSection } from '@/app/components/DayView';
import type { CachedLinkedChild } from '@/app/lib/guardian-children';
import { loadChildrenAssignedRoomTasks, type ChildRoomTasksBundle } from '@/app/lib/room-tasks-aggregator';
import { loadRoomTasks, saveRoomTasks } from '@/app/lib/room-tasks';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { newNonce } from '@/app/lib/testmode/test-text';

/**
 * Reads the parent's bundles while five made-up tasks lie in the house's list:
 * two open ones of the child (one due), a done one, one of `me` and one of a
 * child outside. Put in, read and taken out without a pause, so no house sync
 * can pick them up.
 */
export function childTasksOf(
  spaceId: string, me: string, childId: string, outsideId: string, children?: CachedLinkedChild[],
): { ids: { run: string }; bundles: ChildRoomTasksBundle[] } {
  const run = `pruef-kind-${newNonce()}`;
  const at = new Date().toISOString();
  const task = (id: string, title: string, assignedTo: string, more: Partial<RoomTask> = {}): RoomTask => ({
    id: `${run}-${id}`, spaceId, title, assignedTo: [assignedTo], status: 'open', proofRequired: false,
    proofVisibility: 'requester_and_assignee', tags: [], createdBy: me, createdAt: at, updatedAt: at, ...more,
  });
  const before = loadRoomTasks(spaceId);
  const put = saveRoomTasks(spaceId, [
    ...before,
    task('rasen', 'Prüf-Rasen', childId, { status: 'in_progress' }),
    task('muell', 'Prüf-Müll', childId, { dueDate: '2026-03-12' }),
    task('fertig', 'Prüf-Fertig', childId, { status: 'done' }),
    task('eigen', 'Prüf-Eigen', me),
    task('fremd', 'Prüf-Fremd', outsideId),
  ]);
  try {
    if (!put) throw new Error('die Aufgaben des Hauses ließen sich auf diesem Gerät nicht speichern');
    return { ids: { run }, bundles: children ? loadChildrenAssignedRoomTasks(me, children) : loadChildrenAssignedRoomTasks(me) };
  } finally {
    saveRoomTasks(spaceId, before);
  }
}

/** The section as Alltag draws it: every task with its state, one tap each, nothing that changes a state. */
export async function checkChildTasksCard(signal: AbortSignal, bundle: ChildRoomTasksBundle, spaceId: string): Promise<void> {
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
  const opened: string[] = [];
  try {
    flushSync(() => root.render(createElement(ChildFromSpacesSection, { bundle, defaultOpen: true, onOpenSpaceTasks: (id: string) => opened.push(id) })));
    const said = host.textContent ?? '';
    const missing = [
      i18n.t('day.fromSpacesChildTitle', { name: bundle.child.displayName }), ...bundle.items.map((i) => i.task.title),
      i18n.t('spaces.roomTasks.statusOpen'), i18n.t('spaces.roomTasks.statusInProgress'),
    ].filter((w) => !said.includes(w));
    if (missing.length) throw new Error(`in der Karte fehlt: ${missing.join(', ')}`);
    const rows = bundle.items.map((i) => [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes(i.task.title)));
    if (rows.some((r) => r.length !== 1)) throw new Error(`Knöpfe je Aufgabe: ${rows.map((r) => r.length).join(', ')} statt einem`);
    // The head of the section is the only other button.
    const more = host.querySelectorAll('button').length - rows.length;
    if (more !== 1) throw new Error(`${more - 1} Knöpfe zu viel in der Karte: der Elternteil liest nur`);
    flushSync(() => rows[0][0].click());
    if (opened.join() !== spaceId) throw new Error(`ein Tippen öffnet ${opened.join() || 'nichts'} statt des Hauses`);
  } finally {
    done();
  }
}
