import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { getSpaceAttachmentFolder, spaceHasAttachmentStorage } from '@/app/lib/space-attachment-transfer';
import { getSpaceFolderName } from '@/app/lib/space-cloud-api';
import { whenCards } from '@/app/lib/core/app-core';
import { loadSpaces } from '@/app/lib/spaces-domain';

/**
 * 5924c (card 6.34c): the house attachment storage as an admin reads it on
 * this device. Nothing is set or sent, a real device keeps its storage.
 * `name` — every house here with a set storage names its folder by the synced
 * folder index (or the neutral word), never by the folder's internal id, and
 * the index name holds for that house only; `missing` — a house this device
 * does not have has no storage, so no proof, picture or emoji can go;
 * `words` — the row's heading and the neutral word have their text.
 */
export default scenarioOf({
  id: 'house.attachment-storage',
  texts: {
    title: 'Anhang-Speicher des Hauses',
    steps: {
      name: 'Der Ordner heißt beim Namen, nie bei seiner Id',
      missing: 'Ein Haus ohne Speicher nimmt nichts an',
      words: 'Texte des Anhang-Speichers',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const set = loadSpaces().filter((s) => !!getSpaceAttachmentFolder(s.id)?.folderId);
    await ctx.step('name', async () => {
      for (const s of set) {
        const folderId = getSpaceAttachmentFolder(s.id)?.folderId ?? '';
        const name = getSpaceFolderName(s.id, folderId);
        if (name !== null && (name === folderId || name.includes('scfolder-'))) throw new Error(`der Anhang-Speicher von ${s.name} zeigt eine Ordner-Id`);
        if (getSpaceFolderName('testlauf-fremdes-haus', folderId) !== null) throw new Error(`der Ordnername von ${s.name} gilt in einem anderen Haus`);
      }
      if (getSpaceFolderName('testlauf-fremdes-haus', 'scfolder-testlauf') !== null) throw new Error('ein unbekannter Ordner hat einen Namen');
    });
    await ctx.step('missing', async () => {
      if (spaceHasAttachmentStorage('testlauf-fremdes-haus')) throw new Error('ein Haus, das es hier nicht gibt, hat einen Anhang-Speicher');
      if (getSpaceAttachmentFolder('testlauf-fremdes-haus') !== null) throw new Error('ein Haus, das es hier nicht gibt, hat einen Anhang-Ordner');
    });
    await ctx.step('words', async () => {
      for (const key of ['hausSettings.attachmentStorage.label', 'hausSettings.attachmentStorage.unnamedFolder', 'spaces.houseStorageMissing']) {
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      if (/scfolder|[0-9a-f]{8}-/i.test(i18n.t('hausSettings.attachmentStorage.unnamedFolder'))) throw new Error('das neutrale Wort sieht aus wie eine Id');
    });
  },
});
