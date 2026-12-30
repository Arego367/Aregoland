import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { askInTaskSession } from '@/app/lib/tasks';
import type { Task } from '@/app/types';
import { deliveryAsk } from '@/app/lib/core/delivery-core';
import { actCard, CoreCard, whenCards } from '@/app/lib/core/app-core';
import { NO_NAME } from '@/app/lib/shareable-name';
import { newNonce } from '@/app/lib/testmode/peer';
import { readWithdrawalState } from '@/app/lib/sending-read';
import { loadWithdrawalEchoes, noteWithdrawalEcho, withdrawnFreeTaskStandsOn } from '@/app/lib/withdrawal-echo';

/**
 * 4477vi (card 0 0.1.68, card 5 5.41): what the creator of a shared task or
 * list sees of it on its way, asked as the web and the native app ask — whose
 * sendings are mine to follow, the X once the trying ended, whom „Erneut
 * senden" reaches, and the struck-through line until the withdrawal is over
 * there. Made-up ids; the one test snapshot is gone at the end, no task is
 * stored and nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.task-signs',
  texts: {
    title: 'Geteilte Aufgaben: was unterwegs ist',
    steps: {
      mine: 'Nur an der eigenen geteilten Aufgabe steht, wie weit sie ist',
      line: 'Ist die Zustellung zu Ende, steht dort „Nicht zugestellt“',
      again: '„Erneut senden“ erreicht nur, wer noch dabei ist',
      withdrawn: 'Eine gelöschte Aufgabe bleibt durchgestrichen, bis der Rückzug angekommen ist',
      place: 'Sie steht dort, wo die Aufgabe stand',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const [ME, MY2, P, Q] = ['me', 'me2', 'partner', 'second'].map((n) => `tm-sign-${n}-${nonce}`);
    const id = `tm-sign-task-${nonce}`;
    const now = Date.now();
    const people = (...x: string[]) => x.map((deviceId) => ({ deviceId, name: NO_NAME, status: 'open' as const, updatedAt: '2026-11-01T08:00:00.000Z' }));
    const task = (more: Partial<Task>): Task => ({ id, title: 'Testlauf: unterwegs', status: 'open', createdAt: '2026-11-01T08:00:00.000Z', invitedBy: ME, invitedMembers: people(ME, P), ...more } as Task);
    const devices = (list: string[], of = 'r') => Object.fromEntries(list.map((d) => [d, `${of}-${d}`]));
    const record = (name: string, parked: string[], reached: string[] = []) => JSON.stringify({ id: name, parked: devices(parked), reached: devices(reached), updatedAt: new Date(now).toISOString() });
    const order = (kind: string, target: string, triesUntil: number) => ({ target, receipt: `r-${target}`, triesUntil, kind, taskId: id });
    await ctx.step('mine', async () => {
      const of = (t: Task) => JSON.stringify(askInTaskSession('tasks', 'sends', { item: t, myDeviceId: MY2, own: [ME, MY2] }));
      if (of(task({})) !== JSON.stringify({ id, members: [ME, P] })) throw new Error(`my shared task reads ${of(task({}))}`);
      const others = [task({ invitedBy: P }), task({ invitedMembers: undefined }), task({ revoked: { origin: 'deleted', at: now } })];
      if (others.some((t) => of(t) !== 'null')) throw new Error(`not mine to follow: ${others.map(of).join(' ')}`);
      const series = task({ dueDate: '2026-11-03', recurrence: 'FREQ=DAILY' });
      const day = { ...series, id: `${id}@2026-11-10`, dueDate: '2026-11-10' };
      const facts = askInTaskSession<{ sends: { id: string } | null }>('tasks', 'cardFacts', { item: day, allTasks: [series], day: '2026-11-10', today: '2026-11-10', now: '2026-11-10T09:00', myDeviceId: ME, own: [ME, MY2] });
      if (facts.sends?.id !== id) throw new Error(`a day of a series names ${JSON.stringify(facts.sends)}`);
    });
    await ctx.step('line', async () => {
      const read = (reached: string[], orders: unknown[]) => deliveryAsk<{ state: string | null; hasEnded: boolean }>({
        q: 'srState', kind: 'task', object: 'task', id, members: [ME, P, Q], me: ME, task: orders,
        invite: record(`task-invite:task:${id}`, [P, Q], reached), first: null, status: [], prefix: '', removal: null, same: [], now,
      });
      const got = [
        read([P], [order('task_invite', Q, now + 60_000)]), read([P, Q], []), read([P], [order('task_invite', Q, now - 1)]),
      ].map((r) => `${r.state} ${r.hasEnded}`).join();
      if (got !== 'in-delivery false,delivered false,not-delivered true') throw new Error(`the line reads ${got}`);
    });
    await ctx.step('again', async () => {
      const orders = [order('task_invite', Q, 0), order('task_invite', `tm-sign-gone-${nonce}`, 0), order('task_invite_revoke', P, 0), { ...order('task_invite', Q, 0), taskId: 'tm-other' }]
        .map((o) => ({ target: o.target, kind: o.kind, taskId: o.taskId, listId: null }));
      const picked = deliveryAsk<number[]>({ q: 'sa', part: 'task', object: 'task', id, members: [ME, P, Q], same: [], orders });
      // Only the invitation of somebody still in it: not of who is out, no withdrawal of who is back, no other task.
      if (picked.join() !== '0') throw new Error(`sent again: ${picked.join()}`);
    });
    await ctx.step('withdrawn', async () => {
      const at = Date.now();
      const mine = () => loadWithdrawalEchoes().filter((e) => e.id === id);
      const shown = (state: string | null) => {
        // Every other snapshot keeps the state it has.
        const states = loadWithdrawalEchoes().map((e) => (e.id === id ? { state, endedTargets: state === 'not-delivered' ? [P] : [], nextChangeAt: null } : readWithdrawalState(e.object, e.id, at)));
        const r = actCard<{ shown: string }>(CoreCard.App, { echo: { op: 'shown', states: JSON.stringify(states), now: at } });
        return (JSON.parse(r.shown) as { echoes: Array<{ id: string; state: string; endedTargets: string[] }> }).echoes.find((e) => e.id === id);
      };
      const note = (deleted: number) => noteWithdrawalEcho({
        object: 'task', id, title: 'Testlauf: zurückgezogen', at: deleted, dueDate: '2026-11-10', recurring: false,
        msg: { _t: 'task_invite_revoke', taskId: id, senderDeviceId: ME, origin: 'deleted', deletedAt: new Date(deleted).toISOString() },
      });
      try {
        note(at);
        if (shown(null) || mine().length !== 1) throw new Error('a snapshot whose withdrawal is not parked yet shows a sign or went');
        if (shown('in-delivery')?.state !== 'in-delivery') throw new Error('a withdrawal on its way has no line');
        if (shown('not-delivered')?.endedTargets.join() !== P) throw new Error('a withdrawal that ended reaches nobody again');
        if (shown('delivered') || mine().length !== 0) throw new Error('the line stays although the withdrawal is over there');
        // 6929: one that never arrives goes 30 days after the deletion, not before.
        const month = 30 * 24 * 60 * 60 * 1000;
        note(at - month + 60_000);
        if (shown('not-delivered')?.state !== 'not-delivered') throw new Error('a withdrawal that never arrived went before its 30 days');
        note(at - month);
        if (shown('not-delivered') || mine().length !== 0) throw new Error('a withdrawal that never arrived still stands after 30 days');
      } finally {
        if (mine().length) shown('delivered');
      }
    });
    await ctx.step('place', async () => {
      const on = (e: { listId?: string; dueDate?: string; recurring: boolean }, day: string) => withdrawnFreeTaskStandsOn(e, day, '2026-11-10', new Set(['tm-list']));
      const free = { dueDate: '2026-11-12', recurring: false };
      const got = [on(free, '2026-11-12'), on(free, '2026-11-10'), on({ recurring: false }, '2026-11-10'), on({ ...free, listId: 'tm-list' }, '2026-11-12'), on({ ...free, listId: 'tm-list-gone' }, '2026-11-12')];
      if (got.join() !== 'true,false,true,false,true') throw new Error(`it stands ${got.join()}`);
    });
  },
});
