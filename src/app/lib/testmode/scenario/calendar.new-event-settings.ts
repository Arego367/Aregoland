import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { loadLabels, removeLabel, saveLabels } from '@/app/lib/calendar-labels';
import { isBuiltinDuration, loadDurationPresets, removeDurationPreset } from '@/app/lib/duration-presets';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { newNonce, testText } from '@/app/lib/testmode/peer';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4477ahk (card 5.4): the settings page „Neuer Termin", drawn off-screen and
 * pressed. `add`: minutes typed and the tick — the suggestion stands in the
 * page and in the form's list. `taken`: the same minutes and a built-in one
 * leave the tick off. `remove`: the bin takes it out again; a built-in one has
 * no bin. `label`: a test label's bin removes it. The person's own suggestions
 * and labels stay as they were.
 */
export default scenarioOf({
  id: 'calendar.new-event-settings',
  texts: {
    title: 'Einstellungen für neue Termine',
    steps: {
      add: 'Eigener Dauer-Vorschlag kommt dazu',
      taken: 'Vorhandener Vorschlag geht nicht noch einmal',
      remove: 'Papierkorb entfernt ihn, eingebaute bleiben',
      label: 'Papierkorb entfernt ein gespeichertes Label',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { default: CalendarSettingsTab } = await import('@/app/components/settings/CalendarSettingsTab');
    const noop = () => {};
    const before = loadDurationPresets();
    // A duration nobody has: the first free one from 7 minutes on.
    let mins = 7;
    while (before.includes(mins)) mins += 1;
    const id = `testlauf-label-${newNonce()}`;
    const name = testText('calendar.new-event-settings', id.slice(-8));
    saveLabels([...loadLabels(), { id, name, color: 'blue', updatedAt: new Date().toISOString() }]);
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden');
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const buttons = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.getAttribute('aria-label') === label);
    const addWord = i18n.t('settings.durationPresetAdd');
    const removeWord = i18n.t('settings.durationPresetRemove');
    const type = async (value: number) => {
      const field = [...host.querySelectorAll('input')].find((x) => x.getAttribute('aria-label') === addWord);
      if (!field) throw new Error(`kein Feld „${addWord}“`);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, String(value));
      flushSync(() => { field.dispatchEvent(new Event('input', { bubbles: true })); });
      await tick();
    };
    const enter = () => {
      const b = buttons(addWord)[0];
      if (!b) throw new Error(`kein Haken „${addWord}“`);
      return b;
    };
    try {
      flushSync(() => root.render(createElement(CalendarSettingsTab, { page: 'newEvent', onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop })));
      await ctx.step('add', async () => {
        const bins = buttons(removeWord).length;
        await type(mins);
        flushSync(() => enter().click());
        await tick();
        if (!loadDurationPresets().includes(mins)) throw new Error(`${mins} Minuten stehen nicht in der Liste des Formulars`);
        if (buttons(removeWord).length !== bins + 1) throw new Error('die Seite zeigt den neuen Vorschlag nicht');
      });
      await ctx.step('taken', async () => {
        for (const m of [mins, 30, 1441]) {
          await type(m);
          if (!enter().disabled) throw new Error(`der Haken nimmt ${m} Minuten an`);
        }
      });
      await ctx.step('remove', async () => {
        const all = loadDurationPresets();
        const own = all.filter((m) => !isBuiltinDuration(m));
        const bins = buttons(removeWord);
        if (bins.length !== own.length) throw new Error(`${bins.length} Papierkörbe für ${own.length} eigene Vorschläge`);
        flushSync(() => bins[own.indexOf(mins)].click());
        await tick();
        if (loadDurationPresets().join() !== before.join()) throw new Error(`nach dem Entfernen steht „${loadDurationPresets().join(', ')}“ statt „${before.join(', ')}“`);
      });
      await ctx.step('label', async () => {
        const bin = buttons(i18n.t('settings.eventLabelRemove', { name }))[0];
        if (!bin) throw new Error('die Seite zeigt das Test-Label nicht');
        flushSync(() => bin.click());
        await tick();
        if (loadLabels().some((l) => l.id === id)) throw new Error('das Label steht nach dem Entfernen noch da');
      });
    } finally {
      done();
      if (!before.includes(mins) && loadDurationPresets().includes(mins)) removeDurationPreset(mins);
      if (loadLabels().some((l) => l.id === id)) removeLabel(id);
    }
  },
});
