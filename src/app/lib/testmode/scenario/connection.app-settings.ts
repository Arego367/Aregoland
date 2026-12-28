import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n, { localeSize } from '@/i18n/i18n';
import { LANGUAGES } from '@/app/lib/languages';
import { computeStoragePressure, loadStorageLimit, measureKeyStore } from '@/app/lib/storage-limit';
import { AUTO_FETCH_NONE, AUTO_FETCH_UNLIMITED, loadAutoFetchLimit, mayAutoFetch } from '@/app/lib/auto-fetch-limit';
import { getTransferPriority, getTransferRateLimit } from '@/app/lib/transfer-gate';

/**
 * 4937u: what Einstellungen › App Einstellungen and › Wolke (groups Speicher,
 * Übertragen) read on this device — the language list with its size lines,
 * the storage numbers of „Belegt", the „Vor großen Dateien fragen" rule and
 * the transfer cap and the Kreis priority — and the words of the new groups.
 * 4952g: „Belegt" stands under „Dieses Gerät" of „Wo liegen deine Daten?",
 * and Übertragen carries the Wolke's own row „Hoch- und Herunterladen".
 * Only read: nothing is set, switched or loaded, so a real device keeps its
 * own choices.
 */
export default scenarioOf({
  id: 'connection.app-settings',
  texts: {
    title: 'App- und Speicher-Einstellungen lesen',
    steps: {
      language: 'Sprachen mit Größe',
      storage: 'Belegt und Platz höchstens',
      ask: 'Vor großen Dateien fragen',
      transfer: 'Tempo und Kreis-Vorrang',
      words: 'Texte der Gruppen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('language', async () => {
      const codes = LANGUAGES.map((l) => l.code);
      if (codes.length !== 27) throw new Error(`${codes.length} languages in the list, not 27`);
      if (!codes.includes(i18n.language)) throw new Error(`the app language ${i18n.language} is not in the list`);
      // Every other language names its size before it is fetched (2.4.4).
      const noSize = codes.filter((c) => c !== i18n.language && !localeSize(c));
      if (noSize.length) throw new Error(`no size for ${noSize.join(', ')}`);
    });
    await ctx.step('storage', async () => {
      const limit = loadStorageLimit();
      if (limit !== null && !(limit > 0)) throw new Error(`stored limit ${limit} is neither empty nor above 0`);
      const pressure = computeStoragePressure();
      if (typeof pressure.near !== 'boolean' || typeof pressure.over !== 'boolean') throw new Error('the pressure does not read');
      const store = measureKeyStore();
      if (!(store.chars >= 0)) throw new Error(`small data counts ${store.chars}`);
      const sum = store.groups.reduce((n, g) => n + g.chars, 0);
      if (sum !== store.chars) throw new Error(`the breakdown sums to ${sum}, the small data to ${store.chars}`);
    });
    await ctx.step('ask', async () => {
      const MB = 1024 * 1024;
      if (!mayAutoFetch(500 * MB, AUTO_FETCH_UNLIMITED)) throw new Error('„Nie" asks after all');
      if (mayAutoFetch(1 * MB, AUTO_FETCH_NONE)) throw new Error('„Immer" loads by itself');
      if (!mayAutoFetch(5 * MB, 20 * MB) || mayAutoFetch(50 * MB, 20 * MB)) throw new Error('„Ab Größe" 20 MB does not split at 20 MB');
      const own = loadAutoFetchLimit();
      if (!(own >= 0)) throw new Error(`the stored value ${own} does not read`);
    });
    await ctx.step('transfer', async () => {
      const rate = getTransferRateLimit();
      if (rate !== null && !(rate > 0)) throw new Error(`the speed cap reads ${rate}`);
      const kreis = getTransferPriority('kreis');
      if (!['sofort', 'normal', 'hintergrund'].includes(kreis)) throw new Error(`the Kreis priority reads ${kreis}`);
      const cloud = getTransferPriority('cloud');
      if (!['sofort', 'normal', 'hintergrund'].includes(cloud)) throw new Error(`the Wolke priority reads ${cloud}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.appPage.groupGeneral', 'settings.appPage.opensWith', 'settings.appPage.groupTiles',
        'settings.appPage.groupWeather', 'settings.appPage.weatherValues', 'settings.storageLimit.groupTitle',
        'settings.storageBreakdownTitle', 'settings.storageTargetThisDevice', 'settings.storageLimit.filesMedia',
        'settings.storageLimit.smallData', 'settings.storageLimit.maxSpace', 'settings.autoFetch.askTitle',
        'settings.transfer.groupTitle', 'settings.transfer.speedLabel', 'settings.transfer.cloudUpDown',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
