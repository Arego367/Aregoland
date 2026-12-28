import { DECLINED_SHARES_KEY } from '@/app/lib/share-consent';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { decideNotif } from '@/app/lib/notif-gate';
import { peopleAct } from '@/app/lib/core/people-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';
import { isChildAccount } from '@/app/lib/child-lock';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4477pi (card 4 4.140, 4.81): an appointment invitation at the native app.
 * As in `connection.native-people` the web test app asks the core exactly as
 * the Kotlin side does: a stranger's invitation is parked and announced once
 * (`ShareGate`), found again under the sharer (`ShareConsent.next`), a decline
 * leaves the note that keeps the same invitation from asking again, and the
 * notice shows exactly when the web's gate shows it (`NoticeGate`). The sharer
 * is made up and nothing is sent; the question and the note are gone at the
 * end. The answer over the line between two devices is `calendar.invite`.
 */
export default scenarioOf({
  id: 'connection.native-share-consent',
  texts: {
    title: 'Native: „Mit dir geteilt“ und sein Hinweis',
    steps: {
      held: 'Einladung wartet, einmal gemeldet',
      person: 'Unter der teilenden Person gefunden',
      declined: 'Abgelehnt fragt sie nicht noch einmal',
      notice: 'Hinweis wie im Web, stumm bleibt stumm',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const from = `tm-share-${nonce}`;
    const objectId = `tm-share-ev-${nonce}`;
    const id = `calendar:${objectId}`;
    const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.People, { consent: q });
    /** `ShareGate.gate` for a proven stranger on an adult's device. */
    const gate = (): { result: string; added: string | null } => {
      const input = JSON.stringify({ kind: 'calendar', objectId, fromDeviceId: from, peerId: from, title: 'Testlauf', payload: { invite: { eventId: objectId, title: 'Testlauf' } } });
      const known: Record<string, unknown> = { proven: true, known: false, own: false, guardian: false, locked: false, members: { gid: '', list: [] }, merge: null, name: '' };
      const answers: Record<string, unknown> = {};
      for (let round = 0; round < 10; round++) {
        const r = peopleAct<{ result?: string; added?: string | null; need?: string }>('consent', { op: 'gate', input, answers: JSON.stringify(answers), now: Date.now() });
        if (r.result) return { result: r.result, added: r.added ?? null };
        const need = r.need ?? '';
        if (!(need in known)) throw new Error(`the gate asks for „${need}", which the native side does not answer`);
        answers[need] = known[need];
      }
      throw new Error('the gate kept asking');
    };
    try {
      await ctx.step('held', async () => {
        const first = gate();
        if (first.result !== 'held') throw new Error(`a stranger's invitation is „${first.result}", not held`);
        if (!first.added) throw new Error('the first waiting share of a sender names no notice');
        const again = gate();
        if (again.result !== 'held' || again.added) throw new Error(`the re-sent invitation is „${again.result}"${again.added ? ' and announced twice' : ''}`);
      });
      await ctx.step('person', async () => {
        const all = JSON.parse(ask<string>({ q: 'list' })) as Array<{ fromDeviceId?: string }>;
        const mine = JSON.parse(ask<string>({ q: 'fromPerson', person: from, bound: all.map((s) => s.fromDeviceId === from) })) as Array<{ id: string; title?: string }>;
        if (mine.length !== 1 || mine[0].id !== id || mine[0].title !== 'Testlauf') throw new Error(`${mine.length} shares wait under the sharer`);
      });
      await ctx.step('declined', async () => {
        peopleAct('consent', { op: 'decline', id });
        if (ask<string>({ q: 'get', id }) !== 'null') throw new Error('the declined share still waits');
        const again = gate();
        if (again.result !== 'dropped') throw new Error(`the declined invitation asks again („${again.result}")`);
      });
      await ctx.step('notice', async () => {
        const now = new Date();
        const at = { day: now.getDay(), minute: now.getHours() * 60 + now.getMinutes() };
        const clock = { year: now.getFullYear(), month: now.getMonth(), date: now.getDate(), day: now.getDay(), hours: now.getHours(), minutes: now.getMinutes() };
        const child = isChildAccount();
        const quiet = queryCard<boolean>(CoreCard.App, { notif: { q: 'quietActive', at } });
        const shows = (muted: boolean): boolean => {
          const dnd = askDay<string | null>('blocks', 'effective', { muted, quiet, clock, deviceId: from });
          return queryCard<{ show: boolean }>(CoreCard.App, { notif: { q: 'gate', category: 'calendar', child, muted: false, dnd: dnd ?? null } }).show;
        };
        const web = decideNotif('calendar', { senderDeviceId: from }).show;
        if (shows(false) !== web) throw new Error(`the native notice ${web ? 'stays away' : 'shows'}, the web's does not`);
        if (shows(true)) throw new Error('a muted sender still shows a notice');
      });
    } finally {
      peopleAct('consent', { op: 'remove', id });
      const notes = JSON.parse(readLocal(DECLINED_SHARES_KEY) ?? '[]') as unknown[];
      const kept = notes.filter((n) => n !== id);
      if (kept.length === 0) dropLocal(DECLINED_SHARES_KEY);
      else if (kept.length !== notes.length) writeLocal(DECLINED_SHARES_KEY, JSON.stringify(kept));
    }
  },
});
