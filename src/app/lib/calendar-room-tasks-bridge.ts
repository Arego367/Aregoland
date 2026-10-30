/**
 * Room tasks → calendar bridge (1158d; card 5 5.53, the child variant 6.34d).
 *
 * Builds virtual, read-only `CalendarEvent` records from the {@link RoomTask}s
 * assigned to me (`myId`) in any of my houses that carry a `dueDate` and are
 * not `done`. The bridge writes **nothing** into `aregoland_calendar_events` —
 * `CalendarScreen` only mixes the virtual events into its `eventsMap`, and a
 * status change to `done` takes them away again.
 *
 * Which room tasks are mine (or my linked children's) is card 6's
 * cross-house reader ({@link loadMyAssignedRoomTasks}, 1158c). The rules of
 * the entry — the house gradient's colour, the entry itself, the ids
 * `room-task:<house>:<task>` and `room-task-child:<child>:<house>:<task>` —
 * run in the core since 4024 (`core/src/cards/day/rooms.rs`, part `rooms`);
 * this file is their adapter. A record comes from the house sync, so it
 * crosses as foreign input ({@link crossed}); the core's entry gets the
 * record's own title and due date put back.
 *
 * `MonthView`/`DaysView` recognise the entries by their id marker and show a
 * `ClipboardCheck` icon; `CalendarScreen.openDetail` takes the id apart via
 * {@link parseRoomTaskEventId} and calls `onOpenSpaceTasks(spaceId)`.
 */

import type { CalendarEvent } from '@/app/types';
import {
  loadMyAssignedRoomTasks,
  loadChildrenAssignedRoomTasksFlat,
  type AggregatedChildRoomTask,
  type AggregatedRoomTask,
} from '@/app/lib/room-tasks-aggregator';
import { askDay } from '@/app/lib/day-core';
import { foreign } from '@/app/lib/day-wire-guard';

/** Stable id marker of the entries; the core holds the same text. */
export const ROOM_TASK_EVENT_PREFIX = 'room-task:';

/**
 * 1158f — id marker of a child's room task in the guardian's calendar. Its
 * own marker so the views can show the child marker and the tap opens the
 * child's house; checked BEFORE {@link ROOM_TASK_EVENT_PREFIX}, which it
 * starts like.
 */
export const ROOM_TASK_CHILD_EVENT_PREFIX = 'room-task-child:';

type Rec = Record<string, unknown>;

/** How deep an id is read: `String()` of an array joins its elements. */
const ID_LEVELS = 16;

/** Only the named members of a record, each crossed at its depth. */
function slim(o: unknown, members: Record<string, number>): unknown {
  if (o === null || typeof o !== 'object') return o;
  const out: Rec = {};
  for (const k of Object.keys(members)) out[k] = foreign((o as Rec)[k], members[k]);
  return out;
}

/**
 * A room task entry as it crosses to the core: only the members the rules
 * read, foreign keys escaped (`foreign`), the title and due date emptied
 * below their own type (only their truthiness is read; they come back from
 * the record).
 */
function crossed(entry: unknown, withChild: boolean): unknown {
  if (entry === null || typeof entry !== 'object') return entry;
  const e = entry as Rec;
  const out: Rec = {
    task: slim(e.task, { id: ID_LEVELS, title: 1, dueDate: 1 }),
    space: slim(e.space, { id: ID_LEVELS, color: 1 }),
  };
  if (withChild) out.child = slim(e.child, { childId: ID_LEVELS });
  return out;
}

/** The core's entry with the record's own title and due date. */
function entryOf(entry: unknown, q: 'event' | 'childEvent'): CalendarEvent | null {
  const ev = askDay<CalendarEvent | null>('rooms', q, { entry: crossed(entry, q === 'childEvent') });
  if (!ev) return null;
  const task = (entry as { task: Rec }).task;
  ev.title = task.title as string;
  ev.date = task.dueDate as string;
  return ev;
}

