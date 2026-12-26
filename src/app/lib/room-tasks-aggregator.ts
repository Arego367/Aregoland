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
import { loadLinkedChildren, type CachedLinkedChild } from '@/app/lib/guardian-children';
import { houseRoles, houseText, type HouseSyncRules } from '@/app/lib/core/house-core';
import { bindingFor } from '@/app/lib/identities/registry';
import { readIdentityKeys } from '@/app/lib/identities/keys';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import type { SpaceTextColor } from '@/app/lib/space-text-color';

// 4013f (N2, 3642s): which tasks are mine or my children's, and their order,
// run in the core (`core/src/cards/house/room_templates.rs`, part `roles`).
// Here stay my device in a profile's house (`myIdIn`), which the core asks,
// and the linked children, handed in.
const RULES: HouseSyncRules = {
  myIdIn: (spaceId: string, pageId: string) => myIdIn(spaceId, pageId),
};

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

/**
 * Alle mir zugewiesenen, offenen RoomTasks über alle Räume hinweg.
 *
 * „Offen" heisst hier `status !== 'done'` — erledigte Tasks bleiben im Raum
 * sichtbar, im Alltag aber nicht. Sortiert nach `dueDate` aufsteigend
 * (Tasks ohne Fälligkeit ans Ende), zweitrangig nach `createdAt`.
 */
/** 3301 (H5c): my device id in a Haus — the bound identity's (a profile's), else `pageId`. */
export function myIdIn(spaceId: string, pageId: string): string {
  // 5202g: the choice (a bound profile with its keys here, else the page) is the core's — the same as `room-tasks.ts`.
  const bound = bindingFor('haus', spaceId)?.identityId ?? null;
  return houseRoles<string>('houseOwnId', {
    bound: houseText(bound), active: houseText(activeSignalIdentityId()),
    boundDevice: houseText(bound ? readIdentityKeys(bound)?.deviceId ?? null : null), pageId: houseText(pageId),
  });
}

export function loadMyAssignedRoomTasks(myId: string): AggregatedRoomTask[] {
  return houseRoles<AggregatedRoomTask[]>('loadMyAssignedRoomTasks', { myId: houseText(myId) }, RULES);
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
export function loadChildrenAssignedRoomTasks(myId: string, children: CachedLinkedChild[] = loadLinkedChildren()): ChildRoomTasksBundle[] {
  if (!myId) return [];
  // A bundle names its child by its place in the list handed in — the caller gets its own child objects.
  const bundles = houseRoles<Array<{ child: number; items: AggregatedRoomTask[] }>>('loadChildrenAssignedRoomTasks', {
    myId: houseText(myId), children: houseText(children),
  });
  return bundles.map((b) => ({ child: children[b.child], items: b.items }));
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
