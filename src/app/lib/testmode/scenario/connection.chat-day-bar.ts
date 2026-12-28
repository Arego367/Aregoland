import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { chatDayLabel, dayBarCuts, messageDayKey } from '@/app/lib/message-when';
import { appLocale } from '@/app/lib/clock-format';

/**
 * 6261: the chat's day bars (4.124). A bar stands before the first message of
 * each device-local day: „Heute", „Gestern", an older day as its date in the
 * app language; a message without a moment opens none. The words follow the
 * live day, so after midnight „Heute" reads „Gestern".
 * Pure: nothing of the person's is read or written.
 */
export default scenarioOf({
  id: 'connection.chat-day-bar',
  texts: {
    title: 'Chat zeigt den Tag der Nachrichten',
    steps: {
      label: 'Heute, Gestern, ältere Tage als Datum',
      midnight: 'Nach Mitternacht wird aus Heute Gestern',
      cuts: 'Eine Tagesleiste vor der ersten Nachricht jedes Tages',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const words = { today: 'T', yesterday: 'Y' };
    const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h, 5).getTime();
    await ctx.step('label', async () => {
      const today = '2026-12-12';
      if (chatDayLabel('2026-12-12', today, words) !== 'T') throw new Error('today is not „Heute"');
      if (chatDayLabel('2026-12-11', today, words) !== 'Y') throw new Error('yesterday is not „Gestern"');
      const older = chatDayLabel('2026-12-08', today, words);
      const want = new Date(2026, 11, 8).toLocaleDateString(appLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
      if (older !== want) throw new Error(`an older day reads „${older}" instead of „${want}"`);
      if (chatDayLabel('2027-01-01', '2027-01-02', words) !== 'Y') throw new Error('yesterday across the year end is not „Gestern"');
    });
    await ctx.step('midnight', async () => {
      const day = messageDayKey({ at: at(2026, 12, 12, 23) });
      if (day !== '2026-12-12') throw new Error(`a message at 23:05 belongs to ${day}`);
      if (chatDayLabel(day, '2026-12-12', words) !== 'T') throw new Error('before midnight not „Heute"');
      if (chatDayLabel(day, '2026-12-13', words) !== 'Y') throw new Error('after midnight still not „Gestern"');
    });
    await ctx.step('cuts', async () => {
      const days = [
        messageDayKey({ at: at(2026, 12, 8, 9) }),
        messageDayKey({ at: at(2026, 12, 8, 22) }),
        messageDayKey({}),
        messageDayKey({ at: at(2026, 12, 11, 0) }),
        messageDayKey({ at: at(2026, 12, 11, 23) }),
        messageDayKey({ at: Number.NaN }),
        messageDayKey({ at: at(2026, 12, 12, 7) }),
      ];
      const got = dayBarCuts(days);
      const want = ['2026-12-08', null, null, '2026-12-11', null, null, '2026-12-12'];
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`bars at ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
    });
  },
});