/**
 * The house gradient (`from-blue-600 to-cyan-500`) as one of the six
 * calendar colours (`COLORS` in `CalendarScreen`); a hex colour as it is,
 * `teal` when nothing matches (the „Aus Räumen" marker's colour, 1158c).
 */
export function mapRoomGradientToCalendarColor(gradient: string | undefined): string {
  return askDay<string>('rooms', 'color', { gradient: foreign(gradient, 1) });
}

/**
 * One room task as a virtual calendar entry; `null` without a `dueDate`
 * (room tasks without one stay in the „Aus Räumen" section only). 1172b: a
 * recurring room task only ever has its next occurrence (`dueDate` moves on
 * when it is done, `room-tasks.ts`), so `recurrence` is NOT handed on as an
 * `rrule` — the calendar shows it on its current due date only.
 */
export function roomTaskToCalendarEvent(entry: AggregatedRoomTask): CalendarEvent | null {
  return entryOf(entry, 'event');
}

/** All open room tasks assigned to me with a due date, as calendar entries. */
export function buildRoomTaskCalendarEvents(myId: string): CalendarEvent[] {
  if (!myId) return [];
  const out: CalendarEvent[] = [];
  for (const entry of loadMyAssignedRoomTasks(myId)) {
    const ev = roomTaskToCalendarEvent(entry);
    if (ev) out.push(ev);
  }
  return out;
}

/** Stable, parsable entry id. */
export function makeRoomTaskEventId(spaceId: string, taskId: string): string {
  return askDay<string>('rooms', 'id', { spaceId: foreign(spaceId, ID_LEVELS), taskId: foreign(taskId, ID_LEVELS) });
}

/** True for an own entry's id (never a child's). */
export function isRoomTaskEventId(id: string): boolean {
  return askDay<boolean>('rooms', 'isId', { id: foreign(id, 1) });
}

/** An entry id as `{ spaceId, taskId }`, or `null`. */
export function parseRoomTaskEventId(id: string): { spaceId: string; taskId: string } | null {
  return askDay<{ spaceId: string; taskId: string } | null>('rooms', 'parse', { id: foreign(id, 1) });
}

/**
 * 1158f — a child's room task as a virtual entry of the guardian's
 * calendar; `null` without a `dueDate`, no `rrule` (as above).
 */
export function childRoomTaskToCalendarEvent(entry: AggregatedChildRoomTask): CalendarEvent | null {
  return entryOf(entry, 'childEvent');
}

/**
 * 1158f — guardian's view: the open room tasks of the linked children as
 * calendar entries. Card 6's reader filters (houses of guardian AND child,
 * `dueDate` set, not `done`).
 */
export function buildChildRoomTaskCalendarEvents(myId: string): CalendarEvent[] {
  if (!myId) return [];
  const out: CalendarEvent[] = [];
  for (const entry of loadChildrenAssignedRoomTasksFlat(myId)) {
    const ev = childRoomTaskToCalendarEvent(entry);
    if (ev) out.push(ev);
  }
  return out;
}

/** Stable, parsable id of a child's entry. */
export function makeRoomTaskChildEventId(childId: string, spaceId: string, taskId: string): string {
  return askDay<string>('rooms', 'childId', {
    childId: foreign(childId, ID_LEVELS),
    spaceId: foreign(spaceId, ID_LEVELS),
    taskId: foreign(taskId, ID_LEVELS),
  });
}

/** True for a child's entry id. */
export function isRoomTaskChildEventId(id: string): boolean {
  return askDay<boolean>('rooms', 'isChildId', { id: foreign(id, 1) });
}

/** A child's entry id as `{ childId, spaceId, taskId }`, or `null`. */
export function parseRoomTaskChildEventId(id: string): { childId: string; spaceId: string; taskId: string } | null {
  return askDay<{ childId: string; spaceId: string; taskId: string } | null>('rooms', 'parseChild', { id: foreign(id, 1) });
}
