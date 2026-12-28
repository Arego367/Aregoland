import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { planMonthCell, weekPillShape } from '@/app/lib/calendar-pill-layout';

/**
 * 4927 (card 5 5.1, 5.2): how Alltag lays out an appointment pill, in this
 * device's engine and font. `month` — a Monat cell with room shows the start
 * time with the name, on its own line above it in a narrow cell and before it
 * in a wide one, the name wrapping up to three lines; an all-day appointment
 * shows no time; a withdrawn one stays one line; a full cell or one without
 * room falls back to the old one line with „+N weitere" (`null`). `week` — a
 * Woche pill shows the time from 72 px width in every mode (the multi-day mode
 * too), the 📍 place from 42 px height, and the name over the lines the height
 * leaves. Pure: nothing of the person's is read or written.
 */
export default scenarioOf({
  id: 'calendar.pills',
  texts: {
    title: 'Alltag: Termine zeigen Uhrzeit, Ort und Namen',
    steps: {
      month: 'Monat: Uhrzeit und umbrechender Name, solange die Zelle Platz hat',
      week: 'Woche: Uhrzeit, 📍 Ort und ganzer Name, auch bei mehreren Tagen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    // 5015: the pill layout asks card 5 (room/done task ids), which lives in
    // the cards module — a run right after a build reload must wait for it.
    await whenCards();
    await ctx.step('month', async () => {
      const font = `600 11px ${getComputedStyle(document.documentElement).fontFamily || 'sans-serif'}`;
      const ev = (id: string, title: string, duration = '1h', withdrawal?: string) => ({ id, title, duration, withdrawal });
      const pizza = ev('testlauf-pizza', 'Pizza-Abend mit allen Nachbarn');
      const narrow = planMonthCell([pizza], 0, 120, 40, font);
      if (!narrow || narrow[0].time !== 'above' || narrow[0].lines < 2 || narrow[0].lines > 4) {
        throw new Error(`schmale Zelle: ${JSON.stringify(narrow)} statt Uhrzeit über dem Namen, 2–4 Zeilen`);
      }
      const wide = planMonthCell([pizza], 0, 120, 150, font);
      if (!wide || wide[0].time !== 'before' || wide[0].lines > 3) throw new Error(`breite Zelle: ${JSON.stringify(wide)} statt Uhrzeit vor dem Namen`);
      const short = planMonthCell([ev('testlauf-kurz', 'Kurz')], 0, 30, 150, font);
      if (!short || short[0].lines !== 1 || short[0].time !== 'before') throw new Error(`kurzer Name breit: ${JSON.stringify(short)} statt eine Zeile mit Uhrzeit`);
      const allDay = planMonthCell([ev('testlauf-tag', 'Ausflug ans Meer mit allen', 'allday')], 0, 120, 40, font);
      if (allDay && allDay[0].time !== 'none') throw new Error('ein ganztägiger Termin zeigt eine Uhrzeit');
      const mixed = planMonthCell([pizza, ev('testlauf-weg', 'Abgesagter Termin mit langem Namen', '1h', 'in-delivery')], 0, 200, 40, font);
      if (!mixed || mixed[1].lines !== 1 || mixed[1].time !== 'none') throw new Error(`ein zurückgezogener Termin: ${JSON.stringify(mixed?.[1])} statt eine Zeile`);
      const full = planMonthCell([1, 2, 3, 4, 5, 6].map((n) => ev(`testlauf-${n}`, `Kurz ${n}`)), 0, 100, 40, font);
      if (full !== null) throw new Error('eine volle Zelle fällt nicht auf eine Zeile mit „+N weitere“ zurück');
      if (planMonthCell([pizza], 0, 0, 40, font) !== null) throw new Error('eine Zelle ohne Platz zeigt mehr als eine Zeile');
    });
    await ctx.step('week', async () => {
      const big = weekPillShape({ heightPx: 60, widthPx: 120, hasAddr: true, compact: true });
      if (!big.showTime || !big.showAddr || big.titleLines < 1) throw new Error(`große Pille (mehrere Tage): ${JSON.stringify(big)} statt Uhrzeit, Ort und Name`);
      if (weekPillShape({ heightPx: 60, widthPx: 50, hasAddr: true, compact: true }).showTime) throw new Error('eine schmale Pille zeigt die Uhrzeit');
      if (weekPillShape({ heightPx: 30, widthPx: 120, hasAddr: true, compact: false }).showAddr) throw new Error('eine niedrige Pille zeigt den Ort');
      if (weekPillShape({ heightPx: 60, widthPx: 120, hasAddr: false, compact: false }).showAddr) throw new Error('eine Pille ohne Ort zeigt eine Ortszeile');
      const tall = weekPillShape({ heightPx: 100, widthPx: 120, hasAddr: false, compact: true });
      if (tall.titleLines < 3) throw new Error(`eine hohe Pille bricht den Namen nur über ${tall.titleLines} Zeilen um`);
    });
  },
});
