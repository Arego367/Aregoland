import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { getSpaceAttachmentFolder, setSpaceAttachmentFolder, spaceHasAttachmentStorage } from '@/app/lib/space-attachment-transfer';
import { getSpaceFolderName } from '@/app/lib/space-cloud-api';
import { whenCards } from '@/app/lib/core/app-core';
import { loadSpaces, saveSpaces } from '@/app/lib/spaces-domain';
import { SPACE_VERSIONS_KEY, SpaceVersionStore } from '@/app/lib/gossip';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5924c (card 6.34c): the house attachment storage as an admin reads it on
 * this device. Nothing is set or sent, a real device keeps its storage.
 * `name` — every house here with a set storage names its folder by the synced
 * folder index (or the neutral word), never by the folder's internal id, and
 * the index name holds for that house only; `missing` — a house this device
 * does not have has no storage, so no proof, picture or emoji can go;
 * `words` — the row's heading and the neutral word have their text;
 * `told` (5530mp) — in a made-up house a changed storage raises the house
 * version, the mark by which every member takes the new state.
 */
export default scenarioOf({
  id: 'house.attachment-storage',
  texts: {
    title: 'Anhang-Speicher des Hauses',
    steps: {
      name: 'Der Ordner heißt beim Namen, nie bei seiner Id',
      missing: 'Ein Haus ohne Speicher nimmt nichts an',
      words: 'Texte des Anhang-Speichers',
      told: 'Ein geänderter Speicher geht gleich an alle im Haus',
    },
  },
  timeoutMs: 20_000,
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
    await ctx.step('told', async () => {
      const me = getTestBridge().identity.deviceId;
      const id = `testlauf-speicher-${newNonce()}`;
      const version = () => SpaceVersionStore.get(id)?.version ?? 0;
      try {
        layMadeUpHouse({ id, me, role: 'admin', channels: [] });
        saveSpaces(loadSpaces().map((s) => (s.id === id ? { ...s, attachmentCloudFolder: { folderId: 'testlauf-ordner', providers: [{ position: 0, provider: 'custom-s3' }] } } : s)));
        const before = version();
        if (!(await setSpaceAttachmentFolder(me, id, null))) throw new Error('der Speicher ließ sich nicht lösen');
        if (getSpaceAttachmentFolder(id)) throw new Error('der gelöste Speicher steht noch im Haus');
        if (version() <= before) throw new Error('die Mitglieder erfahren nichts vom geänderten Speicher');
      } finally {
        dropMadeUpHouse(id);
        const versions = JSON.parse(readLocal(SPACE_VERSIONS_KEY) ?? '{}') as Record<string, unknown>;
        delete versions[id];
        writeLocal(SPACE_VERSIONS_KEY, JSON.stringify(versions));
      }
    });
  },
});
