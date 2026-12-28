import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { inRound, splitRoundRows } from '@/app/lib/kreis-round';

/**
 * 2837h (card 11, 11.2): the group window's round — a shared entry stands in a
 * group only when ALL its people other than me are in it (3382aq: a task for
 * A, B and C not in a group of A and B), my own devices count neither way,
 * and an entry of only mine is in no group; each area shows two rows and
 * „+N weitere", but an appointment set only for the others (5.66) keeps its
 * own row and is not counted. Pure: made-up ids, nothing read or written.
 */
export default scenarioOf({
  id: 'family.group-round',
  texts: {
    title: 'Gruppen-Fenster: was dort steht',
    steps: {
      people: 'Ein Eintrag steht nur in der Gruppe, in der alle seine Menschen sind',
      mine: 'Meine eigenen Geräte zählen nicht mit',
      rows: 'Zwei Zeilen und „weitere“, ein nur für andere gestellter Termin bleibt sichtbar',
    },
  },
  timeoutMs: 5_000,
  async run(ctx) {
    const [A, B, C, ME, ME2] = ['a', 'b', 'c', 'ich', 'ich-2'].map((x) => `tm-round-${x}`);
    const mine = new Set([ME, ME2]);
    await ctx.step('people', async () => {
      const ab = new Set([A, B]);
      if (inRound([A, B, C], ab, mine)) throw new Error('ein Eintrag für A, B und C steht in der Gruppe von A und B');
      if (!inRound([A, B], ab, mine)) throw new Error('ein Eintrag für genau die Gruppe fehlt in ihr');
      if (!inRound([A], ab, mine)) throw new Error('ein Eintrag für ein Mitglied fehlt in der Gruppe');
    });
    await ctx.step('mine', async () => {
      const ab = new Set([A, B]);
      if (!inRound([ME, A, ME2], ab, mine)) throw new Error('meine eigenen Geräte schließen einen Eintrag aus');
      if (inRound([ME, ME2], ab, mine)) throw new Error('ein Eintrag nur für mich steht in einer Gruppe');
      if (inRound([], ab, mine)) throw new Error('ein Eintrag ohne Menschen steht in einer Gruppe');
    });
    await ctx.step('rows', async () => {
      const day = (d: string, onlyHere = false) => ({ date: d, onlyHere });
      const r = splitRoundRows([day('2026-11-02'), day('2026-11-03'), day('2026-11-04', true), day('2026-11-05'), day('2026-11-06')]);
      if (r.items.length !== 3 || !r.items[2].onlyHere) throw new Error(`gezeigt: ${r.items.length} Zeilen, der nur für andere gestellte Termin fehlt`);
      if (r.more !== 2) throw new Error(`„weitere“ zählt ${r.more} statt 2`);
      if (r.moreDate !== '2026-11-05') throw new Error(`„weitere“ springt auf ${r.moreDate ?? 'nichts'} statt auf den 5.11.`);
      if (splitRoundRows([day('2026-11-02')]).more !== 0) throw new Error('ein einzelner Eintrag hat „weitere“');
    });
  },
});
