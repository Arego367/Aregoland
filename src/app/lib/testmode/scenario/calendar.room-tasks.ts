import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { childRoomTaskToCalendarEvent, isRoomTaskChildEventId, isRoomTaskEventId, makeRoomTaskChildEventId, makeRoomTaskEventId, mapRoomGradientToCalendarColor, parseRoomTaskChildEventId, parseRoomTaskEventId, roomTaskToCalendarEvent } from '@/app/lib/calendar-room-tasks-bridge';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4024e (card 5, 5.53/5.79): a room task with a due date as a read-only entry
 * of the own and of a guardian's calendar, on this device's core (cards
 * module, part `rooms`). The entry stands all day on the due date in the
 * house's colour, a task without a due date makes none; the ids of both kinds
 * go there and back (a task id may hold `:`), a child's id is never an own
 * one; a house colour that only names a prototype is `teal`. Pure: made-up
 * tasks and houses, nothing of the person's is read or written.
 */
export default scenarioOf({
  id: 'calendar.room-tasks',
  texts: {
    title: 'Alltag: Raum-Aufgaben im Kalender',
    steps: {
      entry: 'Aufgabe mit Fälligkeit steht ganztägig im Kalender',
      ids: 'Eintrag führt zurück in Haus und Aufgabe',
      child: 'Aufgabe des Kindes erscheint beim Verwalter',
      colour: 'Hausfarbe wird zur Kalenderfarbe',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const task = { id: `testlauf-${nonce}:t`, title: 'Testlauf: Müll rausbringen', dueDate: '2026-11-03', status: 'open', assignedTo: ['ich'] };
    const space = { id: `testlauf-${nonce}`, name: 'Testlauf-Haus', color: 'from-emerald-600 to-teal-500' };
    await ctx.step('entry', async () => {
      const ev = roomTaskToCalendarEvent({ task, space } as never);
      if (!ev || ev.date !== '2026-11-03' || ev.duration !== 'allday' || ev.color !== 'green') throw new Error(`the entry is ${JSON.stringify(ev)}`);
      if (roomTaskToCalendarEvent({ task: { ...task, dueDate: '' }, space } as never) !== null) throw new Error('a task without a due date shows');
    });
    await ctx.step('ids', async () => {
      const id = makeRoomTaskEventId(space.id, task.id);
      const p = parseRoomTaskEventId(id);
      if (p?.spaceId !== space.id || p?.taskId !== task.id) throw new Error(`the id came back as ${JSON.stringify(p)}`);
      const cid = makeRoomTaskChildEventId('kind', space.id, task.id);
      if (isRoomTaskEventId(cid) || parseRoomTaskChildEventId(cid)?.childId !== 'kind') throw new Error('a child’s id is read as an own one');
    });
    await ctx.step('child', async () => {
      const ev = childRoomTaskToCalendarEvent({ task, space, child: { childId: 'kind' } } as never);
      if (!ev || !isRoomTaskChildEventId(ev.id)) throw new Error(`the child’s entry is ${JSON.stringify(ev)}`);
    });
    await ctx.step('colour', async () => {
      if (mapRoomGradientToCalendarColor('from-constructor-500') !== 'teal') throw new Error('a prototype name became a colour');
      if (mapRoomGradientToCalendarColor('#123456') !== '#123456') throw new Error('a hex colour was changed');
    });
  },
});
