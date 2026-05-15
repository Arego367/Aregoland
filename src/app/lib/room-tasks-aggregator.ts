/**
 * Cross-Raum-Aggregator für Räume-Aufgaben (1158c).
 *
 * Durchläuft alle Räume in `aregoland_spaces`, in denen `myId` Mitglied
 * (oder Gründer) ist, lädt pro Raum die RoomTasks aus dem raum-lokalen
 * Storage (`room-tasks.ts`) und gibt die mir zugewiesenen, nicht-erledigten
 * Tasks angereichert mit Raum-Metadaten (Name, Farbe, Template) zurück.
 *
 * Reine Lese-Lib — keine Mutation, kein Sync. UI-Pfad: DayView-Sektion
 * „Aus Räumen". Status-Aktionen aus dem Alltag laufen über die bestehende
 * `room-tasks`-CRUD-Lib + den `aregoland-send-room-task-*`-Fan-Out im
 * App-Layer; dieser Aggregator ist read-only.
 */

import type { RoomTask } from '@/app/types';
import { loadRoomTasks } from '@/app/lib/room-tasks';

const SPACES_KEY = 'aregoland_spaces';

export interface AggregatorSpaceLite {
  id: string;
  name: string;
  /** Tailwind-Gradient-Klassen-String (z.B. `from-blue-600 to-cyan-500`). */
  color?: string;
  template?: string;
}

export interface AggregatedRoomTask {
  task: RoomTask;
  space: AggregatorSpaceLite;
}

interface SpaceRaw {
  id?: string;
  name?: string;
  color?: string;
  template?: string;
  founderId?: string;
  members?: Array<{ aregolandId?: string } | null | undefined>;
}

function loadSpaceList(): SpaceRaw[] {
  try {
    const raw = localStorage.getItem(SPACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SpaceRaw[]) : [];
  } catch {
    return [];
  }
}

function isMemberOf(space: SpaceRaw, myId: string): boolean {
  if (space.founderId === myId) return true;
  for (const m of space.members ?? []) {
    if (m && m.aregolandId === myId) return true;
  }
  return false;
}

/**
 * Alle mir zugewiesenen, offenen RoomTasks über alle Räume hinweg.
 *
 * „Offen" heisst hier `status !== 'done'` — erledigte Tasks bleiben im Raum
 * sichtbar, im Alltag aber nicht. Sortiert nach `dueDate` aufsteigend
 * (Tasks ohne Fälligkeit ans Ende), zweitrangig nach `createdAt`.
 */
export function loadMyAssignedRoomTasks(myId: string): AggregatedRoomTask[] {
  if (!myId) return [];
  const spaces = loadSpaceList();
  const out: AggregatedRoomTask[] = [];
  for (const s of spaces) {
    if (!s?.id || !isMemberOf(s, myId)) continue;
    const tasks = loadRoomTasks(s.id);
    for (const t of tasks) {
      if (t.status === 'done') continue;
      if (!t.assignedTo?.includes(myId)) continue;
      out.push({
        task: t,
        space: {
          id: s.id,
          name: s.name ?? s.id,
          color: s.color,
          template: s.template,
        },
      });
    }
  }
  out.sort((a, b) => {
    const aDue = a.task.dueDate ?? '￿';
    const bDue = b.task.dueDate ?? '￿';
    if (aDue !== bDue) return aDue.localeCompare(bDue);
    return (a.task.createdAt ?? '').localeCompare(b.task.createdAt ?? '');
  });
  return out;
}
