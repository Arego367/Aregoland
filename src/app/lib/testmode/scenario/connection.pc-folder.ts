import { acceptedFolderProviders } from '@/app/lib/cloud-api';
import { getRootFolder } from '@/app/lib/tauri-bridge';
import { isDesktopShell } from '@/app/lib/desktop-updater';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 3202br (10.4): „Eigener PC" is offered only in the desktop shell, and there
 * the PC's cloud folder is read without any dialog (3202ax: the start opened
 * „Wolke-Ordner wählen" by itself).
 */
export default scenarioOf({
  id: 'connection.pc-folder',
  texts: {
    title: 'Wolke-Ordner auf dem PC',
    steps: {
      offer: '„Eigener PC“ nur in der Desktop-App',
      root: 'Ordner gelesen ohne Nachfrage',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const desktop = isDesktopShell();
    await ctx.step('offer', async () => {
      const offered = acceptedFolderProviders().includes('aregoland-desktop');
      if (offered !== desktop) throw new Error(desktop ? '„Eigener PC" fehlt in der Desktop-App' : '„Eigener PC" angeboten, obwohl keine Desktop-App');
    });
    await ctx.step('root', async () => {
      const root = await getRootFolder();
      if (!desktop && root !== null) throw new Error('Wolke-Ordner außerhalb der Desktop-App');
      if (root !== null && typeof root !== 'string') throw new Error('Wolke-Ordner ist kein Pfad');
    });
  },
});
