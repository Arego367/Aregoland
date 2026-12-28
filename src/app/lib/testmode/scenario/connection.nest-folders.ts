import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { folderLevel } from '@/app/lib/nest/folder-tree';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';

/**
 * 4237g (card 10 10.61): the Nest's Dokumente page shows synced folders as
 * folders and files. `level`: one level of a made-up list holds exactly what
 * lies there (a sibling „Schule Emma" never leaks into „Schule"). `nest`: on a
 * device with a Nest entered, every folder the Nest lists answers with its
 * entries, and its top level accounts for every one of them. No Nest: only
 * `level`.
 */
export default scenarioOf({
  id: 'connection.nest-folders',
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('level', async () => {
      const e = (path: string) => ({ path, hash: 'a'.repeat(64), size: 1, mtime: 1 });
      const list = [e('a.pdf'), e('Schule/z.pdf'), e('Schule Emma/b.pdf'), e('Schule Emma/2026/c.pdf')];
      const top = folderLevel(list, []);
      if (top.files.length !== 1 || top.dirs.map((d) => `${d.name}:${d.count}`).join('|') !== 'Schule:1|Schule Emma:2') {
        throw new Error(`oberste Ebene falsch: ${JSON.stringify(top)}`);
      }
      const school = folderLevel(list, ['Schule']);
      if (school.files.map((f) => f.path).join('|') !== 'Schule/z.pdf' || school.dirs.length) {
        throw new Error(`„Schule" zeigt fremdes: ${JSON.stringify(school)}`);
      }
    });
    const t = getNestByteTransport();
    const endpoints = t.getEndpoints();
    if (!endpoints.length) return;
    await ctx.step('nest', async () => {
      for (const ep of endpoints) {
        const folders = await t.folderList(ep.url);
        if (!folders) continue; // this Nest is not reachable now — not this scenario's finding
        for (const f of folders) {
          const entries = await t.folderEntries(ep.url, f.id);
          if (!entries) throw new Error(`Ordner ${f.id} gelistet, aber ohne Einträge (${ep.url})`);
          const top = folderLevel(entries, []);
          const shown = top.files.length + top.dirs.reduce((n, d) => n + d.count, 0);
          if (shown !== entries.length) throw new Error(`Ordner ${f.id}: ${shown} von ${entries.length} Dateien gezeigt`);
        }
      }
    });
  },
});
