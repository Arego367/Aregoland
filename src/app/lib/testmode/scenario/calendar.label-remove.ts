import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadLabels, removeLabel, saveLabels } from '@/app/lib/calendar-labels';
import { formatDurationClock, formatDurationWords } from '@/app/lib/duration-presets';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce, testText } from '@/app/lib/testmode/peer';

/**
 * 3693 (card 5.4): the appointment page. A saved label is picked on the form's
 * label field and removed in Einstellungen → Alltag — a test label is written
 * to this device, removed through the same door the settings use, and must be
 * gone; the duration field reads like a clock while its list writes it out.
 * The label's removal travels to the own devices like any label removal.
 */
export default scenarioOf({
  id: 'calendar.label-remove',
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897a: card 5's store and Settings → Alltag run in the core's cards module.
    await whenCards();
    const id = `testlauf-label-${newNonce()}`;
    try {
      await ctx.step('add', async () => {
        saveLabels([...loadLabels(), { id, name: testText('calendar.label-remove', id.slice(-8)), color: 'blue', updatedAt: new Date().toISOString() }]);
        if (!loadLabels().some((l) => l.id === id)) throw new Error('the test label was not stored');
      });
      await ctx.step('remove', async () => { removeLabel(id); });
      await ctx.step('gone', async () => {
        if (loadLabels().some((l) => l.id === id)) throw new Error('the label is still stored after removing it');
      });
      await ctx.step('duration', async () => {
        const words = (mins: number) => formatDurationWords(
          mins,
          (count) => i18n.t('calendar.durationHoursLong', { count }),
          (count) => i18n.t('calendar.durationMinutesLong', { count }),
        );
        const got = [formatDurationClock(90), formatDurationClock(1440), words(15), words(60)];
        if (got[0] !== '01:30' || got[1] !== '24:00') throw new Error(`clock: ${got[0]} · ${got[1]}`);
        if (got.slice(2).some((w) => w.includes('calendar.'))) throw new Error(`list words: ${got.slice(2).join(' · ')}`);
      });
    } finally {
      if (loadLabels().some((l) => l.id === id)) removeLabel(id);
    }
  },
});
