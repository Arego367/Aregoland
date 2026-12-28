import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { CalendarEvent } from '@/app/types';
import { cancelReminder, scheduleReminder } from '@/app/lib/reminder-scheduler';
import { readAllReminders } from '@/app/lib/reminder-store';
import { newNonce, testText } from '@/app/lib/testmode/peer';

/**
 * 3412 (card 5.7): a reminder is planned on the device — a test appointment
 * tomorrow with a 10-minute reminder lands in the plan store, and cancelling
 * it takes it out again. The appointment itself is never saved; the
 * notification permission is not asked here (that is the person's tap, P23).
 */
export default scenarioOf({
  id: 'calendar.reminder',
  texts: {
    title: 'Erinnerung planen',
    steps: {
      plan: 'Erinnerung für einen Test-Termin planen',
      stored: 'Erinnerung steht im Plan',
      cancel: 'Erinnerung absagen',
      gone: 'Erinnerung ist aus dem Plan',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const nonce = newNonce();
    const id = `testlauf-erinnerung-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev = {
      id,
      title: testText('calendar.reminder', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: '10min',
      reminders: [{ preset: '10min' }],
      color: 'blue',
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const planned = async () => (await readAllReminders()).filter((r) => r.eventId === id || r.eventId.startsWith(`${id}:`));
    try {
      await ctx.step('plan', () => scheduleReminder(ev));
      await ctx.step('stored', async () => {
        const got = await planned();
        if (got.length !== 1) throw new Error(`${got.length} Erinnerungen im Plan statt einer`);
        const due = new Date(`${tomorrow}T11:50:00`).getTime();
        if (Math.abs(got[0].fireAt - due) > 60_000) throw new Error(`falsche Zeit: ${new Date(got[0].fireAt).toISOString()}`);
      });
      await ctx.step('cancel', () => cancelReminder(id));
      await ctx.step('gone', async () => {
        const got = await planned();
        if (got.length) throw new Error(`${got.length} Erinnerungen nach dem Absagen noch im Plan`);
      });
    } finally {
      await cancelReminder(id).catch(() => {});
    }
  },
});
