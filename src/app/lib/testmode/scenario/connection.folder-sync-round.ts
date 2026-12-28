import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { forgetFolderState, newFolderId, syncFolderOnce, type FolderShell, type SyncedFolder } from '@/app/lib/nest/folder-sync';
import { CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';

/**
 * 4236 (card 10 10.61, 10.13): the folder sync itself. `plan`: this device's
 * own core answers the CEO's rules (4225af) — under „Nur im Nest" a local copy
 * goes only after the Nest's proof, a file missing here deletes nothing; under
 * „Behalten" a file deleted here leaves the Nest's list. `round`: on a device
 * with a Nest entered, a real round against it with a folder in memory (no
 * file of this device is touched): a file goes up into the Nest's area
 * `folders` and is listed, deleted here it leaves the list. `drop`: the test
 * folder leaves the Nest and its state this device. No Nest, or a Nest not
 * reachable now: only `plan`.
 */
export default scenarioOf({
  id: 'connection.folder-sync-round',
  texts: {
    title: 'Ordner-Abgleich mit dem Nest',
    steps: {
      plan: 'Regeln des Abgleichs prüfen',
      round: 'Datei hoch und wieder weg',
      drop: 'Test-Ordner aus dem Nest entfernen',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    await ctx.step('plan', async () => {
      await whenCards();
      const h = (c: string) => c.repeat(64);
      const plan = (input: unknown) => JSON.parse(queryCard<string>(CoreCard.Cloud, { folderSync: { q: 'plan', input: JSON.stringify(input) } })) as Record<string, unknown[]>;
      const f = (path: string, hash: string) => ({ path, hash, size: 1, mtime: 1 });
      const unproved = plan({ mode: 'nestOnly', local: [f('v.mp4', h('a'))], nest: [f('v.mp4', h('a'))], state: [], proved: [] });
      if (unproved.dropLocal.length) throw new Error(`Kopie ging ohne Beweis des Nests: ${JSON.stringify(unproved)}`);
      const proved = plan({ mode: 'nestOnly', local: [f('v.mp4', h('a'))], nest: [f('v.mp4', h('a'))], state: [], proved: [h('a')] });
      if (proved.dropLocal.join('|') !== 'v.mp4') throw new Error(`Kopie blieb trotz Beweis: ${JSON.stringify(proved)}`);
      const missing = plan({ mode: 'nestOnly', local: [], nest: [f('v.mp4', h('a'))], state: [f('v.mp4', h('a'))], proved: [] });
      if (missing.deleteNest.length || missing.download.length) throw new Error(`„Nur im Nest" löschte oder holte: ${JSON.stringify(missing)}`);
      const kept = plan({ mode: 'keep', local: [], nest: [f('a.txt', h('b'))], state: [f('a.txt', h('b'))], proved: [] });
      if (kept.deleteNest.join('|') !== 'a.txt') throw new Error(`„Behalten" spiegelte das Löschen nicht: ${JSON.stringify(kept)}`);
    });
    const t = getNestByteTransport();
    const ep = t.getEndpoints()[0];
    if (!ep) return;
    const files = new Map<string, { blob: Blob; mtime: number }>();
    let clock = Date.now();
    const shell: FolderShell = {
      async list() { return [...files].map(([path, x]) => ({ path, size: x.blob.size, mtime: x.mtime })); },
      async read(_root, path) { const x = files.get(path); if (!x) throw new Error('gone'); return x.blob; },
      async write(_root, path, blob) { files.set(path, { blob, mtime: ++clock }); },
      async remove(_root, path) { files.delete(path); },
      async freeSpace() { return 1e9; },
      async pick() { return null; },
    };
    const folder: SyncedFolder = { id: newFolderId(), name: '[Testlauf] Ordner-Abgleich', root: 'testmode://memory', mode: 'keep', on: true, nestUrl: ep.url };
    try {
      const reached = await ctx.step('round', async () => {
        files.set('Testlauf.txt', { blob: new Blob([`Testlauf ${folder.id} ${clock}`]), mtime: ++clock });
        const up = await syncFolderOnce(folder, shell, 'Testlauf');
        if (up.unreachable) return false; // this Nest is not reachable now — not this scenario's finding
        if (!up.ok || up.uploaded !== 1) throw new Error(`hochladen: ${JSON.stringify(up)}`);
        const listed = await t.folderEntries(ep.url, folder.id);
        if (listed?.map((e) => e.path).join('|') !== 'Testlauf.txt') throw new Error(`Nest listet: ${JSON.stringify(listed)}`);
        files.delete('Testlauf.txt');
        const gone = await syncFolderOnce(folder, shell, 'Testlauf');
        if (!gone.ok || gone.deletedInNest !== 1) throw new Error(`hier gelöscht, im Nest: ${JSON.stringify(gone)}`);
        const after = await t.folderEntries(ep.url, folder.id);
        if (!after || after.length) throw new Error(`Nest listet nach dem Löschen: ${JSON.stringify(after)}`);
        return true;
      });
      if (reached) {
        await ctx.step('drop', async () => {
          if (!(await t.folderDrop(ep.url, folder.id))) throw new Error('Der Test-Ordner ließ sich im Nest nicht entfernen');
        });
      }
    } finally {
      forgetFolderState(folder.id);
    }
  },
});
