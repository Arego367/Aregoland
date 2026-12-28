import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import Tabs from '@/app/components/Tabs';
import { Calendar as CalendarGlyph, Columns3, Sun } from 'lucide-react';
import { barDay, barLadder, barMonth, barSteps, barWeek } from '@/app/lib/calendar-bar-date';
import { DatePickerSheet, PICKER_WEEK_ROWS } from '@/app/components/DateTimePickers';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4111 (card 5.3, 0.1.35, 0.1.108): the Alltag bar in one row. Renders the
 * view tabs as the bar draws them — narrow form, symbols only — off-screen in
 * this device's bundle and reads them: three tabs, each with its symbol and no
 * visible word, named „Monat", „Woche", „Tag" for the speech output, one
 * selected. Then the bar's short dates in this device's engine: Tag „30.10.",
 * Woche „30.10.–01.11." and the first day alone, Monat „Okt. 26". Since 4927
 * (same step): the steps the date grows through, longest first, in this
 * device's engine — Tag „Freitag, 30. Oktober 2026" … „30. Okt." … „30.10.",
 * Woche the span in the language's form down to the first day, Monat „Oktober
 * 2026" … „Okt. 26", no step twice; and the date picker keeps six week rows.
 * Since 4927o: the ‹ › arrows stand on the first rungs (every growth step), the
 * numeric forms never with arrows; the month picker shows twelve tiles in the
 * group „Monat wählen", the shown month pressed, ‹ › „Voriges/Nächstes Jahr".
 * Pure: nothing of the person's is read or written.
 */
