import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { androidFolderCommand, isAndroidFolderShell } from '@/app/lib/nest/folder-shell-android';
import { isDesktopFolderShell } from '@/app/lib/nest/folder-shell-desktop';

/**
 * 4237 (card 10 10.61): the folder hands of the Windows/Linux shell and —
 * 4239 — of the Android app (the same commands as plugin commands, roots are
 * the tree URIs of the system's folder picker). The shell knows folder sync
 * (`folder_roots`), it refuses a folder the person did not pick in its own
 * picker (the guard: the page cannot reach the disk), and every folder that IS
 * picked lists and measures. Picking needs a person, so on a device without a
 * picked folder only the first two run. Elsewhere (the browser) green.
 */
export default scenarioOf({
  id: 'connection.folder-hands',
  timeoutMs: 60_000,
  async run(ctx) {
    const android = isAndroidFolderShell();
    if (!android && !isDesktopFolderShell()) return;
    const { invoke: hostInvoke } = await import('@tauri-apps/api/core');
    const invoke = android ? androidFolderCommand : hostInvoke;
    let roots: string[] = [];
    await ctx.step('known', async () => {
      roots = await invoke<string[]>('folder_roots').catch((err) => {
        throw new Error(`Hülle ohne Ordner-Abgleich (älter als ${android ? '4239' : '4237'}?): ${String(err)}`);
      });
    });
    await ctx.step('guard', async () => {
      const foreign = android
        ? 'content://com.android.externalstorage.documents/tree/primary%3AAndroid'
        : navigator.userAgent.includes('Windows') ? 'C:\\Windows' : '/etc';
      const got = await invoke('folder_list', { root: foreign }).then(() => 'gelistet', (err) => String(err));
      if (!got.includes('root_not_picked')) throw new Error(`nicht gewählter Ordner ${foreign}: ${got}`);
    });
    await ctx.step('picked', async () => {
      for (const root of roots) {
        await invoke('folder_list', { root });
        await invoke('folder_stamp', { root });
        const free = await invoke<number | null>('folder_free_space', { root });
        if (!(typeof free === 'number' && free > 0)) throw new Error(`kein freier Platz gemessen für ${root}: ${String(free)}`);
      }
    });
  },
});
