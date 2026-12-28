import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { columnCount, columnLayout, COLUMN_MEMORY_KEY, EMPTY_MEMORY, loadColumnMemory, resizePair, saveColumnMemory, withEqualWidths, withHidden } from '@/app/lib/column-frame';
import i18n from '@/i18n/i18n';
import { dropLocal, localKeyReach, readLocal, writeLocal } from '@/app/lib/local-store';

/**
 * 4873 (card 0.1.120): the column frame. How many columns a window holds
 * (n = min(levels, floor(width / 400), 3); one below 800 px), the last levels
 * shown, a dragged edge that moves width only between the two neighbours and
 * never below 400 px, a hidden column as a strip (never the last one), and the
 * memory that stays on this device. The stored value is put back as it was.
 */
export default scenarioOf({
  id: 'connection.column-frame',
  texts: {
    title: 'Spalten auf einem breiten Fenster',
    steps: {
      count: 'So viele Spalten wie Platz und offene Ebenen, höchstens drei, unter 800 Pixeln eine',
      widths: 'Ziehen verteilt die Breite nur zwischen zwei Nachbarn, keine unter 400 Pixel',
      hidden: 'Eine ausgeblendete Spalte ist ein schmaler Streifen, die letzte nie',
      memory: 'Breiten und ausgeblendete Spalten bleiben auf diesem Gerät',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(COLUMN_MEMORY_KEY);
    try {
      await ctx.step('count', async () => {
        const cases: Array<[number, number, number]> = [[390, 3, 1], [799, 3, 1], [800, 3, 2], [1199, 3, 2], [1200, 3, 3], [2400, 3, 3], [2400, 1, 1], [1600, 2, 2]];
        for (const [w, levels, want] of cases) {
          if (columnCount(w, levels) !== want) throw new Error(`${w} px with ${levels} levels gives ${columnCount(w, levels)} columns, not ${want}`);
        }
        const l = columnLayout(1000, ['a', 'b', 'c'], EMPTY_MEMORY);
        if (l.cells.map((c) => c.id).join() !== 'b,c') throw new Error(`a 1000 px window shows ${l.cells.map((c) => c.id).join()} instead of the last two levels`);
        if (l.template !== 'minmax(400px, 1fr) minmax(400px, 1fr)') throw new Error(`the columns are not equal: ${l.template}`);
      });
      await ctx.step('widths', async () => {
        const [a, b] = resizePair(1, 1, 500, 500, 300);
        if (Math.abs(a + b - 2) > 0.01) throw new Error('dragging changed more than the two neighbours');
        if (Math.abs(b / (a + b) * 1000 - 400) > 1) throw new Error(`the right neighbour fell below 400 px (${b})`);
        const [c, d] = resizePair(1, 1, 600, 600, -40);
        if (!(c < d)) throw new Error('an arrow to the left did not move the edge to the left');
      });
      await ctx.step('hidden', async () => {
        const mem = withHidden(withHidden(EMPTY_MEMORY, 'a', true), 'b', true);
        const l = columnLayout(1300, ['a', 'b'], mem);
        if (!l.cells[0].hidden || l.cells[1].hidden) throw new Error('the last visible column was hidden, or the first was not');
        if (!l.template.startsWith('44px ')) throw new Error(`a hidden column is not a 44 px strip: ${l.template}`);
        if (columnLayout(700, ['a', 'b'], mem).cells.some((c) => c.hidden)) throw new Error('a single column was hidden');
      });
      await ctx.step('memory', async () => {
        const reach = localKeyReach(COLUMN_MEMORY_KEY);
        if (!reach || !('stays' in reach) || reach.stays !== 'device') throw new Error('the column memory does not stay on this device');
        saveColumnMemory('tm-columns', { fr: { a: 1.5, b: 0.5 }, hidden: ['a'] });
        const m = loadColumnMemory('tm-columns');
        if (m.fr.a !== 1.5 || m.fr.b !== 0.5 || m.hidden.join() !== 'a') throw new Error(`stored ${JSON.stringify(m)}`);
        if (Object.keys(withEqualWidths(m).fr).length !== 0 || withEqualWidths(m).hidden.join() !== 'a') throw new Error('„all equal" did not drop only the widths');
        for (const key of ['columnFrame.hide', 'columnFrame.show', 'columnFrame.width']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
    } finally {
      if (before === null) dropLocal(COLUMN_MEMORY_KEY);
      else writeLocal(COLUMN_MEMORY_KEY, before);
    }
  },
});
