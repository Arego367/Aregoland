import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { renderReminderText, genericReminderTitle } from '@/app/lib/reminder-text';
import { defaultReminderTitle, loadNotifSettings, saveNotifSettings, type NotifSettings } from '@/app/lib/notif-settings';
import { safeChildDefaults } from '@/app/lib/child-safe-defaults';
import { loadFskLevel } from '@/app/lib/child-lock';
import { askDay } from '@/app/lib/day-core';

/**
 * 6176 (card 5.7, Regel 201): a reminder says what it reminds of — and 6242
 * (Aras on 6232j): below FSK 18 it names nothing unless chosen. The default
 * follows the account's age (16 → generic, 18 → named); this account without
 * a stored choice reads exactly that; a stored choice wins either way; a save
 * of another switch freezes nothing; a 6176 record (mark `reminderTitleKept`)
 * counts only with its OFF. Then every reminder kind's words name their
 * subject when named; switched off it turns generic; the child's safe set
 * keeps its OFF as a choice. The person's own switches are put back.
 */
export default scenarioOf({
  id: 'calendar.reminder-named',
  texts: {
    title: 'Erinnerung nennt, woran sie erinnert',
    steps: {
      age: 'Ohne Wahl folgt der Schalter dem Alter (unter 18 aus, ab 18 an)',
      chosen: 'Eine gespeicherte Wahl gilt in beide Richtungen',
      old: 'Ein Aus von 6176 bleibt aus, ein An von 6176 folgt dem Alter',
      named: 'Jede Erinnerungs-Art nennt ihren Namen',
      off: 'Ausgeschaltet bleibt aus und ist allgemein',
      child: 'Sicherer Satz fürs Kind bleibt aus',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const before = loadNotifSettings();
    const shown = (named: boolean, text: { title: string; body: string }) =>
      askDay<{ title: string; body: string; toast: string }>('reminders', 'shownText', { text, named, generic: genericReminderTitle() });
    const plain = (rec: Record<string, unknown>) => {
      const { reminderTitleChosen: _c, ...rest } = { ...before, ...rec } as NotifSettings & { reminderTitleKept?: boolean };
      void _c;
      return rest as unknown as NotifSettings;
    };
    try {
      await ctx.step('age', async () => {
        if (defaultReminderTitle(16) !== false) throw new Error('ein Konto ab 16 bekommt die Termin-Namen standardmäßig');
        if (defaultReminderTitle(0) !== false) throw new Error('ein Konto ohne Alter bekommt die Termin-Namen standardmäßig');
        if (defaultReminderTitle(18) !== true) throw new Error('ein Konto ab 18 bekommt die Termin-Namen nicht standardmäßig');
        const level = loadFskLevel();
        saveNotifSettings(plain({ reminderTitle: level < 18 }));
        const read = loadNotifSettings();
        if (read.reminderTitle !== (level >= 18)) throw new Error(`ohne Wahl liest sich der Schalter bei FSK ${level} als ${read.reminderTitle ? 'An' : 'Aus'}`);
        if (read.reminderTitleChosen !== false) throw new Error('ein Speichern ohne Wahl gilt als Wahl');
        ctx.figures?.({ level });
      });
      await ctx.step('chosen', async () => {
        for (const value of [true, false]) {
          saveNotifSettings({ ...loadNotifSettings(), reminderTitle: value, reminderTitleChosen: true });
          if (loadNotifSettings().reminderTitle !== value) throw new Error(`die gespeicherte Wahl ${value ? 'An' : 'Aus'} gilt nicht`);
        }
      });
      await ctx.step('old', async () => {
        const level = loadFskLevel();
        saveNotifSettings(plain({ reminderTitle: false, reminderTitleKept: true }));
        if (loadNotifSettings().reminderTitle !== false) throw new Error('ein Aus von 6176 (mit Marke) wird umgedreht');
        if (loadNotifSettings().reminderTitleChosen !== true) throw new Error('ein Aus von 6176 gilt nicht als Wahl');
        saveNotifSettings(plain({ reminderTitle: true, reminderTitleKept: true }));
        if (loadNotifSettings().reminderTitle !== (level >= 18)) throw new Error('ein An von 6176 (Vorgabe) folgt nicht dem Alter');
        if ('reminderTitleKept' in loadNotifSettings()) throw new Error('die alte Marke reminderTitleKept wird weiter gelesen');
      });
      await ctx.step('named', async () => {
        const kinds: Array<[string, Parameters<typeof renderReminderText>[0]]> = [
          ['P6176 Zahnarzt', { k: 'event', title: 'P6176 Zahnarzt', allday: false, time: '14:30' }],
          ['P6176 Buchung', { k: 'slot', title: 'P6176 Buchung', start: '09:00' }],
          ['P6176 Mathe', { k: 'cancel', subject: 'P6176 Mathe', time: '08:00', status: 'cancelled' }],
          ['P6176 Oma', { k: 'birthday', name: 'P6176 Oma', date: '07-06', age: 80 }],
          ['P6176 Lernen', { k: 'block', name: 'P6176 Lernen', time: '16:00' }],
          ['P6176 Müll', { k: 'task', title: 'P6176 Müll', date: '2026-12-10' }],
          ['P6176 Bericht', { k: 'taskDue', title: 'P6176 Bericht', time: '18:00', date: '2026-12-10' }],
        ];
        for (const [name, msg] of kinds) {
          const out = shown(true, renderReminderText(msg));
          if (!out.title.includes(name) && !out.body.includes(name)) throw new Error(`die Erinnerung (${msg.k}) nennt „${name}" nicht: „${out.title}"`);
          if (out.title === genericReminderTitle()) throw new Error(`die Erinnerung (${msg.k}) sagt nur „${out.title}"`);
        }
        ctx.figures?.({ kinds: kinds.length });
      });
      await ctx.step('off', async () => {
        saveNotifSettings({ ...loadNotifSettings(), reminderTitle: false, reminderTitleChosen: true });
        const read = loadNotifSettings();
        if (read.reminderTitle !== false) throw new Error('ausgeschaltet liest sich der Schalter wieder als An');
        const out = shown(read.reminderTitle, renderReminderText({ k: 'event', title: 'P6176 Zahnarzt', allday: true }));
        if (out.title !== genericReminderTitle() || out.body !== '') throw new Error(`ausgeschaltet nennt die Erinnerung noch etwas: „${out.toast}"`);
      });
      await ctx.step('child', async () => {
        const safe = safeChildDefaults().notif;
        if (safe.reminderTitle !== false) throw new Error('der sichere Satz fürs Kind schaltet den Termin-Namen an');
        if (safe.reminderTitleChosen !== true) throw new Error('der sichere Satz fürs Kind trägt die Marke nicht — sein Aus würde nach dem Alter gelesen');
      });
    } finally {
      saveNotifSettings(before);
    }
  },
});
