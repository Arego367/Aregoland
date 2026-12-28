import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { DISCOVER_CATEGORIES_EVENT, isDefaultDiscoverCategoryPrefs, loadDiscoverCategoryPrefs, resetDiscoverCategoryPrefs, saveDiscoverCategoryPrefs, shownDiscoverCategories } from '@/app/lib/discover-categories';
import { isScreenFskBlocked } from '@/app/lib/fsk-catalog';

/**
 * 385j (card 8.8/8.11): this device's choice of Entdecken categories. A hidden
 * and a moved category read back as chosen, the change is announced so an open
 * Entdecken updates at once, and the device's own choice is put back after.
 * Nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.discover-categories',
  texts: {
    title: 'Entdecken: Kategorien-Wahl',
    steps: {
      gate: 'Entdecken nur ab 18, sonst leer',
      stored: 'Ausgeblendet und verschoben gespeichert',
      live: 'Entdecken erfährt die Änderung',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const before = loadDiscoverCategoryPrefs();
    await ctx.step('gate', async () => {
      const blocked = isScreenFskBlocked('discover');
      const shown = shownDiscoverCategories(before);
      if (blocked) {
        if (shown !== null) throw new Error(`below 18 Entdecken would show ${shown.map((p) => p.id).join(',') || 'an empty list'}`);
        return;
      }
      const want = before.filter((p) => p.visible).map((p) => p.id).join(',');
      const got = shown?.map((p) => p.id).join(',') ?? 'nothing';
      if (got !== want) throw new Error(`from 18 Entdecken shows ${got}, the device's choice is ${want}`);
    });
    let announced = 0;
    const count = () => { announced++; };
    window.addEventListener(DISCOVER_CATEGORIES_EVENT, count);
    try {
      await ctx.step('stored', async () => {
        const politik = before.find((p) => p.id === 'politik');
        if (!politik) throw new Error(`no Politik among ${before.map((p) => p.id).join(',')}`);
        const rest = before.filter((p) => p.id !== 'politik').map((p) => (p.id === 'travel' ? { ...p, visible: false } : p));
        saveDiscoverCategoryPrefs([politik, ...rest]);
        const read = loadDiscoverCategoryPrefs();
        if (read[0]?.id !== 'politik') throw new Error(`Politik moved first, read back first: ${read[0]?.id}`);
        if (read.find((p) => p.id === 'travel')?.visible !== false) throw new Error('Reisen hidden, read back visible');
        if (read.length !== before.length) throw new Error(`${before.length} categories saved, ${read.length} read back`);
      });
      await ctx.step('live', async () => {
        if (announced < 1) throw new Error('the save was not announced — an open Entdecken would not update');
      });
    } finally {
      window.removeEventListener(DISCOVER_CATEGORIES_EVENT, count);
      if (isDefaultDiscoverCategoryPrefs(before)) resetDiscoverCategoryPrefs();
      else saveDiscoverCategoryPrefs(before);
    }
  },
});
