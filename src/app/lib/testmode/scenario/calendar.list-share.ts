import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { addListEntry, answerTask, loadTaskLists, loadTasks, removeTask, removeTaskList, saveTask, saveTaskList, taskVisibleStart, updateTask, updateTaskList } from '@/app/lib/tasks';
import { whenCards } from '@/app/lib/core/app-core';
import { handleTaskInvite, handleTaskListInvite, taskInviteFor } from '@/app/lib/task-invitations';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 4477vg (card 5 5.39, 5.41, 5.46, 5.66): a shared list as the list page and
 * „+ Eintrag" write it, on the web and in the native app one rule of the core.
 * Who gets the list and a new entry, who is taken out, whose list takes
 * nothing. Made-up people and test records only: the list names a made-up
 * creator, so nothing is sent, and at the end nothing is left.
 */
export default scenarioOf({
  id: 'calendar.list-share',
  texts: {
    title: 'Geteilte Liste: Seite und Einträge',
    steps: {
      share: 'Eine neue geteilte Liste geht an ihre Mitglieder, nicht an meine Geräte',
      entry: 'Ein neuer Eintrag geht an die Mitglieder seiner Liste',
      people: 'Wer hinzukommt oder herausfällt, steht auch in den Einträgen richtig',
      alone: 'Wer selbst nicht mitmacht, steht auch in neuen Einträgen nicht',
      viewers: 'Wer nur zusehen darf, bekommt Liste und Einträge auch',
      refused: 'Eine fremde, zurückgezogene oder nur angesehene Liste nimmt nichts an',
      private: 'Ohne Mitglieder gehört die Liste mit ihren Einträgen nur noch mir',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const [ME, MY2, P, Q, V] = ['me', 'me2', 'partner', 'second', 'viewer'].map((n) => `tm-share-${n}`);
    const me = { deviceId: ME, name: NO_NAME, own: [ME, MY2] };
    const as = (...ids: string[]) => ids.map((deviceId) => ({ deviceId, name: NO_NAME }));
    const list = (id: string) => loadTaskLists().find((l) => l.id === id);
    const stored = (id: string) => loadTasks().find((t) => t.id === id);
    const ids = (m?: { deviceId: string }[]) => (m ?? []).map((x) => x.deviceId).sort().join();
    const made: string[] = [];
    let id = '';
    let first = '';
    const lists: string[] = [];
    try {
      await ctx.step('share', async () => {
        const r = saveTaskList(null, { title: 'Testlauf: geteilt', members: as(P, MY2, P) }, me);
        id = r.list?.id ?? '';
        if (r.state !== 'saved' || r.to.join() !== P) throw new Error(`the new list goes to ${r.to.join()}`);
        if (ids(list(id)?.invitedMembers) !== [ME, P].sort().join()) throw new Error(`it holds ${ids(list(id)?.invitedMembers)}`);
        // From here on a made-up creator stands on it, so no withdrawal leaves this device.
        updateTaskList(id, { invitedBy: ME } as Parameters<typeof updateTaskList>[1]);
      });
      await ctx.step('entry', async () => {
        const r = addListEntry(id, 'Testlauf: Eintrag', me);
        first = r.task?.id ?? '';
        if (first) made.push(first);
        const t = stored(first);
        if (r.state !== 'saved' || r.to.join() !== P || t?.listId !== id || t.invitedBy !== ME) throw new Error(`the entry is ${JSON.stringify(t)} for ${r.to.join()}`);
        if (ids(t.invitedMembers) !== [ME, P].sort().join() || t.invitedMembers?.some((m) => m.status !== 'open')) throw new Error(`the entry holds ${JSON.stringify(t.invitedMembers)}`);
      });
      await ctx.step('people', async () => {
        const r = saveTaskList(id, { title: 'Testlauf: umbenannt', members: as(Q) }, me);
        if (r.to.join() !== Q || r.list?.title !== 'Testlauf: umbenannt') throw new Error(`the changed list goes to ${r.to.join()}`);
        if (ids(list(id)?.invitedMembers) !== [ME, Q].sort().join()) throw new Error(`it holds ${ids(list(id)?.invitedMembers)}`);
        if (ids(stored(first)?.invitedMembers) !== [ME, Q].sort().join()) throw new Error(`its entry holds ${ids(stored(first)?.invitedMembers)}`);
      });
      await ctx.step('alone', async () => {
        saveTaskList(id, { title: 'Testlauf: umbenannt', members: as(Q), includeSelf: false }, me);
        if (ids(list(id)?.invitedMembers) !== Q) throw new Error('I am still in the list');
        const r = addListEntry(id, 'Testlauf: ohne mich', me);
        if (r.task) made.push(r.task.id);
        if (ids(r.task?.invitedMembers) !== Q || r.to.join() !== Q) throw new Error(`the entry holds ${ids(r.task?.invitedMembers)}`);
      });
      await ctx.step('viewers', async () => {
        const shown = saveTaskList(id, { title: 'Testlauf: umbenannt', members: as(Q), viewers: [V, Q] }, me);
        if (shown.to.join() !== [Q, V].join()) throw new Error(`the list goes to ${shown.to.join()}`);
        if (saveTaskList(id, { title: 'Testlauf: umbenannt', members: as(Q) }, me).to.join() !== [Q, V].join()) throw new Error('a page that says nothing of the viewers dropped them');
        const r = addListEntry(id, 'Testlauf: mit Zuschauer', me);
        if (r.task) made.push(r.task.id);
        if (r.to.join() !== [Q, V].join()) throw new Error(`the entry goes to ${r.to.join()}`);
        if (saveTaskList(id, { title: 'Testlauf: umbenannt', members: as(Q), viewers: [] }, me).to.join() !== Q) throw new Error('an unticked viewer still gets the list');
      });
      await ctx.step('refused', async () => {
        const n = loadTasks().length;
        updateTaskList(id, { invitedBy: P } as Parameters<typeof updateTaskList>[1]);
        if (saveTaskList(id, { title: 'x', members: [] }, me).state !== 'locked' || list(id)?.title !== 'Testlauf: umbenannt') throw new Error("somebody else's list was changed");
        updateTaskList(id, { viewer: true } as Parameters<typeof updateTaskList>[1]);
        if (addListEntry(id, 'x', me).state !== 'viewer') throw new Error('a list only looked at took an entry');
        updateTaskList(id, { viewer: undefined, revoked: { origin: 'deleted', at: '2026-11-10T08:00:00.000Z' } } as Parameters<typeof updateTaskList>[1]);
        if (addListEntry(id, 'x', me).state !== 'withdrawn' || addListEntry('tm-no-list', 'x', me).state !== 'gone') throw new Error('a withdrawn or missing list took an entry');
        updateTaskList(id, { invitedBy: ME, revoked: undefined } as Parameters<typeof updateTaskList>[1]);
        if (loadTasks().length !== n) throw new Error('a refused entry was stored');
      });
      await ctx.step('private', async () => {
        const r = saveTaskList(id, { title: 'Testlauf: umbenannt', members: [] }, me);
        if (r.to.length || list(id)?.invitedMembers?.length) throw new Error('the list is still shared');
        if (made.some((t) => stored(t)?.invitedMembers?.length)) throw new Error('an entry of it is still shared');
      });
      // 6894: whoever made the list and takes no part gets its new entries to look at.
      const T0 = '2026-11-10T08:00:00.000Z';
      const rows = (...who: string[]) => who.map((deviceId) => ({ deviceId, name: '', status: 'open', updatedAt: T0 }));
      await ctx.step('maker-gets', async () => {
        const theirs = `tm-share-list-${crypto.randomUUID().slice(0, 8)}`;
        lists.push(theirs);
        const msg = { _t: 'task_list_invite', listId: theirs, senderDeviceId: P, senderName: '', members: rows(ME), list: { id: theirs, title: 'Testlauf: ohne Ersteller', createdAt: T0, updatedAt: T0, invitedMembers: rows(ME), items: [] } };
        if (!handleTaskListInvite(msg as unknown as Parameters<typeof handleTaskListInvite>[0], ME, NO_NAME, P)) throw new Error('the list was refused');
        const r = addListEntry(theirs, 'Testlauf: für den Ersteller', me);
        const id = r.task?.id ?? '';
        if (id) made.push(id);
        if (!r.task || r.to.join() !== P || ids(r.task.invitedMembers) !== ME) throw new Error(`the entry goes to ${r.to.join()} and holds ${ids(r.task?.invitedMembers)}`);
        const packet = taskInviteFor({ _t: 'task_invite', taskId: id, senderDeviceId: ME, senderName: NO_NAME, task: r.task, members: [] } as Parameters<typeof taskInviteFor>[0], P);
        if (packet.viewer !== true) throw new Error('the maker of the list gets the entry as theirs to do');
        const page = saveTask(id, { patch: { title: 'Testlauf: geändert' }, members: as(Q), viewers: [] }, me);
        if (page.to.join() !== [Q, P].join() || page.removed?.length) throw new Error(`the changed entry goes to ${page.to.join()}, taken out: ${page.removed?.join()}`);
        if (taskVisibleStart(stored(id), [V])) throw new Error('the maker of the list counts as the whole group');
      });
      await ctx.step('maker-looks', async () => {
        const mine = saveTaskList(null, { title: 'Testlauf: nicht für mich', members: as(Q), includeSelf: false }, me).list?.id ?? '';
        lists.push(mine);
        const entry = `tm-share-entry-${crypto.randomUUID().slice(0, 8)}`;
        made.push(entry);
        const arrive = (updatedAt: string) => handleTaskInvite({
          _t: 'task_invite', taskId: entry, senderDeviceId: Q, senderName: '', members: rows(Q), viewer: true,
          task: { id: entry, title: 'Testlauf: von einem Mitglied', status: 'open', createdAt: T0, updatedAt, listId: mine, invitedBy: Q, invitedMembers: rows(Q) },
        } as unknown as Parameters<typeof handleTaskInvite>[0], ME, NO_NAME, Q);
        if (!arrive(T0) || stored(entry)?.viewer !== true || ids(stored(entry)?.invitedMembers) !== Q) throw new Error(`it arrived as ${JSON.stringify(stored(entry))}`);
        if (answerTask('tick', entry, me).state !== 'viewer') throw new Error('it is mine to tick');
        saveTaskList(mine, { title: 'Testlauf: nicht für mich', members: as(Q), includeSelf: true }, me);
        const joined = () => !stored(entry)?.viewer && ids(stored(entry)?.invitedMembers) === [ME, Q].sort().join();
        if (!joined()) throw new Error(`I take part now, the entry is ${JSON.stringify(stored(entry))}`);
        // Its author does not know yet that I joined.
        arrive(new Date(Date.now() + 60_000).toISOString());
        if (!joined()) throw new Error(`the author's next state took me out: ${JSON.stringify(stored(entry))}`);
      });
    } finally {
      for (const t of made) {
        if (!stored(t)) continue;
        if (stored(t)?.invitedMembers?.length) updateTask(t, { invitedMembers: undefined });
        updateTask(t, { viewers: undefined, invitedBy: undefined });
        removeTask(t);
      }
      if (id && list(id)) {
        updateTaskList(id, { invitedBy: ME } as Parameters<typeof updateTaskList>[1]);
        removeTaskList(id);
      }
      for (const l of lists.filter((x) => list(x))) {
        // Unshared first, so no withdrawal leaves this device.
        updateTaskList(l, { invitedBy: undefined, invitedMembers: undefined } as unknown as Parameters<typeof updateTaskList>[1]);
        removeTaskList(l);
      }
    }
  },
});
