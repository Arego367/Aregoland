import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { claimedSettlements, claimSettlement, computeDebts, confirmSettlement, costCount, costStoredName, createExpense, splitByWeight, type Expense, type Settlement } from '@/app/lib/cost-split';
import { whenCards } from '@/app/lib/core/app-core';
import { circleAct } from '@/app/lib/core/circle-core';
import { wireName } from '@/app/lib/shareable-name';

/**
 * 2828f (card 11, 11.22): split costs — the cent split is the same on every
 * device (remainder to the largest fraction, ties by device id), an expense
 * becomes pair debts, a settlement counts only once the creditor confirmed it,
 * and a debtor who is no contact keeps the name the expense brought (2828a:
 * three „Unbekannt" rows). Test ids only: the items lie in a test group, are
 * dropped locally at the end, and nothing leaves the device (no fan-out, no
 * mirror to own devices).
 */
export default scenarioOf({
  id: 'family.cost-split',
  texts: {
    title: 'Kosten teilen: wer schuldet wem',
    steps: {
      split: 'Ein Betrag wird auf jedem Gerät gleich auf die Cent verteilt',
      debts: 'Aus einer Ausgabe wird, wer wem wie viel schuldet',
      settle: 'Ein Ausgleich zählt erst, wenn der Empfänger ihn bestätigt',
      names: 'Wer kein Kontakt ist, behält den Namen aus der Ausgabe',
      gone: 'Die Test-Ausgabe ist danach weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-kosten';
    const [A, B, C] = ['a', 'b', 'c'].map((x) => `testlauf-kosten-${x}`);
    const name = (n: string) => wireName(`Testlauf ${n}`);
    const made: { kind: 'expense' | 'settlement'; id: string }[] = [];
    try {
      await ctx.step('split', async () => {
        const w = (ids: string[], weight = 1) => ids.map((deviceId) => ({ deviceId, weight }));
        const eq = splitByWeight(100, w([A, B, C]));
        if (eq.get(A) !== 34 || eq.get(B) !== 33 || eq.get(C) !== 33) throw new Error(`100 Cent auf drei: ${JSON.stringify([...eq])} statt 34/33/33`);
        const sh = splitByWeight(100, [...w([A], 3), ...w([B])]);
        if (sh.get(A) !== 75 || sh.get(B) !== 25) throw new Error(`100 Cent nach Anteilen 3:1: ${JSON.stringify([...sh])} statt 75/25`);
      });
      await ctx.step('debts', async () => {
        const e: Expense | null = createExpense(groupId, {
          note: 'Testlauf', amountCents: 30, payerDeviceId: A, payerName: name('A'),
          participants: [A, B, C].map((d, i) => ({ deviceId: d, name: name('ABC'[i]) })), splitMode: 'equal',
        }, { deviceId: A });
        if (!e) throw new Error('die Ausgabe wurde nicht abgelegt');
        made.push({ kind: 'expense', id: e.id });
        const debts = computeDebts(groupId);
        const toA = debts.filter((d) => d.toDeviceId === A);
        if (debts.length !== 2 || toA.length !== 2 || !toA.every((d) => d.amountCents === 10)) throw new Error(`Schulden: ${JSON.stringify(debts)} statt B und C je 10 an A`);
      });
      await ctx.step('settle', async () => {
        const st: Settlement | null = claimSettlement(groupId, { deviceId: B, name: name('B') }, { deviceId: A, name: name('A') }, 10, { deviceId: B });
        if (!st) throw new Error('der Ausgleich wurde nicht abgelegt');
        made.push({ kind: 'settlement', id: st.id });
        if (claimedSettlements(groupId).length !== 1) throw new Error('der gemeldete Ausgleich wartet nicht auf die Bestätigung');
        if (!computeDebts(groupId).some((d) => d.fromDeviceId === B)) throw new Error('ein unbestätigter Ausgleich wurde schon verrechnet');
        if (!confirmSettlement(st.id)) throw new Error('der Ausgleich ließ sich nicht bestätigen');
        const left = computeDebts(groupId);
        if (left.some((d) => d.fromDeviceId === B)) throw new Error('ein bestätigter Ausgleich wurde nicht verrechnet');
        if (left.length !== 1 || left[0].fromDeviceId !== C || left[0].amountCents !== 10) throw new Error(`übrig: ${JSON.stringify(left)} statt C → A: 10`);
      });
      await ctx.step('names', async () => {
        if (costStoredName(groupId, C) !== name('C')) throw new Error(`der Schuldner C heißt ${JSON.stringify(costStoredName(groupId, C))} statt „Testlauf C“`);
        if (costStoredName(groupId, A) !== name('A')) throw new Error('der Zahler hat keinen mitgebrachten Namen');
        if (costStoredName(groupId, 'testlauf-kosten-x') !== null) throw new Error('ein Gerät ohne Posten bekommt einen Namen');
      });
    } finally {
      for (const m of made) circleAct('costSplit', { op: 'drop', kind: m.kind, id: JSON.stringify(m.id) });
    }
    await ctx.step('gone', async () => {
      if (costCount(groupId) !== 0 || computeDebts(groupId).length !== 0) throw new Error('die Test-Ausgabe liegt noch da');
    });
  },
});
