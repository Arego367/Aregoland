import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { EVENT_DEFAULTS_KEY, loadEventDefaults, saveEventDefaults, type EventFormDefaults } from '@/app/lib/calendar-form-defaults';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 4477acn (card 5 5.4.3): what a new appointment starts with. `built-in` —
 * nothing or something unknown stored: one hour and nothing else; `kept` —
 * what „Als Standard speichern" stored comes back whole, the own minutes and
 * the own repetition too. The web and the native app ask the same rule of the
 * core. The stored defaults are swapped and put back within one synchronous turn.
 */
export default scenarioOf({
  id: 'calendar.form-defaults',
  texts: {
    title: 'Alltag: Womit ein neuer Termin beginnt',
    steps: {
      'built-in': 'Ohne gespeicherte Standardwerte eine Stunde und sonst nichts',
      kept: 'Als Standard Gespeichertes kommt vollständig wieder, auch eigene Dauer und eigene Wiederholung',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const same = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)} statt ${JSON.stringify(want)}`);
    };
    const swapped = (check: () => void) => {
      const before = readLocal(EVENT_DEFAULTS_KEY);
      try {
        check();
      } finally {
        if (before === null) dropLocal(EVENT_DEFAULTS_KEY);
        else writeLocal(EVENT_DEFAULTS_KEY, before);
      }
    };
    const flat = (d: EventFormDefaults) => [
      d.duration, d.customDurationMinutes, d.reminders.map((r) => [r.preset, r.customMinutes ?? null]), d.repeat.on, d.repeat.n, d.repeat.unit, d.color, d.label,
    ];
    const builtIn = ['1h', 60, [], false, 1, 'weeks', 'blue', ''];
    await ctx.step('built-in', async () => swapped(() => {
      dropLocal(EVENT_DEFAULTS_KEY);
      same('nichts gespeichert', flat(loadEventDefaults()), builtIn);
      writeLocal(EVENT_DEFAULTS_KEY, '{"duration":"3 Tage","reminder":"nie","recurrence":"oft","color":""}');
      same('Unbekanntes gespeichert', flat(loadEventDefaults()), builtIn);
    }));
    await ctx.step('kept', async () => swapped(() => {
      const round = (what: string, form: EventFormDefaults, want: unknown) => {
        if (!saveEventDefaults(form)) throw new Error(`${what}: nicht gespeichert`);
        same(what, flat(loadEventDefaults()), want);
      };
      round('eigene Werte', {
        duration: 'custom', customDurationMinutes: 80, reminders: [{ preset: 'custom', customMinutes: 45 }, { preset: '1h' }],
        repeat: { on: true, n: 3, unit: 'days' }, color: 'red', label: ' Pruef ',
      }, ['custom', 80, [['custom', 45]], true, 3, 'days', 'red', 'Pruef']);
      round('jede Woche', {
        duration: 'allday', customDurationMinutes: 80, reminders: [{ preset: '1day' }], repeat: { on: true, n: 1, unit: 'weeks' }, color: 'blue', label: '',
      }, ['allday', 60, [['1day', null]], true, 1, 'weeks', 'blue', '']);
      round('zurück', { duration: '1h', customDurationMinutes: 60, reminders: [], repeat: { on: false, n: 3, unit: 'days' }, color: 'blue', label: '' }, builtIn);
    }));
  },
});
