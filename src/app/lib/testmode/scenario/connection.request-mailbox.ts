import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { requiresTouchToSign } from '@/app/auth/identity';
import { isAccountUnverified, isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6682bj (cards 4.132, 4.29; Aras, Q2046): a contact request out of a house
 * waits on the real relay while the person asked is away. The house is made up
 * on this device, the others are accounts made for the run
 * (request-mailbox-check.ts). `laid` — this device asks somebody offline, the
 * request lies sealed in their mailbox and opens there; `once` — asked again
 * it lies there still once; `refused` — whoever takes no requests gets none
 * laid; `shown` — a member's request that waited stands under the requests and
 * is off the relay; `outsider` — one from nobody of the house is not shown;
 * `answer` (6682bp, Q2095) — accepted while the asker is away, the answer lies
 * in their mailbox, once; `answered` — an answer that waited makes the person I
 * asked a contact; one nobody asked for, or to a contact removed since, does not.
 * Not here: two real devices, one closed before the other opens (P572).
 */
export default scenarioOf({
  id: 'connection.request-mailbox',
  texts: {
    title: 'Kontakt-Anfrage aus einem Haus und ihre Zusage warten, bis der andere seine App öffnet',
    steps: {
      laid: 'Ist der andere nicht da, liegt die Anfrage verschlüsselt auf dem Relais-Server',
      once: 'Noch einmal gefragt, liegt sie dort trotzdem nur einmal',
      refused: 'Wer keine Anfragen annimmt, für den wird nichts abgelegt',
      shown: 'Eine wartende Anfrage aus dem Haus erscheint beim Öffnen und ist danach vom Server weg',
      outsider: 'Eine Anfrage von jemandem, der nicht im Haus ist, erscheint nicht',
      answer: 'Ist der Fragende nicht da, liegt auch die Zusage verschlüsselt auf dem Relais-Server',
      answered: 'Eine wartende Zusage verbindet beim Öffnen, aber nur mit jemandem, den man gefragt hat',
    },
  },
  timeoutMs: 240_000,
  async run(ctx) {
    await whenCards();
    const all = ['laid', 'once', 'refused', 'shown', 'outsider', 'answer', 'answered'];
    const { identity } = getTestBridge();
    if (isAccountUnverified()) { for (const s of all) ctx.skip(s, 'level 0 without proof meets the wall'); return; }
    const { requestMailboxRun } = await import('@/app/lib/testmode/request-mailbox-check');
    const run = await requestMailboxRun(identity, VIRTUAL_SERVER, ctx.signal);
    try {
      if (requiresTouchToSign(identity)) for (const s of all.slice(0, 3)) ctx.skip(s, 'this device signs only with a touch, it lays nothing');
      else {
        await ctx.step('laid', () => run.laid());
        await ctx.step('once', () => run.once());
        await ctx.step('refused', () => run.refused());
      }
      if (isChildLocked()) for (const s of all.slice(3)) ctx.skip(s, 'below 12 no request comes out of a house, and the guardians decide an answer');
      else {
        await ctx.step('shown', () => run.shown());
        await ctx.step('outsider', () => run.outsider());
        if (requiresTouchToSign(identity)) ctx.skip('answer', 'this device signs only with a touch, it lays nothing');
        else await ctx.step('answer', () => run.answer());
        await ctx.step('answered', () => run.answered());
      }
    } finally {
      await run.end();
    }
  },
});
