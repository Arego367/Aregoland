import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addTask, addTaskList, askInTaskSession, changeTask, loadTasks, makeTask, removeTask, removeTaskList, taskReminderRow, taskReminderRules, taskSwitches, taskSubtasks, taskSwitchFields, taskWaitChoices, taskWaitDeps, taskWaitRows, updateTask, updateTaskList } from '@/app/lib/tasks';
import type { CalendarEvent, Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477qz (card 5 5.39, 5.45): the page „Neue Aufgabe" / „Aufgabe bearbeiten"
 * hands its fields to the core, on the web and in the native app — what it
 * names is written, what it does not name stays, and what only stands with a
 * due date or a repetition goes with it. Makes its own tasks and removes them.
 */
export default scenarioOf({
  id: 'calendar.task-page',
  texts: {
    title: 'Aufgabe anlegen und bearbeiten',
    steps: {
      make: 'Eine neue Aufgabe trägt alles, was auf der Seite steht',
      change: 'Beim Bearbeiten ändert sich nur, was die Seite nennt',
      depends: 'Was nur mit Datum oder Wiederholung gilt, geht mit ihnen',
      switches: 'Die Schalter stehen so, wie die Aufgabe gespeichert ist',
      off: 'Ein ausgeschalteter Schalter nimmt mit, was unter ihm stand',
      waits: 'Worauf die Aufgabe wartet, steht nach dem Speichern wieder da',
      circle: 'Zwei Aufgaben können nicht aufeinander warten',
      subs: 'Sub-Aufgaben stehen auf der Seite ihrer Aufgabe, die älteste zuerst',
      house: 'Eine Aufgabe im Haus zeigt ihre Sub-Aufgaben und kann auf andere Aufgaben des Hauses warten',
      group: 'Eine neue Aufgabe in der Liste einer Gruppe gehört zur Gruppe',
      photos: 'Ein entferntes Foto geht, die anderen Fotos der Aufgabe bleiben',
      copy: 'Die Kopie einer Aufgabe behält ihre Fotos, wenn die erste gelöscht wird',
      locked: 'Eine fremde Aufgabe wird nicht umgeschrieben',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-page-me';
    const made: string[] = [];
    const stored = (id: string) => loadTasks().find((x) => x.id === id);
    try {
      let id = '';
      await ctx.step('make', async () => {
        id = makeTask({
          title: 'Testlauf: Aufgabenseite', dueDate: '2026-11-04', description: 'Zeile', color: 'green',
          recurrence: 'FREQ=WEEKLY;BYDAY=WE', dueTime: '17:00', priority: 7, priorityEscalation: true, ...taskReminderRules([taskReminderRow()], true),
        }).id;
        made.push(id);
        const t = stored(id);
        if (t?.status !== 'open' || t.recurrence !== 'FREQ=WEEKLY;BYDAY=WE' || t.dueTime !== '17:00' || !t.priorityEscalation) throw new Error(`made as ${JSON.stringify(t)}`);
        if (t.reminder?.atMinutes !== 540 || t.reminders?.length !== 1) throw new Error('the 09:00 reminder is not on it');
      });
      await ctx.step('change', async () => {
        changeTask(`${id}@2026-11-11`, { title: 'Testlauf: umbenannt', description: undefined }, ME, [ME]);
        const t = stored(id);
        if (t?.title !== 'Testlauf: umbenannt' || t.description !== undefined) throw new Error('a named field was not written');
        if (t.color !== 'green' || t.priority !== 7 || t.recurrence !== 'FREQ=WEEKLY;BYDAY=WE') throw new Error('a field not named was changed');
      });
      await ctx.step('depends', async () => {
        changeTask(id, { recurrence: undefined }, ME, [ME]);
        if (stored(id)?.priorityEscalation || stored(id)?.dueTime !== '17:00') throw new Error('„Wird wichtiger“ stayed without the repetition');
        changeTask(id, { recurrence: 'FREQ=DAILY', dueDate: undefined }, ME, [ME]);
        if (stored(id)?.recurrence || stored(id)?.dueTime) throw new Error('the repetition or „Muss bis“ stayed without the due date');
      });
      // 4477sp: „Weitere Angaben" — which switches a task opens with, and what they save.
      await ctx.step('switches', async () => {
        const fresh = taskSwitches();
        if (fresh.dueTimeOn || fresh.priorityOn || fresh.multiOn || fresh.timeBlockOn || fresh.listOn || fresh.waits) throw new Error(`a new task opens with ${JSON.stringify(fresh)}`);
        if (fresh.dueTime !== '18:00' || fresh.priority !== 5 || fresh.timesPerDay !== 2) throw new Error(`the first values read ${JSON.stringify(fresh)}`);
        if (!taskSwitches(undefined, 'tm-list').listOn) throw new Error('a new entry of a list does not name its list');
        const on = { ...fresh, dueTimeOn: true, dueTime: '17:30', priorityOn: true, priority: 8, rises: true, multiOn: true, timesPerDay: 3, timeBlockOn: true, timeBlockId: 'tm-block' };
        changeTask(id, { dueDate: '2026-11-04', recurrence: 'FREQ=DAILY', ...taskSwitchFields(on, true, true) }, ME, [ME]);
        const again = taskSwitches(stored(id));
        for (const k of ['dueTimeOn', 'dueTime', 'priorityOn', 'priority', 'rises', 'multiOn', 'timesPerDay', 'timeBlockOn', 'timeBlockId'] as const) {
          if (again[k] !== on[k]) throw new Error(`${k} opened again as ${String(again[k])}`);
        }
        if (again.raised !== 10) throw new Error(`missed days lifted the priority to ${String(again.raised)}`);
      });
      await ctx.step('off', async () => {
        const kept = taskSwitches(stored(id));
        const off = { ...kept, dueTimeOn: false, priorityOn: false, multiOn: false, timeBlockOn: false };
        changeTask(id, taskSwitchFields(off, true, true), ME, [ME]);
        const t = stored(id);
        if (t?.dueTime || t?.priorityEscalation || t?.timesPerDay || t?.timeBlockId || t?.allowMultiTap) throw new Error(`a switch turned off left ${JSON.stringify(t)}`);
        if (t?.priority !== 5 || t.recurrence !== 'FREQ=DAILY') throw new Error('the priority is not normal again, or the repetition went');
        if (taskSwitchFields({ ...kept, rises: true }, true, false).priorityEscalation) throw new Error('„Wird wichtiger“ was saved without a repetition');
      });
      // 4477sq: „Wartet auf …" — the rows a task opens with, what they save, what can be added.
      await ctx.step('waits', async () => {
        const source = makeTask({ title: 'Testlauf: Quelle' }).id;
        made.push(source);
        const events = [
          { id: 'tm-page-over', title: 'Vorbei', date: '2020-01-01', startTime: '08:00', endTime: '09:00' },
          { id: 'tm-page-daily', title: 'Täglich', date: '2020-01-01', startTime: '00:00', endTime: '23:59', rrule: 'FREQ=DAILY' },
        ] as unknown as CalendarEvent[];
        const choices = taskWaitChoices(id, undefined, [ME], events);
        const task = choices.find((r) => r.kind === 'task' && r.sourceTaskId === source);
        const event = choices.find((r) => r.kind === 'event' && r.sourceEventId === 'tm-page-daily');
        if (task?.kind !== 'task' || task.title !== 'Testlauf: Quelle' || task.mode !== 'COUNT' || task.threshold !== 1) throw new Error(`the task is offered as ${JSON.stringify(task)}`);
        if (event?.kind !== 'event' || !event.sourceEventDate || event.sourceEventDate !== event.date) throw new Error(`the series is offered as ${JSON.stringify(event)}`);
        if (choices.some((r) => r.kind === 'event' && r.sourceEventId === 'tm-page-over')) throw new Error('an appointment that is over can be waited for');
        changeTask(id, { dependsOn: taskWaitDeps([{ ...task, mode: 'TIME', intervalDays: 3 }, event]) }, ME, [ME]);
        const rows = taskWaitRows(stored(id), undefined, events);
        const again = rows[0];
        if (rows.length !== 2 || again.kind !== 'task' || again.mode !== 'TIME' || again.intervalDays !== 3 || again.title !== 'Testlauf: Quelle') throw new Error(`opened again as ${JSON.stringify(rows)}`);
        if (rows[1].kind !== 'event' || rows[1].sourceEventDate !== event.sourceEventDate) throw new Error('the series lost its day');
        if (taskWaitRows(stored(id), undefined, []).find((r) => r.kind === 'event')?.title !== undefined) throw new Error('an appointment that is gone still has a name');
      });
      await ctx.step('circle', async () => {
        const [source] = made.slice(-1);
        const third = makeTask({ title: 'Testlauf: dritte', dependsOn: [{ sourceTaskId: id, threshold: 1 }] }).id;
        const below = addTask({ title: 'Testlauf: Unteraufgabe', parentTaskId: source }).id;
        made.push(third, below);
        // The source is waited for by the task and, over it, by the third.
        const offered = taskWaitChoices(source, undefined, [ME], []).flatMap((r) => (r.kind === 'task' ? [r.sourceTaskId] : []));
        const wrong = [source, id, third, below].filter((x) => offered.includes(x));
        if (wrong.length) throw new Error(`${wrong.length} tasks are offered that would wait in a circle`);
        const fresh = taskWaitChoices(undefined, undefined, [ME], []).flatMap((r) => (r.kind === 'task' ? [r.sourceTaskId] : []));
        if (![source, id, third, below].every((x) => fresh.includes(x))) throw new Error('a new task is not offered every own task');
        changeTask(id, { dependsOn: null }, ME, [ME]);
        if (taskWaitRows(stored(id), undefined, []).length) throw new Error('the task still waits after its switch went off');
      });
      // 5.49: what stands under „Sub-Aufgaben", and where there are none.
      await ctx.step('subs', async () => {
        const first = addTask({ title: 'Testlauf: erste', parentTaskId: id }).id;
        const second = addTask({ title: 'Testlauf: zweite', parentTaskId: id }).id;
        made.push(first, second);
        updateTask(first, { createdAt: '2026-11-01T08:00:00.000Z' } as Partial<Task>);
        const page = taskSubtasks(id, undefined, ME, [ME]);
        if (page?.map((t) => t.id).join() !== [first, second].join()) throw new Error(`the page shows ${JSON.stringify(page?.map((t) => t.title))}`);
        if (taskSubtasks(first, undefined, ME, [ME])) throw new Error('a sub-task can have sub-tasks');
        for (const x of made.splice(1)) removeTask(x);
      });
      // A house's tasks stand only with its page, never in the store: the page hands them in.
      await ctx.step('house', async () => {
        const room = (t: string, more: Partial<Task> = {}) =>
          ({ id: `tm-page-house-${t}`, title: `Testlauf: Haus ${t}`, status: 'open', createdAt: '2026-11-01T08:00:00.000Z', invitedBy: ME, ...more }) as Task;
        const parent = room('eins');
        const waiting = room('drei', { dependsOn: [{ sourceTaskId: parent.id, threshold: 1 }] });
        const all = [parent, room('zwei', { parentTaskId: parent.id }), waiting, room('vier'), ...loadTasks()];
        const subs = taskSubtasks(parent.id, all, ME, [ME]);
        if (subs?.map((t) => t.id).join() !== 'tm-page-house-zwei') throw new Error(`the house task shows ${JSON.stringify(subs?.map((t) => t.title))}`);
        const offered = taskWaitChoices(parent.id, all, [ME], []).flatMap((r) => (r.kind === 'task' ? [r.sourceTaskId] : []));
        if (!offered.includes('tm-page-house-vier') || !offered.includes(id)) throw new Error('another task of the house, or an own one, is not offered');
        if (offered.some((x) => [parent.id, 'tm-page-house-zwei', waiting.id].includes(x))) throw new Error('the house task could wait for itself, its sub-task or one waiting for it');
        const rows = taskWaitRows(waiting, all, []);
        if (rows.length !== 1 || rows[0].title !== parent.title) throw new Error(`it waits for ${JSON.stringify(rows)}`);
      });
      // 4477th: a list made in a group hands its group to a new entry, unless the entry names its own.
      await ctx.step('group', async () => {
        const list = addTaskList({ title: 'Testlauf: Gruppenliste' });
        try {
          updateTaskList(list.id, { groupId: 'tm-page-group' });
          const inList = makeTask({ title: 'Testlauf: Eintrag', listId: list.id }).id;
          const named = makeTask({ title: 'Testlauf: andere Gruppe', listId: list.id, groupId: 'tm-page-other-group' }).id;
          const alone = makeTask({ title: 'Testlauf: ohne Liste' }).id;
          made.push(inList, named, alone);
          if (stored(inList)?.groupId !== 'tm-page-group') throw new Error(`the entry has the group ${String(stored(inList)?.groupId)}`);
          if (stored(named)?.groupId !== 'tm-page-other-group') throw new Error("the list's group replaced the entry's own");
          if (stored(alone)?.groupId) throw new Error('a task in no list has a group');
        } finally {
          for (const id of made.splice(1)) removeTask(id);
          removeTaskList(list.id);
        }
      });
      // 4477sr: which stored pictures a task and its sub-tasks carry, and which no task carries any more.
      const PHOTO = (n: number) => ({ attachmentId: `att-${String(n).padStart(20, '0')}`, mime: 'image/jpeg' });
      const loose = (...n: number[]) =>
        askInTaskSession<string[]>('tasks', 'loosePhotos', { ids: n.map((x) => PHOTO(x).attachmentId) }).map((x) => Number(x.slice(4))).join();
      await ctx.step('photos', async () => {
        changeTask(id, { photos: [PHOTO(1), PHOTO(2)] }, ME, [ME]);
        const below = addTask({ title: 'Testlauf: mit Foto', parentTaskId: id }).id;
        made.push(below);
        updateTask(below, { photos: [PHOTO(3)] });
        if (loose(1, 2, 3, 4) !== '4') throw new Error(`of four pictures ${loose(1, 2, 3, 4)} would be deleted`);
        changeTask(id, { photos: [PHOTO(2)] }, ME, [ME]);
        if (loose(1, 2, 3) !== '1') throw new Error('the photo taken off is not the one deleted');
        changeTask(id, { title: 'Testlauf: Fotos' }, ME, [ME]);
        if (stored(id)?.photos?.[0]?.attachmentId !== PHOTO(2).attachmentId) throw new Error('a page that does not name the photos took them off');
        const all = askInTaskSession<string[]>('tasks', 'photosOf', { id: `${id}@2026-11-11` });
        if (all.join() !== [PHOTO(2), PHOTO(3)].map((p) => p.attachmentId).join()) throw new Error(`the task and its sub-task carry ${JSON.stringify(all)}`);
      });
      await ctx.step('copy', async () => {
        const copy = makeTask({ title: 'Testlauf: Fotos (Kopie)', photos: [PHOTO(5)] }).id;
        made.push(copy);
        removeTask(id);
        if (loose(2, 3, 5) !== '2,3') throw new Error('deleting the task touches the pictures of its copy, or leaves its own');
        changeTask(copy, { photos: undefined }, ME, [ME]);
        if (stored(copy)?.photos || loose(5) !== '5') throw new Error('the last photo did not leave the task');
      });
      await ctx.step('locked', async () => {
        const theirs = makeTask({ title: 'Testlauf: fremd', invitedBy: 'tm-page-other', invitedMembers: [{ deviceId: ME, name: 'Ich', status: 'open', updatedAt: '2026-11-01T08:00:00.000Z' }] as unknown as Task['invitedMembers'] }).id;
        made.push(theirs);
        if (changeTask(theirs, { title: 'Testlauf: umgeschrieben' }, ME, [ME]) || stored(theirs)?.title !== 'Testlauf: fremd') throw new Error("somebody else's task was rewritten");
        // Unshared before it goes, or its deletion would try to reach the made-up device.
        updateTask(theirs, { invitedBy: undefined, invitedMembers: undefined });
        if (changeTask('tm-nobody', { title: 'x' }, ME, [ME])) throw new Error('a task that is gone was written');
      });
    } finally {
      for (const id of made) removeTask(id);
    }
  },
});
