import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';
import { deliveryKindOfPendingTask, isTaskInviteConsistent, pendingItemKey, type PendingTaskItem } from '@/app/lib/task-invitations';

/**
 * 4099c (card 5 5.41, 5.82): what an invited task brings in runs in the core's
 * cards module (part `taskinvites`) — an invite from the line's own device is
 * taken with its sender as the owner, a sender the line does not prove and an
 * envelope that names another task are refused, a member's status comes in
 * only from its own line, and the send queue keys an approval by its day, rows
 * a status and lifts an old counter once and as a count. Example packets only:
 * the core is asked what it WOULD write — nothing is saved, nothing leaves the
 * device.
 */
export default scenarioOf({
  id: 'calendar.task-invites',
  texts: {
    title: 'Eingeladene Aufgaben: was hereinkommt',
    steps: {
      accept: 'Eine Einladung vom Gerät der Leitung kommt mit ihrem Urheber an',
      forged: 'Ein fremder Absender oder eine falsche Aufgaben-Kennung wird abgelehnt',
      status: 'Ein Mitglied meldet nur seinen eigenen Stand',
      queue: 'Die Warteschlange ordnet Meldungen nach Tag und zählt alte Versuche einmal',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const P = 'testlauf-partner';
    const Q = 'testlauf-fremd';
    type Handled = { ret?: boolean; held?: unknown; call?: { q: string; args: Record<string, unknown> }; need?: Array<{ k: string; t: string }> };
    /** The receivers' check as the adapter asks it, the line's proof given; the store's own questions answered. */
    const handle = (type: string, msg: unknown, provens: Record<string, boolean>): Handled => {
      const facts = { provens: { ...provens }, parses: {} as Record<string, number | null>, walls: {} as Record<string, number | null>, days: {} as Record<string, string | null> };
      for (let i = 0; i < 20; i++) {
        const a = askDay<Handled>('taskinvites', 'handle', { type, msg, line: P, me: 'testlauf-ich', facts });
        if (!a.need) return a;
        for (const n of a.need) {
          if (n.k === 'proven') facts.provens[n.t] = false;
          else if (n.k === 'day') { const d = new Date(n.t); facts.days[n.t] = Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); }
          else { const ms = Date.parse(n.t); (n.k === 'wall' ? facts.walls : facts.parses)[n.t] = Number.isNaN(ms) ? null : ms; }
        }
      }
      throw new Error('the core kept asking');
    };
    const invite = (sender: string, envelope = 'testlauf-aufgabe', task = 'testlauf-aufgabe') => ({
      _t: 'task_invite', taskId: envelope, senderDeviceId: sender, members: [],
      task: { id: task, title: 'Probe', status: 'open', invitedBy: sender, invitedMembers: [{ deviceId: sender, name: 'P', status: 'open' }] },
    });
    await ctx.step('accept', async () => {
      const a = handle('task_invite', invite(P), { [P]: true });
      if (a.call?.q !== 'receivedInvite' || a.call.args.senderIsOwner !== true) throw new Error(`an invite from the line's own device reads as ${JSON.stringify(a)}`);
    });
    await ctx.step('forged', async () => {
      const a = handle('task_invite', invite(Q), { [Q]: false });
      if (a.ret !== false || a.call) throw new Error(`a sender the line does not prove was taken: ${JSON.stringify(a)}`);
      const b = handle('task_invite', invite(P, 'testlauf-aufgabe', 'testlauf-andere'), { [P]: true });
      if (b.ret !== false || b.call) throw new Error(`an envelope naming another task was taken: ${JSON.stringify(b)}`);
      if (isTaskInviteConsistent(invite(P, 'testlauf-aufgabe', 'testlauf-andere'))) throw new Error('the consistency check let two ids through');
    });
    await ctx.step('status', async () => {
      const msg = { _t: 'task_status_update', taskId: 'testlauf-aufgabe', deviceId: P, name: 'P', status: 'done', updatedAt: '2026-11-10T08:00:00.000Z' };
      const a = handle('task_status_update', msg, { [P]: true });
      if (a.call?.q !== 'remoteStatus' || (a.call.args.member as { deviceId?: string } | undefined)?.deviceId !== P) throw new Error(`a member's own status reads as ${JSON.stringify(a)}`);
      const b = handle('task_status_update', { ...msg, deviceId: Q }, { [Q]: false });
      if (b.ret !== false || b.call) throw new Error(`a status for another member was taken: ${JSON.stringify(b)}`);
    });
    await ctx.step('queue', async () => {
      const report = { kind: 'task_approval_report', taskId: 'testlauf-aufgabe', msg: { date: '2026-11-10' } } as unknown as PendingTaskItem;
      if (pendingItemKey(report) !== 'testlauf-aufgabe@2026-11-10') throw new Error(`an approval's key is ${JSON.stringify(pendingItemKey(report))}`);
      if (deliveryKindOfPendingTask('task_status_update') !== 'task-status') throw new Error('a status has no row of its own');
      const lifted = askDay<Array<{ item: { attempts?: unknown } }>>('taskinvites', 'legacy', {
        text: JSON.stringify([{ kind: 'task_invite', taskId: 'a', attempts: 3 }, { kind: 'task_invite', taskId: 'b', attempts: '2' }, null]),
      });
      if (lifted.length !== 2 || lifted[0].item.attempts !== 3 || lifted[1].item.attempts !== undefined) throw new Error(`an old queue lifts as ${JSON.stringify(lifted)}`);
    });
  },
});
