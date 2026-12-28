import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 6583 (card 2 2.4.10, card 4 4.68; diag #425/#427/#428): a wake-up's coarse
 * notice names its sender before the content is here — the person sees who
 * wrote although the content may wait on a sleeping sender's phone (4.132).
 * Read on a made-up contact through `wakeSenderNoticeFor`, the same decision
 * the woken page takes (`nameWakeNotice`); and the day notices' targets open
 * the item itself. Nothing is sent or stored; the closed-app half (a real
 * notice on a phone, its tap) is the checklist's P357.
 */
export default scenarioOf({
  id: 'connection.wake-names-sender',
  texts: {
    title: 'Die Weck-Meldung nennt, wer geschrieben hat',
    steps: {
      message: 'Nachricht und Datei nennen den Absender, eine Gruppe ihren Namen, der Tap führt in den Chat',
      day: 'Termin, Aufgabe und Liste nennen den Absender und die Art, ohne ein Ziel vor dem Inhalt',
      held: 'Vorschau aus, Schalter aus, weitere Identität, unbekannter Absender und stille Arten bleiben ohne Namen',
      item: 'Das Ziel einer Aufgabe und einer Einladung kommt unversehrt beim Tap an',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const { wakeSenderNoticeFor } = await import('@/app/lib/wake-sender-notice');
    const { decodeNotificationTarget, targetForChat } = await import('@/app/lib/notification-tap');
    const { encodeNotificationTarget } = await import('@/app/lib/notification-target');
    const peer = `testlauf-${newNonce()}`;
    const label = 'Testlauf Anna';
    type In = Parameters<typeof wakeSenderNoticeFor>[0];
    const chat = { id: `chat-${peer}`, name: peer, isGroup: false, roomId: `room-${peer}`, peerId: peer } as unknown as In['chat'];
    const group = { id: `group-${peer}`, name: 'Testlauf Familie', isGroup: true, roomId: `group-${peer}` } as unknown as In['chat'];
    const base: In = { kind: 'message', peerId: peer, chat, named: true, level: 'sender', show: true, labelOf: () => label };
    const notice = (over: Partial<In>) => wakeSenderNoticeFor({ ...base, ...over });
    await ctx.step('message', async () => {
      const m = notice({});
      if (typeof m === 'string') throw new Error(`a message wake-up from a contact is not named (${m})`);
      if (m.title !== label) throw new Error(`the message notice reads „${m.title}", not the sender`);
      if (m.body !== i18n.t('settings.notifContentGenericBody')) throw new Error('the message notice body is not the generic line');
      if (JSON.stringify(m.target) !== JSON.stringify(targetForChat(chat!.id))) throw new Error('the message notice does not lead into the chat');
      const f = notice({ kind: 'file', level: 'full' });
      if (typeof f === 'string' || f.title !== label || f.body !== i18n.t('settings.notifContentGenericFileBody')) throw new Error('a file wake-up is not named as a file from the sender');
      const g = notice({ chat: group });
      if (typeof g === 'string' || g.title !== 'Testlauf Familie') throw new Error('a group message is not named by its group');
    });
    await ctx.step('day', async () => {
      for (const kind of ['calendar', 'task', 'list'] as const) {
        const d = notice({ kind, chat: null });
        if (typeof d === 'string') throw new Error(`a ${kind} wake-up from a contact is not named (${d})`);
        if (d.title !== label || !d.body) throw new Error(`the ${kind} notice does not say who and what`);
        if (d.target) throw new Error(`the ${kind} notice claims a target before its item is here`);
      }
    });
    await ctx.step('held', async () => {
      const cases: Array<[Partial<In>, string]> = [
        [{ level: 'none' }, 'level'],
        [{ show: false }, 'switch'],
        [{ named: false }, 'identity'],
        [{ chat: null, labelOf: () => null }, 'unknown'],
        [{ kind: 'sync' }, 'kind'],
        [{ kind: 'deliver' }, 'kind'],
        [{ kind: 'revoke' }, 'kind'],
      ];
      for (const [over, want] of cases) {
        const got = notice(over);
        if (got !== want) throw new Error(`${JSON.stringify(over)} gave ${typeof got === 'string' ? got : 'a name'}, not ${want}`);
      }
    });
    await ctx.step('item', async () => {
      const task = decodeNotificationTarget(encodeNotificationTarget({ screen: 'calendar', taskId: `task-${peer}` }));
      if (!task || task.screen !== 'calendar' || task.taskId !== `task-${peer}`) throw new Error('a task notice target loses its task on the way');
      const ev = decodeNotificationTarget(encodeNotificationTarget({ screen: 'calendar', eventId: `invite-${peer}` }));
      if (!ev || ev.screen !== 'calendar' || ev.eventId !== `invite-${peer}`) throw new Error('an invitation notice target loses its invitation on the way');
    });
  },
});
