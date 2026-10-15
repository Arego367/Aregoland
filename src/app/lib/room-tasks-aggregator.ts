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
import { loadLinkedChildren, type CachedLinkedChild } from '@/app/lib/guardian-children';
import { loadSpaceTextColor } from '@/app/lib/spaces-domain';
import { readLocal } from '@/app/lib/local-store';
import { bindingFor } from '@/app/lib/identities/registry';
import { readIdentityKeys } from '@/app/lib/identities/keys';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import type { SpaceTextColor } from '@/app/lib/space-text-color';

const SPACES_KEY = 'aregoland_spaces';

export interface AggregatorSpaceLite {
  id: string;
  name: string;
  /** Tailwind-Gradient-Klassen-String (z.B. `from-blue-600 to-cyan-500`). */
  color?: string;
  /**
   * Vom Haus gewählte Schriftfarbe auf seiner Farb-Fläche (0.1.42). Fehlt sie,
   * bleibt der Marker bei Weiß.
   */
  textColor?: SpaceTextColor;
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
  members?: Array<{ deviceId?: string; memberDevices?: { devices?: Array<{ deviceId?: string }> } } | null | undefined>;
}

function loadSpaceList(): SpaceRaw[] {
  try {
    // Through the local-store door, so a house list on the P16 shelf is seen.
    const raw = readLocal(SPACES_KEY);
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
    // 1221: Auch ein Geschwister-Gerät desselben Kontos ist Mitglied — sonst
    // fehlten meine Haus-Aufgaben auf meinem Zweitgerät.
    if (m && (m.deviceId === myId || m.memberDevices?.devices?.some(d => d?.deviceId === myId))) return true;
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
/** 3301 (H5c): my device id in a Haus — the bound identity's (a profile's), else `pageId`. */
function myIdIn(spaceId: string, pageId: string): string {
  const bound = bindingFor('haus', spaceId);
  if (!bound || bound.identityId === activeSignalIdentityId()) return pageId;
  return readIdentityKeys(bound.identityId)?.deviceId ?? pageId;
}

export function loadMyAssignedRoomTasks(myId: string): AggregatedRoomTask[] {
  if (!myId) return [];
  const spaces = loadSpaceList();
  const out: AggregatedRoomTask[] = [];
  for (const s of spaces) {
    // 3301 (H5c): in a profile's Haus I am the profile's device.
    const me = s?.id ? myIdIn(s.id, myId) : myId;
    if (!s?.id || !isMemberOf(s, me)) continue;
    const tasks = loadRoomTasks(s.id);
    for (const t of tasks) {
      if (t.status === 'done') continue;
      if (!t.assignedTo?.includes(me)) continue;
      out.push({
        task: t,
        space: {
          id: s.id,
          name: s.name ?? s.id,
          color: s.color,
          // 0.1.42: Aufschrift auf der Haus-Farbe — Wahl des Hauses, ohne Wahl weiss.
          textColor: loadSpaceTextColor(s.id),
          template: s.template,
        },
      });
    }
  }
  sortAggregated(out);
  return out;
}

/** Aggregierter Kind-Task: trägt zusätzlich den Kind-Kontext. */
export interface AggregatedChildRoomTask extends AggregatedRoomTask {
  child: CachedLinkedChild;
}

/** Pro Kind aufgeschlüsseltes Bündel für die DayView-Sub-Sektion (1158f). */
export interface ChildRoomTasksBundle {
  child: CachedLinkedChild;
  items: AggregatedRoomTask[];
}

/**
 * 1158f — alle offenen RoomTasks meiner verknüpften Kinder, gruppiert pro
 * Kind. Liefert nur Räume, in denen sowohl der Verwalter (`myId`) als auch
 * das Kind Mitglied sind (Kind-in-Raum-Schutz 4.10/4.11) — kein
 * Kollektiv-View über alle Räume des Kindes, sondern Sichtbarkeit
 * gebunden an die geteilte Raum-Mitgliedschaft.
 *
 * „Offen" wie in {@link loadMyAssignedRoomTasks}: `status !== 'done'`.
 * Sortierung innerhalb eines Kindes nach Fälligkeit. Kinder ohne Tasks
 * werden weggefiltert — der DayView soll nicht mit leeren Sektionen für
 * jedes Kind anschwellen.
 */
export function loadChildrenAssignedRoomTasks(myId: string): ChildRoomTasksBundle[] {
  if (!myId) return [];
  const children = loadLinkedChildren();
  if (children.length === 0) return [];
  const spaces = loadSpaceList();
  const out: ChildRoomTasksBundle[] = [];
  for (const child of children) {
    if (!child.childId || child.childId === myId) continue;
    const items: AggregatedRoomTask[] = [];
    for (const s of spaces) {
      if (!s?.id) continue;
      if (!isMemberOf(s, myId)) continue;
      if (!isMemberOf(s, child.childId)) continue;
      for (const t of loadRoomTasks(s.id)) {
        if (t.status === 'done') continue;
        if (!t.assignedTo?.includes(child.childId)) continue;
        items.push({
          task: t,
          space: {
            id: s.id,
            name: s.name ?? s.id,
            color: s.color,
            textColor: loadSpaceTextColor(s.id),
            template: s.template,
          },
        });
      }
    }
    if (items.length === 0) continue;
    sortAggregated(items);
    out.push({ child, items });
  }
  return out;
}

/**
 * Flache Liste aller Kind-Tasks mit Kind-Kontext — für die Kalender-Bridge
 * (1158f). Eltern-Kalender rendert Bridge-Events mit Kind-Avatar/Marker.
 * Filterregeln identisch zu {@link loadChildrenAssignedRoomTasks}.
 */
export function loadChildrenAssignedRoomTasksFlat(myId: string): AggregatedChildRoomTask[] {
  const out: AggregatedChildRoomTask[] = [];
  for (const bundle of loadChildrenAssignedRoomTasks(myId)) {
    for (const item of bundle.items) {
      out.push({ ...item, child: bundle.child });
    }
  }
  return out;
}

function sortAggregated(list: AggregatedRoomTask[]): void {
  list.sort((a, b) => {
    const aDue = a.task.dueDate ?? '￿';
    const bDue = b.task.dueDate ?? '￿';
    if (aDue !== bDue) return aDue.localeCompare(bDue);
    return (a.task.createdAt ?? '').localeCompare(b.task.createdAt ?? '');
  });
}
