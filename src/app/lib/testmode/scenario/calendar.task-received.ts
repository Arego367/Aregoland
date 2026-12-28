import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { askInTaskSession, deleteRevokedList, deleteRevokedTask, keepRevokedList, loadTaskLists, loadTasks, makeTask, removeTask, removeTaskList, updateTask } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';
import { handleTaskInvite, handleTaskInviteDecline, handleTaskInviteRevoke, handleTaskListInvite, handleTaskListInviteRevoke, handleTaskListItemStatus, handleTaskStatusUpdate } from '@/app/lib/task-invitations';
import { NO_NAME } from '@/app/lib/shareable-name';

/**
 * 4477up (card 5 5.41): what other people's packets do to the stored tasks and
 * lists, on the web and in the native app the same writes of the core. A made-up
 * partner shares, reports, withdraws and leaves; a made-up stranger is refused.
 * Its own test records only: nothing is sent, and at the end nothing is left.
 */
export default scenarioOf({
  id: 'calendar.task-received',
  texts: {
    title: 'Geteilte Aufgaben und Listen: empfangen',
    steps: {
      invite: 'Eine geteilte Aufgabe kommt an, eine in fremdem Namen nicht',
      list: 'Eine geteilte Liste kommt mit ihren Einträgen an',
      status: 'Das „Erledigt“ des Partners steht bei ihm, mein Teil bleibt offen',
      look: 'Eine fremde Aufgabe ist nur zum Ansehen, Löschen meldet mich beim Ersteller ab',
      withdraw: 'Zurückgezogenes ist markiert, ein Fremder kann nichts zurückziehen',
      keep: 'Eine behaltene Liste gehört mit ihren Einträgen nur noch mir',
      late: 'Eine verspätete Einladung holt eine gelöschte Aufgabe nicht zurück',
      leave: 'Wer meine Aufgabe verlässt, steht nicht mehr darin',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const ME = 'tm-shared-me';
    const P = 'tm-shared-partner';
    const Q = 'tm-shared-stranger';
    const nonce = crypto.randomUUID().slice(0, 8);
    const [one, listId, entry] = ['one', 'list', 'entry'].map((n) => `tm-shared-${n}-${nonce}`);
    const T0 = '2026-11-10T08:00:00.000Z';
    const later = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    const stored = (id: string) => loadTasks().find((x) => x.id === id);
    const list = () => loadTaskLists().find((l) => l.id === listId);
    const member = (id: string, dev: string) => stored(id)?.invitedMembers?.find((m) => m.deviceId === dev);
    const both = [P, ME].map((deviceId) => ({ deviceId, name: '', status: 'open', updatedAt: T0 }));
    const task = (id: string, title: string, more = {}) => ({ id, title: `Testlauf: ${title}`, status: 'open', createdAt: T0, updatedAt: T0, invitedBy: P, invitedMembers: both, ...more });
    const invite = (id: string, title: string) => ({ _t: 'task_invite', taskId: id, senderDeviceId: P, senderName: '', members: both, task: task(id, title) }) as unknown as Parameters<typeof handleTaskInvite>[0];
    const own: string[] = [];
    try {
      await ctx.step('invite', async () => {
        if (handleTaskInvite(invite(one, 'geteilt'), ME, NO_NAME, Q) || stored(one)) throw new Error('an invitation in another name was taken');
        if (!handleTaskInvite(invite(one, 'geteilt'), ME, NO_NAME, P)) throw new Error('the invitation was refused');
        if (stored(one)?.invitedBy !== P || member(one, ME)?.status !== 'open') throw new Error(`stored as ${JSON.stringify(stored(one))}`);
      });
      await ctx.step('list', async () => {
        const msg = { _t: 'task_list_invite', listId, senderDeviceId: P, senderName: '', members: both, list: { id: listId, title: 'Testlauf: geteilte Liste', createdAt: T0, updatedAt: T0, invitedMembers: both, items: [task(entry, 'Eintrag', { listId })] } };
        if (!handleTaskListInvite(msg as unknown as Parameters<typeof handleTaskListInvite>[0], ME, NO_NAME, P)) throw new Error('the list was refused');
        if (list()?.invitedBy !== P || list()?.items.map((t) => t.id).join() !== entry) throw new Error(`the list is ${JSON.stringify(list())}`);
      });
      await ctx.step('status', async () => {
        const done = { deviceId: P, name: '', status: 'done', updatedAt: later(0) };
        const on = { _t: 'task_status_update', taskId: one, ...done } as unknown as Parameters<typeof handleTaskStatusUpdate>[0];
        if (handleTaskStatusUpdate(on, Q) || member(one, P)?.status !== 'open') throw new Error('a stranger set the partner\'s state');
        if (!handleTaskStatusUpdate(on, P) || member(one, P)?.status !== 'done') throw new Error('the partner\'s „done" is not stored');
        if (member(one, ME)?.status !== 'open' || stored(one)?.status !== 'open') throw new Error('the partner\'s „done" finished my part too');
        const item = { _t: 'task_list_item_status', listId, taskId: entry, ...done } as unknown as Parameters<typeof handleTaskListItemStatus>[0];
        if (!handleTaskListItemStatus(item, P) || member(entry, P)?.status !== 'done') throw new Error('the partner\'s tick on the entry is not stored');
      });
      // 4477vw: somebody else's task opens to look at; deleting it leaves it, one only looked at goes quietly.
      await ctx.step('look', async () => {
        const me = { myDeviceId: ME, own: [ME] };
        const page = askInTaskSession<{ locked: boolean; task: Task }>('tasks', 'editing', { id: `${one}@2026-11-10`, ...me });
        if (!page.locked || page.task.id !== one) throw new Error(`its page is ${JSON.stringify({ locked: page.locked, id: page.task.id })}`);
        const gone = (more: object, who = ME) => askDay<{ way: string; deviceId?: string; recipients?: string[] }>('taskinvites', 'removal', { task: { ...stored(one), ...more }, me: who, own: [who] });
        const left = gone({});
        if (left.way !== 'decline' || left.deviceId !== ME || left.recipients?.join() !== P) throw new Error(`deleting it says ${JSON.stringify(left)}`);
        if (gone({ viewer: true }).way !== 'none') throw new Error('a task only looked at is left with a message');
        if (gone({}, P).way !== 'revoke') throw new Error('its creator does not withdraw it');
      });
      await ctx.step('withdraw', async () => {
        const at = later(0);
        const gone = { _t: 'task_invite_revoke', taskId: one, senderDeviceId: P, origin: 'deleted', deletedAt: at } as unknown as Parameters<typeof handleTaskInviteRevoke>[0];
        if (handleTaskInviteRevoke({ ...gone, senderDeviceId: Q }, Q) || stored(one)?.revoked) throw new Error('a stranger withdrew the task');
        if (!handleTaskInviteRevoke(gone, P) || stored(one)?.revoked?.origin !== 'deleted') throw new Error('the withdrawn task is not marked');
        const off = { _t: 'task_list_invite_revoke', listId, senderDeviceId: P, origin: 'removed', deletedAt: at } as unknown as Parameters<typeof handleTaskListInviteRevoke>[0];
        if (!handleTaskListInviteRevoke(off, P) || list()?.revoked?.origin !== 'removed') throw new Error('the withdrawn list is not marked');
        // 4477ur: what the native card asks — the question names the stored task, the buttons are gone.
        const facts = askInTaskSession<{ acts: boolean; withdrawn: { id: string; origin: string } | null }>('tasks', 'cardFacts', { item: stored(one), allTasks: loadTasks(), day: '2026-11-10', today: '2026-11-10', localToday: '2026-11-10', now: '2026-11-10T09:00', events: [], myDeviceId: ME, own: [ME] });
        if (facts.withdrawn?.id !== one || facts.withdrawn.origin !== 'deleted' || facts.acts) throw new Error(`the withdrawn task's card reads ${JSON.stringify({ withdrawn: facts.withdrawn, acts: facts.acts })}`);
      });
      // 4477ur: „Behalten" makes the list and its entries my own.
      await ctx.step('keep', async () => {
        keepRevokedList(listId);
        const l = list();
        if (!l || l.revoked || l.invitedBy || l.invitedMembers?.length) throw new Error(`the kept list is ${JSON.stringify(l)}`);
        const e = stored(entry);
        if (e?.listId !== listId || e.invitedBy || e.invitedMembers?.length) throw new Error(`the kept entry is ${JSON.stringify(e)}`);
      });
      await ctx.step('late', async () => {
        deleteRevokedTask(one);
        handleTaskInvite(invite(one, 'geteilt'), ME, NO_NAME, P);
        if (stored(one)) throw new Error('a late invitation brought the deleted task back');
      });
      await ctx.step('leave', async () => {
        const mine = makeTask({ title: 'Testlauf: eigene', invitedMembers: [{ deviceId: P, name: NO_NAME, status: 'open', updatedAt: T0 }] }).id;
        own.push(mine);
        const msg = { _t: 'task_invite_decline', taskId: mine, deviceId: P, name: '', updatedAt: later(1) } as unknown as Parameters<typeof handleTaskInviteDecline>[0];
        const forged = handleTaskInviteDecline(msg, Q);
        if (forged !== 'unproven' || !member(mine, P)) throw new Error(`a stranger's leave in the partner's name is ${forged}`);
        const left = handleTaskInviteDecline(msg, P);
        if (left !== 'applied' || member(mine, P)) throw new Error(`the partner's leave is ${left}`);
      });
    } finally {
      // „Löschen" on something withdrawn tells nobody; what is not marked yet is marked first.
      const end = { senderDeviceId: P, origin: 'deleted', deletedAt: later(0) };
      if (stored(one)) { handleTaskInviteRevoke({ _t: 'task_invite_revoke', taskId: one, ...end } as unknown as Parameters<typeof handleTaskInviteRevoke>[0], P); deleteRevokedTask(one); }
      if (list() && !list()?.invitedBy) removeTaskList(listId);
      if (list()) { handleTaskListInviteRevoke({ _t: 'task_list_invite_revoke', listId, ...end } as unknown as Parameters<typeof handleTaskListInviteRevoke>[0], P); deleteRevokedList(listId); }
      if (stored(entry)) own.push(entry);
      for (const id of own) {
        if (member(id, P)) updateTask(id, { invitedMembers: undefined });
        removeTask(id);
      }
    }
  },
});
