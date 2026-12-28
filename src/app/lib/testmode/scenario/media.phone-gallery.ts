import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { buildSendTargets } from '@/app/lib/send-targets';
import { handOffFilesToChat, takeHandedOffFiles } from '@/app/lib/chat-file-handoff';
import { isDeviceGalleryAvailable, listDeviceMedia, listSharedFiles } from '@/app/lib/native/device-gallery-bridge';

/**
 * 4317 (card 10 10.15a/10.15b): how a file reaches a chat from outside it.
 * `targets`: „An wen senden?" offers the chats first and a contact with a chat
 * once (made-up list). `handoff`: files handed to a chat are taken by that
 * chat exactly once, and by no other. In the Android app, read only:
 * `gallery` — the phone gallery answers a page with its access level, every
 * row a MediaStore item; `inbox` — the share inbox answers its list. Nothing
 * is sent, picked or removed.
 */
export default scenarioOf({
  id: 'media.phone-gallery',
  texts: {
    title: 'Handy-Galerie und Teilen',
    steps: {
      targets: '„An wen senden?“ ordnet',
      handoff: 'Datei geht an den gewählten Chat',
      gallery: 'Handy-Galerie antwortet',
      inbox: 'Teilen-Eingang antwortet',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('targets', async () => {
      const list = buildSendTargets(
        [{ id: 'tm-a', name: 'Testlauf A', avatarUrl: '', isGroup: false, roomId: 'r', sortKey: 1 },
          { id: 'tm-g', name: 'Testlauf Gruppe', avatarUrl: '', isGroup: true, roomId: 'g', sortKey: 2 }],
        [{ deviceId: 'tm-a', displayName: 'Testlauf A' }, { deviceId: 'tm-b', displayName: 'Testlauf B' }],
      );
      const names = list.map((t) => t.name).join(', ');
      if (names !== 'Testlauf Gruppe, Testlauf A, Testlauf B') throw new Error(`Reihenfolge: ${names}`);
    });
    await ctx.step('handoff', async () => {
      const file = new File(['testlauf'], 'testlauf.txt', { type: 'text/plain' });
      handOffFilesToChat('tm-chat', [file]);
      if (takeHandedOffFiles('tm-other').length !== 0) throw new Error('ein anderer Chat bekam die Datei');
      if (takeHandedOffFiles('tm-chat').length !== 1) throw new Error('der gewählte Chat bekam die Datei nicht');
      if (takeHandedOffFiles('tm-chat').length !== 0) throw new Error('die Datei ging zweimal');
    });
    if (!isDeviceGalleryAvailable()) return;
    await ctx.step('gallery', async () => {
      const page = await listDeviceMedia('', 5).catch((err) => {
        throw new Error(`Hülle ohne Handy-Galerie (älter als 4317?): ${String(err)}`);
      });
      if (!['none', 'partial', 'full'].includes(page.mode)) throw new Error(`Zugriff „${page.mode}"`);
      if (page.mode === 'none' && page.items.length > 0) throw new Error('ohne Zugriff kamen Fotos');
      const bad = page.items.find((i) => !i.uri.startsWith('content://media/'));
      if (bad) throw new Error(`fremde Adresse ${bad.uri}`);
    });
    await ctx.step('inbox', async () => {
      const list = await listSharedFiles();
      if (!Array.isArray(list)) throw new Error('keine Liste');
    });
  },
});
