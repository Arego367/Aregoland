import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6958 (cards 4.28, 4.9, 4.17): a request without a name is called by the
 * AL-ID it brought (nameless-request-check.ts). All on this device with
 * made-up senders; only `accept` posts (the pairing back to one of them).
 */
export default scenarioOf({
  id: 'connection.nameless-request',
  texts: {
    title: 'Kontaktanfrage ohne Namen',
    steps: {
      order: 'Ein Name geht vor, sonst gilt die mitgeschickte AL-ID',
      row: 'Zwei Anfragen ohne Namen lassen sich in der Liste unterscheiden',
      dialog: 'Fenster und Kontakt-Link nennen die AL-ID nur einmal und sagen, was nicht geprüft ist',
      notice: 'Die Meldung über den neuen Kontakt nennt die AL-ID',
      guardian: 'Auch der Verwalter eines Kindes liest die AL-ID und was nicht geprüft ist',
      nickname: 'Wer nur einen Spitznamen hat, schickt ihn mit',
      accept: 'Nach „Annehmen“ steht die AL-ID in der Liste',
    },
  },
  async run(ctx) {
    await whenCards();
    const { namelessRequestRun } = await import('@/app/lib/testmode/nameless-request-check');
    const run = await namelessRequestRun(ctx.signal);
    try {
      for (const step of ['order', 'row', 'dialog', 'notice', 'guardian', 'nickname'] as const) {
        const why = step === 'notice' ? run.noNotice() : null;
        if (why) ctx.skip(step, why); else await ctx.step(step, async () => run[step]());
      }
      if (isChildLocked()) ctx.skip('accept', 'the account is locked: its guardians answer');
      else await ctx.step('accept', () => run.accept());
    } finally {
      run.end();
    }
  },
});
