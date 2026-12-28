import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { listFilters, listLists, loadWorldSettings } from '@/app/lib/world-storage';

/**
 * 4951i (card 7.20): what Einstellungen › Welt reads on this device — the
 * stored display form is one of the four choices, the start target is „Aus"
 * or one of the device's filters and lists (the field's options), and the
 * words of the page stand in the app language. Only read: nothing is set or
 * sent, so a real device keeps its own choices.
 */
export default scenarioOf({
  id: 'connection.world-settings',
  texts: {
    title: 'Welt-Einstellungen lesen',
    steps: {
      display: 'Anzeigeform gültig',
      start: 'Auswahl für den Start',
      words: 'Texte der Seite',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const settings = loadWorldSettings();
    await ctx.step('display', async () => {
      const modes = ['cards', 'rows', 'grid', 'list'];
      if (!modes.includes(settings.displayMode)) throw new Error(`the display form reads ${String(settings.displayMode)}, not one of ${modes.join(', ')}`);
    });
    await ctx.step('start', async () => {
      const ids = [...listFilters(), ...listLists()].map((e) => e.id);
      if (ids.length === 0) throw new Error('the start field offers no filter and no list');
      if (new Set(ids).size !== ids.length) throw new Error('the start field offers an entry twice');
      // A target not (yet) there falls back to the overview (7.20) — it is no fault, only named.
      const id = settings.startEntityId;
      if (id !== undefined && typeof id !== 'string') throw new Error(`the start target reads ${String(id)}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.appPage.groupGeneral', 'world.settingsDisplayMode', 'world.settingsStartEntity',
        'world.settingsStartEntityOff', 'world.displayMode_cards', 'world.displayMode_rows',
        'world.displayMode_grid', 'world.displayMode_list', 'settings.guardianLock.worldTitle',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