export default scenarioOf({
  id: 'calendar.bar',
  texts: {
    title: 'Alltag: Leiste in einer Zeile',
    steps: {
      tabs: 'Reiter Monat, Woche, Tag als Symbole mit vorgelesenem Namen',
      date: 'Datum wächst mit dem Platz, ‹ › wo sie passen, Monatswahl in „Monat“',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('tabs', async () => {
      const names = [i18n.t('calendar.month'), i18n.t('calendar.viewWeek'), i18n.t('calendar.viewDay')];
      if (names[1] !== 'Woche' || names[2] !== 'Tag') throw new Error(`die Reiter heißen „${names.join('", „')}"`);
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
      try {
        flushSync(() => root.render(createElement(Tabs<string>, {
          size: 'compact', symbolsOnly: true, ariaLabel: i18n.t('calendar.viewTabs'), value: 'day', onChange: () => {},
          options: [
            { value: 'month', label: names[0], icon: CalendarGlyph },
            { value: 'week', label: names[1], icon: Columns3 },
            { value: 'day', label: names[2], icon: Sun },
          ],
        })));
        const tabs = [...probe.querySelectorAll('[role="tab"]')];
        if (tabs.length !== 3) throw new Error(`${tabs.length} Reiter gezeichnet`);
        tabs.forEach((tab, i) => {
          if (tab.getAttribute('aria-label') !== names[i]) throw new Error(`Reiter ${i + 1} heißt „${tab.getAttribute('aria-label')}"`);
          if (!tab.querySelector('svg')) throw new Error(`„${names[i]}" ohne Symbol`);
          if ((tab.textContent ?? '').trim()) throw new Error(`„${names[i]}" zeigt Text „${tab.textContent?.trim()}"`);
        });
        if (tabs[2].getAttribute('aria-selected') !== 'true') throw new Error('„Tag" ist nicht gewählt');
      } finally { done(); }
    });
    await ctx.step('date', async () => {
      const a = new Date(2026, 9, 30);
      const b = new Date(2026, 10, 1);
      const want = (got: string, soll: string, was: string) => { if (got !== soll) throw new Error(`${was}: „${got}" statt „${soll}"`); };
      want(barDay('de', a), '30.10.', 'Tag');
      want(barMonth('de', a), 'Okt. 26', 'Monat');
      const week = barWeek('de', [a, new Date(2026, 9, 31), b]);
      want(week.span, '30.10.–01.11.', 'Woche');
      want(week.first, '30.10.', 'Woche, erster Tag');
      want(barWeek('de', [a]).span, '30.10.', 'Woche mit einem Tag');
      // 4927: the steps the date grows through, longest first.
      // Engines differ in the spaces of a date (Chromium's `formatRange` puts thin
      // spaces around „–", Node plain ones): compare with every space as one.
      const flat = (x: string) => x.replace(/\s+/gu, ' ');
      const same = (got: readonly string[], soll: readonly string[], was: string) => {
        if (got.map(flat).join(' | ') !== soll.map(flat).join(' | ')) throw new Error(`${was}: „${got.join('" · „')}" statt „${soll.join('" · „')}"`);
      };
      const at = { day: a, shown: [a, new Date(2026, 9, 31), b], month: a };
      same(barSteps('de', 'day', at), [
        'Freitag, 30. Oktober 2026', 'Fr., 30. Oktober 2026', '30. Oktober 2026', '30. Oktober 26', '30. Okt. 26', '30. Okt.', '30.10.',
      ], 'Tag');
      same(barSteps('de', 'month', at), ['Oktober 2026', 'Oktober 26', 'Okt. 26'], 'Monat');
      const ladder = barSteps('de', 'week', at);
      if (flat(ladder[0]) !== 'Freitag, 30. Oktober – Sonntag, 1. November 2026') throw new Error(`Woche, längste Stufe: „${ladder[0]}"`);
      same(ladder.slice(-3), ['30.10.–01.11.', '30. Okt.', '30.10.'], 'Woche, letzte Stufen');
      same(barSteps('de', 'week', { ...at, shown: [a] }), barSteps('de', 'day', at), 'Woche mit einem Tag');
      for (const [was, steps] of [['Tag', barSteps('en', 'day', at)], ['Woche', ladder]] as const) {
        if (new Set(steps).size !== steps.length) throw new Error(`${was}: eine Stufe doppelt`);
      }
      if (flat(barSteps('en', 'day', at)[0]) !== 'Friday, October 30, 2026') throw new Error(`English, Tag: „${barSteps('en', 'day', at)[0]}"`);
      if (PICKER_WEEK_ROWS !== 6) throw new Error(`Datum wählen hält ${PICKER_WEEK_ROWS} Wochen-Zeilen statt 6`);
      // 4927o: the ‹ › arrows are the first rungs — with every growth step —,
      // then the same dates without arrows down to the numeric form.
      const rungs = barLadder('de', 'month', at);
      const mit = rungs.filter((r) => r.arrows).map((r) => r.label);
      const ohne = rungs.filter((r) => !r.arrows).map((r) => r.label);
      same(mit, ['Oktober 2026', 'Oktober 26', 'Okt. 26'], 'Monat mit Pfeilen');
      same(ohne, barSteps('de', 'month', at), 'Monat ohne Pfeile');
      if (rungs.findIndex((r) => !r.arrows) !== mit.length) throw new Error('Monat: eine Stufe ohne Pfeile steht vor einer mit');
      const tagMit = barLadder('de', 'day', at).filter((r) => r.arrows).map((r) => r.label);
      if (tagMit.includes('30.10.')) throw new Error('Tag: die Zahlenform steht mit Pfeilen');
      // 4927o: in Monat the date opens twelve month tiles of the year.
      const { root: sheetRoot, done: sheetDone } = probeRoot(ctx.signal);
      try {
        flushSync(() => sheetRoot.render(createElement(DatePickerSheet, {
          open: true, onClose: () => {}, value: '2026-10-30', onPick: () => {}, ariaLabel: 'Prüf-Monatswahl', pickMonth: true,
        })));
        await new Promise((r) => setTimeout(r, 50));
        const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute('aria-label') === 'Prüf-Monatswahl' || d.textContent?.includes('Prüf-Monatswahl'));
        if (!dialog) throw new Error('die Monatswahl öffnet nicht');
        const group = dialog.querySelector(`[role="group"][aria-label="${i18n.t('common.pickMonth')}"]`);
        if (!group) throw new Error(`keine Gruppe „${i18n.t('common.pickMonth')}"`);
        const tiles = [...group.querySelectorAll('button')];
        if (tiles.length !== 12) throw new Error(`${tiles.length} Monats-Kacheln statt 12`);
        if (tiles[9].getAttribute('aria-pressed') !== 'true') throw new Error('Oktober ist nicht gewählt');
        if (dialog.querySelector('[role="grid"]')) throw new Error('die Monatswahl zeigt Tage');
        for (const name of [i18n.t('common.previousYear'), i18n.t('common.nextYear')]) {
          if (!dialog.querySelector(`button[aria-label="${name}"]`)) throw new Error(`kein Knopf „${name}"`);
        }
      } finally { sheetDone(); }
    });
  },
});
