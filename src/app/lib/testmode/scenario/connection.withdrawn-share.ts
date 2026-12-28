import { ANNOUNCE_AFTER_MS, DECLINED_SHARES_KEY, PENDING_SHARE_ADDED_EVENT, WITHDRAWN_SHARES_KEY, gateIncomingShare, removePendingShare, shareIdOf, type PendingShare } from '@/app/lib/share-consent';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { handleCalendarInviteCancel } from '@/app/lib/calendar-invitations';
import { isChildLocked } from '@/app/lib/child-lock';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { handleTaskInviteRevoke, handleTaskListInviteRevoke } from '@/app/lib/task-invitations';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477adi (card 4 4.81): made and deleted while the other device was away — the
 * withdrawal comes alone. `filed` — it is filed though nothing is here, for an
 * appointment, a task and a list; `late` — the invitation itself, should it
 * still come from that person, is dropped, the same one from somebody else
 * asks as always; `removed` — being taken out leaves no note, so inviting again
 * asks; `announced` — one taken back within the moment the notice waits is
 * never announced, one that stays is. Made-up people, nothing is sent, the
 * notes are gone at the end.
 */
export default scenarioOf({
  id: 'connection.withdrawn-share',
  texts: {
    title: 'Geteiltes gelöscht, bevor es ankam',
    steps: {
      filed: 'Die Absage ist erledigt, auch wenn hier nichts liegt',
      late: 'Kommt das Gelöschte doch noch, bleibt es weg',
      removed: 'Wer nur herausgenommen wurde, kann neu eingeladen werden',
      announced: 'Gemeldet wird nur, was nach einem Moment noch wartet',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const from = `tm-withdraw-${nonce}`;
    const other = `tm-withdraw-other-${nonce}`;
    const gone = `tm-withdraw-ev-${nonce}`;
    const left = `tm-withdraw-out-${nonce}`;
    const sharer = `tm-withdraw-brief-${nonce}`;
    const keeper = `tm-withdraw-stays-${nonce}`;
    const brief = `tm-withdraw-ev-brief-${nonce}`;
    const stays = `tm-withdraw-ev-stays-${nonce}`;
    const mine = (id: unknown): boolean => typeof id === 'string' && id.includes(nonce);
    const gate = (objectId: string, by: string) =>
      gateIncomingShare({ kind: 'calendar', objectId, fromDeviceId: by, peerId: by, title: 'Testlauf', payload: { invite: { eventId: objectId, title: 'Testlauf' } } });
    try {
      await ctx.step('filed', async () => {
        if (!handleCalendarInviteCancel({ eventId: gone, senderDeviceId: from, origin: 'deleted' }, from)) throw new Error('the cancelled appointment is not filed');
        const at = new Date().toISOString();
        if (!handleTaskInviteRevoke({ _t: 'task_invite_revoke', taskId: gone, senderDeviceId: from, origin: 'deleted', deletedAt: at }, from)) throw new Error('the withdrawn task is not filed');
        if (!handleTaskListInviteRevoke({ _t: 'task_list_invite_revoke', listId: gone, senderDeviceId: from, origin: 'deleted', deletedAt: at }, from)) throw new Error('the withdrawn list is not filed');
      });
      await ctx.step('late', async () => {
        if (isChildLocked()) return;
        const strange = gate(gone, other);
        if (strange !== 'held') throw new Error(`the same id from somebody else is „${strange}", not held`);
        removePendingShare(shareIdOf('calendar', gone));
        const late = gate(gone, from);
        if (late !== 'dropped') throw new Error(`the cancelled invitation is „${late}" when it comes late`);
      });
      await ctx.step('removed', async () => {
        if (!handleCalendarInviteCancel({ eventId: left, senderDeviceId: from, origin: 'removed' }, from)) throw new Error('being taken out is not filed');
        if (isChildLocked()) return;
        const again = gate(left, from);
        if (again !== 'held') throw new Error(`the new invitation after it is „${again}", not held`);
      });
      // 4477aeb: the withdrawal comes right behind it, so only what stays is announced.
      await ctx.step('announced', async () => {
        if (isChildLocked()) return;
        const said: string[] = [];
        const hear = (e: Event) => { said.push((e as CustomEvent<PendingShare>).detail.id); };
        window.addEventListener(PENDING_SHARE_ADDED_EVENT, hear);
        try {
          if (gate(brief, sharer) !== 'held') throw new Error('the invitation does not wait');
          if (gate(stays, keeper) !== 'held') throw new Error('the second invitation does not wait');
          if (!handleCalendarInviteCancel({ eventId: brief, senderDeviceId: sharer, origin: 'deleted' }, sharer)) throw new Error('the cancelled appointment is not filed');
          await new Promise((r) => setTimeout(r, ANNOUNCE_AFTER_MS + 500));
        } finally {
          window.removeEventListener(PENDING_SHARE_ADDED_EVENT, hear);
        }
        if (said.includes(shareIdOf('calendar', brief))) throw new Error('the cancelled invitation is announced');
        if (!said.includes(shareIdOf('calendar', stays))) throw new Error('the invitation that stays is not announced');
      });
    } finally {
      for (const id of [gone, left, brief, stays]) removePendingShare(shareIdOf('calendar', id));
      const tidy = (key: typeof DECLINED_SHARES_KEY, idOf: (n: unknown) => unknown) => {
        const notes = JSON.parse(readLocal(key) ?? '[]') as unknown[];
        const kept = notes.filter((n) => !mine(idOf(n)));
        if (kept.length === notes.length) return;
        if (kept.length === 0) dropLocal(key);
        else writeLocal(key, JSON.stringify(kept));
      };
      tidy(DECLINED_SHARES_KEY, (n) => n);
      tidy(WITHDRAWN_SHARES_KEY, (n) => (n as { id?: unknown } | null)?.id);
    }
  },
});
