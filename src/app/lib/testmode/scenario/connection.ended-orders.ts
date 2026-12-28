import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { endedOrderKeepMs } from '@/app/lib/ended-orders';
import { deliveryAsk } from '@/app/lib/core/delivery-core';

/**
 * 5743d (card 0.80): the ended-order sweep on this device's core — the keep
 * time (7 days, 24 h in the test world), the families it sweeps (since 5743
 * the file queue too, never the circle queues), which ended orders leave
 * (not a millisecond before end plus keep, an absence holds a message), and
 * „Erneut senden“ after a file's order left: parked anew only from my own
 * bytes still on this device, never theirs, never into a group I left. Made-up
 * orders asked of the core — nothing stored, nothing sent.
 */
export default scenarioOf({
  id: 'connection.ended-orders',
  texts: {
    title: 'Beendete Aufträge gehen nach der Haltezeit',
    steps: {
      keep: 'Die Haltezeit ist 7 Tage, in der Testwelt 24 Stunden',
      families: 'Aufgeräumt werden Text, Aufgaben, Termine, Chat, Haus und Dateien, die Kreise nicht',
      due: 'Ein beendeter Auftrag geht erst nach Ende plus Haltezeit, Text und Datei gleich; eine Abwesenheit hält die Nachricht',
      resend: '„Erneut senden“ legt eine gegangene Datei nur aus meinen Bytes hier neu an, nie eine fremde, nie in einen verlassenen Kreis',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const DAY = 86_400_000;
    await ctx.step('keep', async () => {
      const people = endedOrderKeepMs(false);
      const test = endedOrderKeepMs(true);
      if (people !== 7 * DAY || test !== DAY) throw new Error(`Haltezeit ${people} / ${test} ms statt 7 Tage / 24 h`);
    });
    await ctx.step('families', async () => {
      const fam = deliveryAsk<string[]>({ q: 'endedFamilies' });
      for (const f of ['text', 'task', 'calendar', 'chat', 'house', 'file']) {
        if (!fam.includes(f)) throw new Error(`die Warteschlange „${f}“ wird nicht aufgeräumt: ${JSON.stringify(fam)}`);
      }
      if (fam.includes('circle')) throw new Error('die Kreis-Warteschlangen werden aufgeräumt');
    });
    await ctx.step('due', async () => {
      const order = (kind: string, receipt: string, attempts = 0) => JSON.stringify({ kind, target: 'AL-P', receipt, triesUntil: 1_000, attemptsBy: { 'AL-ME': attempts } });
      const orders = [
        { order: order('message', 'text'), hold: null },
        { order: order('file', 'file'), hold: null },
        { order: order('group-file', 'group-file'), hold: null },
        { order: order('message', 'held'), hold: 1_000 + 10 * DAY },
      ];
      const leaving = (now: number) => deliveryAsk<Array<[string, string[]]>>({ q: 'endedDue', orders, now, keepMs: DAY }).flatMap(([, r]) => r).join(',');
      const early = leaving(1_000 + DAY - 1);
      if (early !== '') throw new Error(`vor Ablauf der Haltezeit gehen schon: ${early}`);
      const after = leaving(1_000 + DAY);
      if (after !== 'text,file,group-file') throw new Error(`nach der Haltezeit gehen „${after}“ statt Text und beide Dateien (eine Abwesenheit hält die Nachricht)`);
    });
    await ctx.step('resend', async () => {
      const record = JSON.stringify({ id: 'chat:m', parked: { b: 'm' }, reached: {}, ended: { b: 'm' } });
      const left = (found: object | null, ended: string[] = []) => deliveryAsk<string[]>({ q: 'sa', part: 'leftText', record, found, ended }).join(',');
      if (left({ mine: true, plainText: false, file: true, group: null }) !== 'b') throw new Error('meine Datei mit ihren Bytes hier wird nicht neu abgelegt');
      if (left({ mine: true, plainText: false, group: null }) !== '') throw new Error('eine Datei ohne ihre Bytes wird neu abgelegt');
      if (left({ mine: false, plainText: false, file: true, group: null }) !== '') throw new Error('eine fremde Datei wird als meine neu abgelegt');
      if (left({ mine: true, plainText: false, file: true, group: 'g' }, ['g']) !== '') throw new Error('eine Datei geht neu in einen Kreis, den ich verlassen habe');
      if (left({ mine: true, plainText: true, group: null }) !== 'b') throw new Error('mein Text wird nicht mehr neu abgelegt');
    });
  },
});
