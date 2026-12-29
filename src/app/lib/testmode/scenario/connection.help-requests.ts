import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { reportsLoaded, reportsReady } from '@/app/lib/reports-core';
import { checkSupportFiles } from '@/app/lib/support-message';
import { applySupportReply, loadSupportTickets, mergeAnswers, supportTicketStatus, supportWaitingSince, type SupportAnswer, type SupportTicket } from '@/app/lib/support-tickets';

/**
 * 3723e (card 2.3): Hilfe's requests on this device's engine — the support
 * rules moved into the core's cards module (0.134.4). The module loads; the
 * device's own list reads; an answer is sorted in (new and unread, both rows of
 * one ticket answered, one for a removed request dropped); a request's status
 * and waiting time follow 0.134.4 (no time without a `sentAt`); the server's
 * reply names who wrote an answer and ends a request finished without one
 * (7237); the attachment
 * check refuses an oversized file. All on made-up requests in memory: nothing
 * is stored, nothing is sent.
 */
export default scenarioOf({
  id: 'connection.help-requests',
  texts: {
    title: 'Anliegen in der Hilfe',
    steps: {
      core: 'Support-Teil des Kerns laden',
      list: 'Eigene Anliegen lesen',
      merge: 'Antworten einsortieren',
      status: 'Stand und Wartezeit',
      reply: 'Antwort eines Menschen, ohne Antwort erledigt',
      files: 'Anhänge prüfen',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('core', async () => {
      await Promise.race([reportsReady(), new Promise((r) => setTimeout(r, 30_000))]);
      if (!reportsLoaded()) throw new Error('the cards module with the support part did not load within 30 s');
    });
    await ctx.step('list', async () => {
      const own = loadSupportTickets();
      if (!Array.isArray(own)) throw new Error(`the own requests read as ${typeof own}`);
      if (own.some((t) => typeof t.ticket !== 'string' || t.hidden)) throw new Error('the list carries a removed or nameless request');
    });
    await ctx.step('merge', async () => {
      const answer = (ticket: string): { ticket: string } & SupportAnswer => ({ ticket, text: 'Testantwort', video: null, answeredAt: 2 });
      const list: SupportTicket[] = [
        { ticket: 'testlauf-a', text: 'a', sentAt: 1 },
        { ticket: 'testlauf-a', text: 'a', sentAt: 1 },
        { ticket: 'testlauf-b', text: null, sentAt: 1, hidden: true },
      ];
      const r = mergeAnswers(list, [answer('testlauf-a'), answer('testlauf-b')]);
      const rows = r.list.filter((t) => t.ticket === 'testlauf-a');
      if (rows.length !== 2 || rows.some((t) => t.answer?.text !== 'Testantwort' || t.unread !== true)) throw new Error('an answer did not reach both rows of its ticket, unread');
      if (r.list.find((t) => t.ticket === 'testlauf-b')?.answer) throw new Error('an answer to a removed request was taken in');
      if (r.neuTickets.join() !== 'testlauf-a') throw new Error(`new: ${r.neuTickets.join() || '(none)'}`);
      if (mergeAnswers(r.list, [answer('testlauf-a')]).neu !== 0) throw new Error('the same answer counted as new twice');
    });
    await ctx.step('status', async () => {
      const t: SupportTicket = { ticket: 'testlauf-c', text: 'c', sentAt: 5 };
      if (supportTicketStatus(t) !== 'waiting') throw new Error(`without an answer: ${supportTicketStatus(t)}`);
      if (supportWaitingSince(t) !== 5) throw new Error(`waits since ${supportWaitingSince(t)}, sent at 5`);
      const answered = { ...t, answer: { text: 'x', video: null, answeredAt: 6 } };
      if (supportTicketStatus(answered) !== 'answered') throw new Error(`with an answer: ${supportTicketStatus(answered)}`);
      if (supportTicketStatus({ ...answered, doneAt: 7 }) !== 'done') throw new Error('a closed request is not done');
      const broken = { ticket: 'testlauf-d', text: 'd' } as unknown as SupportTicket;
      if (supportWaitingSince(broken) !== null) throw new Error(`a request without sentAt waits since ${supportWaitingSince(broken)}`);
    });
    await ctx.step('reply', async () => {
      const id = (c: string) => c.repeat(32);
      const list: SupportTicket[] = [
        { ticket: id('a'), text: 'a', sentAt: 1 },
        { ticket: id('b'), text: 'b', sentAt: 1 },
        { ticket: id('c'), text: 'c', sentAt: 1 },
      ];
      const r = applySupportReply(list, JSON.stringify({
        answers: [
          { ticket: id('a'), text: 'Mensch', video: null, section: null, answered_at: 5, by: 'person' },
          { ticket: id('b'), text: 'KI', video: null, section: null, answered_at: 5, by: null },
        ],
        closed: [{ ticket: id('c'), closed_at: 6 }, { ticket: id('d'), closed_at: 6 }],
      }));
      const at = (c: string) => r.list.find((t) => t.ticket === id(c));
      if (at('a')?.answer?.by !== 'person') throw new Error('an answer by a person is not marked');
      if (!at('b')?.answer || at('b')?.answer?.by !== undefined) throw new Error('an answer of the support AI is missing or marked as a person');
      const done = at('c');
      if (!done || supportTicketStatus(done) !== 'done' || done.doneAt !== 6) throw new Error('a request finished without an answer is not done');
      if (at('d')) throw new Error('a request of another device came into the list');
      const askedOn: SupportTicket = { ticket: id('c'), text: 'c', sentAt: 1, followups: [{ text: 'c2', sentAt: 7, answer: { text: 'x', video: null, answeredAt: 8 } }] };
      if (supportTicketStatus(askedOn) !== 'answered') throw new Error('an answered follow-up of a request without a first answer still waits');
      if (r.held.join() !== id('c')) throw new Error(`confirmed: ${r.held.join() || '(none)'}`);
    });
    await ctx.step('files', async () => {
      if (checkSupportFiles([{ type: 'image/jpeg', size: 1000 }]) !== null) throw new Error('a small JPEG is refused');
      if (checkSupportFiles([{ type: 'image/jpeg', size: 11 * 1024 * 1024 }]) === null) throw new Error('an 11 MB file is let through');
    });
  },
});
