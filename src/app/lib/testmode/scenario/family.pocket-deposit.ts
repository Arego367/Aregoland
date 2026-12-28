import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { askCircle } from '@/app/lib/core/pocket-money-core';
import { applyPocketMoneyEntryFromPeer, type PocketMoneyEntry } from '@/app/lib/pocket-money';
import { whenCards } from '@/app/lib/core/app-core';
import { heutigerTag } from '@/app/lib/group-timetable';

/**
 * 5489 (card 11 11.14): the guardian's „Einzahlung" — a deposit raises the
 * balance (credits + deposits − expenses − confirmed payouts), a deposit that
 * comes from the CHILD over the line is refused (a child would write itself
 * money), and a deposit is corrected like every booking. A test child only
 * (`testlauf-taschengeld-kind`): booked through the core directly — no mirror
 * to own devices, nothing leaves the device — and dropped at the end.
 */
export default scenarioOf({
  id: 'family.pocket-deposit',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const child = 'testlauf-taschengeld-kind';
    const by = 'testlauf-verwalter';
    const today = heutigerTag();
    const book = (op: 'expense' | 'deposit', amountCents: number, note: string): PocketMoneyEntry | null => {
      const text = askCircle<{ entry: string | null }>('pocketMoney', true, {
        op, args: JSON.stringify({ childId: child, amountCents, note, createdBy: by }), today, at: new Date().toISOString(),
      }).entry;
      return text === null ? null : (JSON.parse(text) as PocketMoneyEntry);
    };
    const balance = () => askCircle<number>('pocketMoney', false, { q: 'balance', child, aliases: [child], today });
    let deposit: PocketMoneyEntry | null = null;
    try {
      await ctx.step('deposit', async () => {
        if (!book('expense', 300, 'Testlauf Ausgabe')) throw new Error('die Ausgabe wurde nicht abgelegt');
        deposit = book('deposit', 1000, 'Testlauf Einzahlung');
        if (!deposit) throw new Error('die Einzahlung wurde nicht abgelegt');
        if (deposit.kind !== 'deposit') throw new Error(`die Einzahlung ist als ${deposit.kind} gebucht`);
        if (balance() !== 700) throw new Error(`Stand ${balance()} statt 700 Cent (10,00 € Einzahlung − 3,00 € Ausgabe)`);
      });
      await ctx.step('child', async () => {
        const fromChild = { id: 'pmd-testlauf-vom-kind', childId: child, kind: 'deposit', amountCents: 5000, date: today, createdBy: child, createdAt: new Date().toISOString() };
        if (applyPocketMoneyEntryFromPeer(fromChild, true)) throw new Error('eine Einzahlung vom Kind über die Leitung wurde angenommen');
        if (balance() !== 700) throw new Error(`das Kind hat sich Geld eingeschrieben: Stand ${balance()}`);
      });
      await ctx.step('correct', async () => {
        const d = deposit as PocketMoneyEntry | null;
        if (!d) throw new Error('keine Einzahlung');
        const corr = askCircle<{ entry: string | null }>('pocketMoney', true, {
          op: 'correction', args: JSON.stringify({ childId: child, refId: d.id, amountCents: 0, createdBy: by }), aliases: [child], today, at: new Date().toISOString(),
        }).entry;
        if (!corr) throw new Error('die Einzahlung ließ sich nicht richtigstellen');
        if (balance() !== -300) throw new Error(`Stand ${balance()} statt −300 Cent nach gestrichener Einzahlung`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.pocketDeposit', 'kreis.pocketAction_deposit', 'kreis.pocketActionSave_deposit', 'kreis.pocketDepositPlaceholder', 'kreis.pocketDepositRow']) {
          const text = i18n.t(key, { name: 'Testlauf' });
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      askCircle<{ dropped: number }>('pocketMoney', true, { op: 'dropTest', child });
    }
    await ctx.step('gone', async () => {
      const left = JSON.parse(askCircle<string>('pocketMoney', false, { q: 'ledger', child, aliases: [child], today })) as unknown[];
      if (left.length !== 0) throw new Error(`${left.length} Test-Buchungen liegen noch da`);
    });
  },
});
