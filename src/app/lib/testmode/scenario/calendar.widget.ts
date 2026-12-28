import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { askInTaskSession } from '@/app/lib/tasks';
import { buildSnapshot } from '@/app/lib/day-widget';
import { loadDayWidgetFilter } from '@/app/lib/day-preferences';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4170c (card 5 5.56, 5.84): the home screen widget's days and month grids
 * run in the core's cards module (part `widget`, asked in the tasks'
 * session) — the rolling days start today and carry one day more than shown,
 * the month grids are whole weeks with every day of the month, a name only
 * leaves with the switch on (else the neutral word), and the snapshot the
 * shell gets is JSON with its sentences. Example birthdays handed in only:
 * nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.widget',
  texts: {
    title: 'Alltag: Widget auf dem Startbildschirm',
    steps: {
      days: 'Das Widget beginnt heute und zeigt die eingestellte Zahl Tage',
      month: 'Die Monatsraster zeigen jeden Tag dieses und des nächsten Monats',
      names: 'Namen erscheinen nur mit Erlaubnis, sonst ein neutrales Wort',
      snapshot: 'Der Schnappschuss für das Widget ist vollständig',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const secret = 'Testlauf-Geheimname';
    const texts = { events: 'Termine', tasks: 'Aufgaben', lists: 'Listen', neutralEvent: 'Termin', neutralBirthday: 'Geburtstag', neutralTask: 'Aufgabe', neutralList: 'Liste' };
    const birthdays = [{ id: 'testlauf-geburtstag', name: secret, date: today.slice(5), reminders: [] }];
    type Item = { kind: string; title: string };
    type Month = { year: number; month: number; cells: Array<{ day: number; iso?: string; title?: string }> };
    type Days = { showDays: number; days: Array<{ date: string; items: Item[] }>; month: Month; nextMonth: Month };
    const ask = (named: boolean) => askInTaskSession<Days>('widget', 'snapshot', {
      today, nowMin: now.getHours() * 60 + now.getMinutes(), year: now.getFullYear(), month: now.getMonth(), named, texts, birthdays,
    });
    const eventsOn = loadDayWidgetFilter().events;
    await ctx.step('days', async () => {
      const w = ask(true);
      if (!(w.showDays >= 1 && w.showDays <= 7)) throw new Error(`das Widget zeigt ${w.showDays} Tage`);
      if (w.days.length !== w.showDays + 1) throw new Error(`${w.showDays} Tage gezeigt, aber ${w.days.length} mitgegeben`);
      if (w.days[0]?.date !== today) throw new Error(`der erste Tag ist ${w.days[0]?.date}, nicht heute`);
    });
    await ctx.step('month', async () => {
      const w = ask(true);
      for (const m of [w.month, w.nextMonth]) {
        const len = new Date(m.year, m.month + 1, 0).getDate();
        const days = m.cells.filter((c) => c.day > 0).length;
        if (m.cells.length % 7 !== 0) throw new Error(`das Raster ${m.month + 1}/${m.year} hat keine ganzen Wochen`);
        if (days !== len) throw new Error(`das Raster ${m.month + 1}/${m.year} zeigt ${days} von ${len} Tagen`);
      }
      const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      if (w.nextMonth.month !== next.getMonth() || w.nextMonth.year !== next.getFullYear()) throw new Error('das zweite Raster ist nicht der nächste Monat');
    });
    await ctx.step('names', async () => {
      const w = ask(false);
      const titles = [...w.days.flatMap((d) => d.items.map((i) => i.title)), ...[w.month, w.nextMonth].flatMap((m) => m.cells.map((c) => c.title ?? ''))];
      if (titles.some((t) => t.includes(secret))) throw new Error('ohne Erlaubnis verlässt ein Name das Gerät');
      const bday = w.days[0].items.find((i) => i.kind === 'birthday');
      if (eventsOn && bday?.title !== 'Geburtstag') throw new Error(`ohne Namen steht beim Geburtstag „${bday?.title ?? 'nichts'}"`);
      const named = ask(true).days[0].items.find((i) => i.kind === 'birthday');
      if (eventsOn && named?.title !== secret) throw new Error('mit Erlaubnis fehlt der Name des Geburtstags');
      if (!eventsOn && (bday || named)) throw new Error('bei ausgeschalteten Terminen steht ein Geburtstag im Widget');
    });
    await ctx.step('snapshot', async () => {
      const snap = JSON.parse(buildSnapshot()) as { updatedAt?: number; days?: unknown[]; texts?: { title?: string } };
      if (typeof snap.updatedAt !== 'number' || !Array.isArray(snap.days) || !snap.texts?.title) throw new Error('der Schnappschuss für die Hülle ist unvollständig');
    });
  },
});
