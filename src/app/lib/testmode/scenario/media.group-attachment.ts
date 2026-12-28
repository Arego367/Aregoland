import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { addAttachmentPending, isAttachmentSenderAdmitted, listAttachmentPendingRooms, loadAttachmentPending, removeAttachmentPending, withdrawTaskAttachments } from '@/app/lib/group-attachments';
import { parseAttachmentStart } from '@/app/lib/day-wire-guard';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 4006 (card 11 11.20): the group attachments' record half runs in the core —
 * the head of an attachment on the line is read in its form only (a head of
 * four billion pieces or a foreign id lays no buffer), the sender is bound to
 * the line's peer and to the group's members, and a line's queue takes an
 * attachment once and lets it go again. Test ids only: the queue entry goes
 * on a line of its own and leaves with the step, the orphan record is not
 * touched, nothing leaves the device.
 */
export default scenarioOf({
  id: 'media.group-attachment',
  texts: {
    title: 'Anhänge in Gruppen',
    steps: {
      head: 'Ein Anhang-Kopf wird nur in seiner Form gelesen',
      binding: 'Nur ein Mitglied über seine eigene Leitung darf Anhänge schicken',
      queue: 'Die Warteschlange einer Leitung nimmt einen Anhang einmal und gibt ihn wieder frei',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const id = 'att-0000000000000000000a';
    const head = { _t: 'attachment_start', senderDeviceId: 'testlauf-a', attachmentId: id, mime: 'image/jpeg', groupId: 'testlauf-gruppe', totalChunks: 3 };
    await ctx.step('head', async () => {
      const read = parseAttachmentStart(head);
      if (read?.attachmentId !== id || read.totalChunks !== 3) throw new Error(`the head reads as ${JSON.stringify(read)}`);
      if (parseAttachmentStart({ ...head, totalChunks: 4e9 }) !== null) throw new Error('a head of four billion pieces was taken');
      if (parseAttachmentStart({ ...head, attachmentId: '../x' }) !== null) throw new Error('a head with a foreign id was taken');
    });
    await ctx.step('binding', async () => {
      if (isAttachmentSenderAdmitted(head, null)) throw new Error('a sender without a line was admitted');
      if (isAttachmentSenderAdmitted(head, 'testlauf-b')) throw new Error('a sender who is not the line\'s peer was admitted');
      if (isAttachmentSenderAdmitted(head, 'testlauf-a')) throw new Error('a sender of a group that is not here was admitted');
    });
    await ctx.step('queue', async () => {
      const room = 'testlauf-a:testlauf-b';
      try {
        if (!addAttachmentPending(room, { attachmentId: id, groupId: 'testlauf-gruppe' })) throw storeNotSaved('der Anhang in der Warteschlange', `aregoland_attachment_pending_${room}`);
        addAttachmentPending(room, { attachmentId: id, groupId: 'testlauf-gruppe' });
        const held = loadAttachmentPending(room).filter((x) => x.attachmentId === id).length;
        if (held !== 1) throw new Error(`the queue holds the attachment ${held} times`);
      } finally {
        removeAttachmentPending(room, id);
      }
      if (listAttachmentPendingRooms().includes(room)) throw new Error('the emptied line still has a queue');
    });
    // 6929: a photo waiting for a member goes when its task is withdrawn from them — only that task's, only there.
    await ctx.step('withdrawn', async () => {
      const [room, other] = ['testlauf-a:testlauf-b', 'testlauf-a:testlauf-c'];
      const [task, group] = [id, 'att-0000000000000000000b'];
      try {
        for (const r of [room, other]) {
          if (!addAttachmentPending(r, { attachmentId: task, groupId: 'testlauf-aufgabe', scope: 'task' })) throw storeNotSaved('das Foto in der Warteschlange', `aregoland_attachment_pending_${r}`);
        }
        addAttachmentPending(room, { attachmentId: group, groupId: 'testlauf-aufgabe' });
        withdrawTaskAttachments(room, 'testlauf-aufgabe');
        await new Promise((r) => setTimeout(r, 0));
        const left = loadAttachmentPending(room).map((x) => x.attachmentId).join();
        if (left !== group) throw new Error(`after the withdrawal the line holds ${left || 'nothing'}`);
        if (loadAttachmentPending(other).length !== 1) throw new Error('the withdrawal took the photo of another member');
      } finally {
        for (const r of [room, other]) for (const x of [task, group]) removeAttachmentPending(r, x);
      }
    });
  },
});
