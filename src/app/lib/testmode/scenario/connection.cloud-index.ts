import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { detectFolderMode, resolveFolderMode, topFolderBookmarkMode, type CloudFolderMode } from '@/app/lib/cloud-folder-mode';
import { CLOUD_INDEX_KINDS, readRecords, readRecord } from '@/app/lib/cloud-index-sync';

/**
 * 3764 (card 10.29): the cloud index and the folder control on this device's
 * core (cards module) — in this device's own bundle. The folder view guess
 * (60 % of the file types), the effective mode of a folder without a choice,
 * the top folder's bookmark mode, and the seven index pots read as lists with
 * one record per id. Read-only: nothing of the person's is written (a folder's
 * deletion note would be final).
 */
export default scenarioOf({
  id: 'connection.cloud-index',
  texts: {
    title: 'Wolke: Ordner und Index im Kern',
    steps: {
      guess: 'Ansicht aus den Dateiarten geraten',
      resolve: 'Ordner ohne Wahl zeigt die geratene Ansicht, die Wolke selbst eine Liste',
      bookmark: 'Lesezeichen-Modus des Top-Ordners',
      index: 'Wolke-Index liest sich als Liste',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const files = (n: number, mime: string) => Array.from({ length: n }, () => mime);
    await ctx.step('guess', async () => {
      const cases: Array<[string[], CloudFolderMode]> = [
        [[], 'list'],
        [[...files(3, 'image/jpeg'), ...files(2, 'text/plain')], 'gallery'],
        [[...files(2, 'IMAGE/PNG'), ...files(3, 'application/pdf')], 'list'],
        [[...files(3, 'video/mp4'), 'image/jpeg', 'text/plain'], 'video-gallery'],
      ];
      for (const [mimes, want] of cases) {
        const got = detectFolderMode(mimes);
        if (got !== want) throw new Error(`${mimes.length} files (${[...new Set(mimes)].join(', ') || 'none'}) give ${got}, not ${want}`);
      }
    });
    await ctx.step('resolve', async () => {
      const mimes = [...files(4, 'image/webp'), 'text/plain'];
      const root = resolveFolderMode(null, mimes);
      if (root !== 'list') throw new Error(`the cloud root shows ${root}, it always shows a list`);
      // A folder nobody chose a view for (a made-up id: nothing is stored for it).
      const got = resolveFolderMode(`testlauf-${newNonce()}`, mimes);
      if (got !== 'gallery') throw new Error(`a folder without a choice shows ${got}, its files say gallery`);
    });
    await ctx.step('bookmark', async () => {
      const tops = [{ id: 'testlauf-a', bookmark_mode: true }, { id: 'testlauf-b' }];
      if (!topFolderBookmarkMode(tops, 'testlauf-a')) throw new Error('a top folder in bookmark mode is not read as such');
      if (topFolderBookmarkMode(tops, 'testlauf-b')) throw new Error('a plain top folder reads as bookmark mode');
      if (topFolderBookmarkMode(tops, null)) throw new Error('the cloud root reads as bookmark mode');
    });
    await ctx.step('index', async () => {
      for (const kind of CLOUD_INDEX_KINDS) {
        const records = readRecords(kind);
        if (!Array.isArray(records)) throw new Error(`the ${kind} pot does not read as a list`);
        const ids = records.map((r) => r.id);
        if (ids.some((id) => typeof id !== 'string' || !id)) throw new Error(`the ${kind} pot holds a record without id`);
        if (new Set(ids).size !== ids.length) throw new Error(`the ${kind} pot holds an id twice`);
        const first = records[0];
        if (first && readRecord(kind, first.id)?.id !== first.id) throw new Error(`a ${kind} record is not found by its id`);
      }
    });
  },
});
