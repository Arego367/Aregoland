import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { parseCalendarInvite, parseResyncOwnEvent } from '@/app/lib/day-wire-guard';

/**
 * 4023 (card 5 5.6, 5.73, 5.78): the receive check of the day packets runs in
 * the core's cards module — a well-formed invitation comes back fresh, a
 * shielded one without its title, a broken date refuses the packet, a sender's
 * forged border mark (`{"\u0000u":1}`, the core's word for „undefined") stays
 * a foreign object and refuses it, and a series spans at most 62 days. Example
 * packets only: nothing is saved, nothing leaves the device.
 */
export default scenarioOf({
  id: 'calendar.wire-guard',
  texts: {
    title: 'Eingangsprüfung der Termin-Pakete',
    steps: {
      accept: 'Eine heile Einladung kommt vollständig an',
      shield: 'Eine abgeschirmte Einladung kommt ohne Titel und Notiz an',
      refuse: 'Ein 31. Februar oder eine Uhrzeit als Zahl wird abgelehnt',
      forged: 'Eine gefälschte Grenz-Marke wird abgelehnt, der Antwort-Stand reist mit',
      span: 'Eine Serie darf höchstens 62 Tage lang sein',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const invite = {
      _t: 'calendar_invite', eventId: 'testlauf-einladung', title: 'Probe', date: '2026-11-10', startTime: '20:00',
      duration: '1h', organizerDeviceId: 'testlauf-org', organizerName: 'Ola', note: 'Notiz',
    };
    await ctx.step('accept', async () => {
      const got = parseCalendarInvite(invite);
      if (!got || got.title !== 'Probe' || got.date !== '2026-11-10' || got.note !== 'Notiz') throw new Error(`a good invitation reads as ${JSON.stringify(got)}`);
    });
    await ctx.step('shield', async () => {
      const got = parseCalendarInvite({ ...invite, blocked: true });
      if (!got || got.title !== '' || got.note !== undefined || got.blocked !== true) throw new Error(`a shielded invitation reads as ${JSON.stringify(got)}`);
    });
    await ctx.step('refuse', async () => {
      if (parseCalendarInvite({ ...invite, date: '2026-02-31' }) !== null) throw new Error('31 February was taken as a date');
      if (parseCalendarInvite({ ...invite, startTime: 24 }) !== null) throw new Error('a time as a number was taken');
    });
    await ctx.step('forged', async () => {
      if (parseCalendarInvite({ ...invite, title: { '\u0000u': 1 } }) !== null) throw new Error('a forged undefined mark was read as no title');
      const own = parseResyncOwnEvent({ eventId: 'testlauf-eigen', date: '2026-11-10', startTime: '08:00', duration: '15min', myStatus: { s: 'accepted' } });
      if ((own?.myStatus as { s?: string } | undefined)?.s !== 'accepted') throw new Error('the resync lost the carried status');
    });
    await ctx.step('span', async () => {
      const weekly = { ...invite, rrule: 'FREQ=WEEKLY', date: '2026-07-01' };
      if (!parseCalendarInvite({ ...weekly, endDate: '2026-08-31' })) throw new Error('a 62-day series span was refused');
      if (parseCalendarInvite({ ...weekly, endDate: '2026-09-01' }) !== null) throw new Error('a 63-day series span was taken');
    });
  },
});
