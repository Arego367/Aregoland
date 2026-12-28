import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadTasks, removeTask, removeTaskList, saveTask, saveTaskList, taskPhotoSenders, taskTurnsFor, taskVisibleStart, updateTask, updateTaskList } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 4477sw (card 5, 5.39, 5.41, 5.66): what the task page writes at a task for
 * others — who is in it, what they answered, who gets it and who is out (core
 * `own_task.rs`). Its own test records only; nothing is sent.
 */
export default scenarioOf({
  id: 'calendar.task-share',
  texts: {
    title: 'Aufgabe für andere: was ihre Seite speichert',
    steps: {
      make: 'Eine neue Aufgabe geht an die Gewählten, nicht an meine Geräte',
      people: 'Wer drin bleibt, behält seine Antwort, wer herausfällt, erfährt es',
      alone: 'Wer selbst nicht mitmacht, steht nicht in der Aufgabe',
      list: 'Eine Aufgabe in einer geteilten Liste geht auch an deren Mitglieder',
      viewers: 'Wer nur zusehen darf, bekommt die Aufgabe auch',
      turns: 'Abwechselnd geht es bei dem los, der anfangen soll, auch von meinem zweiten Gerät',
      visible: 'Ob alle in der Gruppe die Aufgabe sehen, steht richtig auf der Seite',
      photos: 'Bilder nimmt eine Aufgabe nur von denen an, die zu ihr gehören',
      refused: 'Eine fremde oder gelöschte Aufgabe wird nicht geschrieben',
      private: 'Ohne andere gehört die Aufgabe nur noch mir',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const [ME, MY2, P, Q, V] = ['me', 'me2', 'partner', 'second', 'viewer'].map((n) => `tm-for-${n}`);
    const me = { deviceId: ME, name: NO_NAME, own: [ME, MY2] };
    const as = (...ids: string[]) => ids.map((deviceId) => ({ deviceId, name: NO_NAME }));
    const stored = (id: string) => loadTasks().find((t) => t.id === id);
    const ids = (t?: Task) => (t?.invitedMembers ?? []).map((x) => x.deviceId).sort().join();
    const both = (...x: string[]) => [...x].sort().join();
    const made: string[] = [];
    const keep = (r: { task?: Task }) => { if (r.task) made.push(r.task.id); return r.task?.id ?? ''; };
    let id = '';
    let list = '';
    try {
      await ctx.step('make', async () => {
        const r = saveTask(null, { patch: { title: 'Testlauf: für andere', dueDate: '2026-11-10', requiresApproval: true }, members: as(P, MY2, P) }, me);
        id = keep(r);
        const t = stored(id);
        if (r.state !== 'saved' || r.to.join() !== P || r.removed?.length) throw new Error(`the new task goes to ${r.to.join()}`);
        if (ids(t) !== both(ME, P) || t?.invitedBy !== ME || !t.requiresApproval) throw new Error(`it is ${JSON.stringify(t)}`);
        const own = keep(saveTask(null, { patch: { title: 'Testlauf: nur ich', requiresApproval: true }, members: [] }, me));
        if (stored(own)?.invitedMembers || stored(own)?.invitedBy || stored(own)?.requiresApproval) throw new Error('a task for me alone is shared');
      });
      await ctx.step('people', async () => {
        updateTask(id, { invitedMembers: stored(id)?.invitedMembers?.map((m) => (m.deviceId === P ? { ...m, status: 'done' as const } : m)) });
        const more = saveTask(`${id}@2026-11-10`, { patch: { title: 'Testlauf: umbenannt' }, members: as(P, Q) }, me);
        if (more.to.join() !== [P, Q].join() || more.removed?.length || stored(id)?.title !== 'Testlauf: umbenannt') throw new Error(`the changed task goes to ${more.to.join()}`);
        const state = (who: string) => stored(id)?.invitedMembers?.find((m) => m.deviceId === who)?.status;
        if (state(P) !== 'done' || state(Q) !== 'open') throw new Error(`answers after the change: ${state(P)}, ${state(Q)}`);
        const less = saveTask(id, { patch: { title: 'Testlauf: umbenannt' }, members: as(Q) }, me);
        if (less.removed?.join() !== P || less.owner !== ME || less.to.join() !== Q || ids(stored(id)) !== both(ME, Q)) throw new Error(`taken out: ${less.removed?.join()} by ${less.owner}`);
        if (saveTask(id, { patch: { description: 'x' } }, me).to.join() !== Q) throw new Error('a page that says nothing of the people changed them');
      });
      await ctx.step('alone', async () => {
        saveTask(id, { patch: {}, members: as(Q), includeSelf: false }, me);
        if (ids(stored(id)) !== Q) throw new Error('I still do it');
        saveTask(id, { patch: {}, members: as(Q) }, me);
        if (ids(stored(id)) !== Q) throw new Error('a page that says nothing of me put me back');
        saveTask(id, { patch: {}, members: as(Q), includeSelf: true }, me);
        if (ids(stored(id)) !== both(ME, Q)) throw new Error('I am not back in it');
      });
      await ctx.step('list', async () => {
        list = saveTaskList(null, { title: 'Testlauf: Liste dazu', members: as(P), includeSelf: false, viewers: [V] }, me).list?.id ?? '';
        updateTaskList(list, { invitedBy: ME } as Parameters<typeof updateTaskList>[1]);
        const r = saveTask(null, { patch: { title: 'Testlauf: in der Liste', listId: list }, members: as(Q) }, me);
        const t = stored(keep(r));
        if (r.to.join() !== [Q, P, V].join() || ids(t) !== both(P, Q)) throw new Error(`the entry goes to ${r.to.join()} and holds ${ids(t)}`);
        updateTaskList(list, { revoked: { origin: 'deleted', at: '2026-11-10T08:00:00.000Z' } } as Parameters<typeof updateTaskList>[1]);
        const w = saveTask(null, { patch: { title: 'Testlauf: zurückgezogen', listId: list }, members: [] }, me);
        keep(w);
        updateTaskList(list, { revoked: undefined } as Parameters<typeof updateTaskList>[1]);
        if (w.to.length) throw new Error('a task in a withdrawn list went to its people');
      });
      await ctx.step('viewers', async () => {
        if (saveTask(id, { patch: {}, members: as(Q), viewers: [V, Q] }, me).to.join() !== [Q, V].join()) throw new Error('a viewer does not get it');
        if (saveTask(id, { patch: {}, members: as(Q) }, me).to.join() !== [Q, V].join()) throw new Error('a page that says nothing of the viewers dropped them');
        const r = saveTask(id, { patch: {}, members: as(Q), viewers: [] }, me);
        if (r.to.join() !== Q || r.removed?.join() !== V) throw new Error(`unticked viewer: ${r.removed?.join()}`);
      });
      await ctx.step('turns', async () => {
        const say = (x: { offered: boolean; order: string[] }) => `${x.offered} ${x.order.join()}`;
        if (say(taskTurnsFor(ME, true, [P, Q, P], Q)) !== `true ${[Q, ME, P].join()}`) throw new Error('the round does not start with the one chosen');
        if (say(taskTurnsFor(ME, true, [P, Q], V)) !== `true ${[ME, P, Q].join()}`) throw new Error('somebody not in the task starts');
        if (taskTurnsFor(ME, false, [P], '').offered) throw new Error('one person alone takes turns');
        // Saved on my second device: my turn stands under my row's id.
        saveTask(id, { patch: { recurrence: 'FREQ=WEEKLY;BYDAY=TU', turns: { order: [Q, MY2] } } }, { ...me, deviceId: MY2 });
        if (stored(id)?.turns?.order.join() !== [Q, ME].join() || ids(stored(id)) !== both(ME, Q)) throw new Error(`the round is ${stored(id)?.turns?.order.join()}`);
        saveTask(id, { patch: { recurrence: undefined } }, me);
        if (stored(id)?.turns) throw new Error('the turns stayed without a repetition');
      });
      await ctx.step('visible', async () => {
        const t = stored(id);
        if (!t || !taskVisibleStart(null, [V])) throw new Error('a new task is not for the whole group to see');
        if (taskVisibleStart({ ...t, viewers: undefined }, [V])) throw new Error('a task kept from somebody opens as seen by all');
        if (!taskVisibleStart({ ...t, viewers: [V] }, [V]) || !taskVisibleStart({ ...t, viewers: undefined }, [])) throw new Error('a task everybody sees opens as kept from somebody');
      });
      await ctx.step('photos', async () => {
        const from = (t: string) => taskPhotoSenders(t)?.slice().sort().join();
        // My row and my place as its creator are the same id here.
        if ([...new Set(taskPhotoSenders(id))].sort().join() !== both(ME, Q)) throw new Error(`its pictures may come from ${from(id)}`);
        const own = keep(saveTask(null, { patch: { title: 'Testlauf: Bilder nur von mir' }, members: [] }, me));
        if (from(own) !== '') throw new Error(`a picture for a task of mine alone may come from ${from(own)}`);
        if (taskPhotoSenders('tm-no-task') !== null) throw new Error('a task that is not here takes pictures');
      });
      await ctx.step('refused', async () => {
        const n = loadTasks().length;
        updateTask(id, { invitedBy: P });
        if (saveTask(id, { patch: { title: 'x' }, members: [] }, me).state !== 'locked' || stored(id)?.title !== 'Testlauf: umbenannt') throw new Error("somebody else's task was changed");
        updateTask(id, { invitedBy: ME });
        if (saveTask('tm-no-task', { patch: { title: 'x' } }, me).state !== 'gone' || loadTasks().length !== n) throw new Error('a task that is gone was written');
      });
      await ctx.step('private', async () => {
        const r = saveTask(id, { patch: {}, members: [] }, me);
        const t = stored(id);
        if (r.to.length || r.removed?.join() !== Q || t?.invitedMembers || t?.invitedBy) throw new Error(`it is still shared: ${JSON.stringify(t)}`);
      });
    } finally {
      for (const t of made) {
        // Unshared first, so no withdrawal leaves this device.
        if (stored(t)) updateTask(t, { invitedMembers: undefined, viewers: undefined, invitedBy: undefined });
        removeTask(t);
      }
      if (list) {
        saveTaskList(list, { title: 'Testlauf: Liste dazu', members: as(P), viewers: [] }, me);
        updateTaskList(list, { invitedBy: ME } as Parameters<typeof updateTaskList>[1]);
        removeTaskList(list);
      }
    }
  },
});
