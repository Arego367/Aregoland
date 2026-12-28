import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { SYNC_HISTORY_KEY } from '@/app/lib/sync-engine';
import { readLocal } from '@/app/lib/local-store';
import { appCoreStarted, CoreCard, queryCard } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4928u (0.134.8 part 4a, 4928c): the sync engine's change history on this
 * device's core — card 4's part `sync` over `transport::sync::history`, the
 * same rows every own change and every sibling's answer records into. Read
 * only: nothing is recorded, nothing is written, the device's own history
 * stays as it was. The part answers with a horizon at or below the sequence;
 * a request from before the horizon gets the full state, one from after the
 * newest sequence an empty delta; a made-up entry's change time is the
 * history's upper bound (not later than the newest sequence, never 0); the
 * stored text, where there is one, is what the core holds or an earlier
 * stand of it (written a moment later, 3660), every row with its sequence;
 * a made-up sibling has no watermark.
 */
export default scenarioOf({
  id: 'connection.sync-history',
  texts: {
    title: 'Änderungs-Historie im Kern',
    steps: {
      horizon: 'Horizont und neueste Sequenz passen',
      delta: 'Nach der neuesten Sequenz kommt nichts',
      stored: 'Gespeicherte Historie passt zum Kern',
      peer: 'Unbekanntes Gerät hat keinen Merker',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    type Since = { seq: number; start: number; full: boolean; rows: unknown[] };
    const since = (q: Record<string, unknown>) => queryCard<Since>(CoreCard.Account, { sync: { q: 'historySince', ...q } });
    let head: Since = { seq: 0, start: 0, full: true, rows: [] };
    await ctx.step('horizon', async () => {
      head = since({ since: null });
      if (!head.full) throw new Error('a request „since never" did not get the full state');
      if (!Number.isFinite(head.seq) || !Number.isFinite(head.start)) throw new Error(`seq ${head.seq}, start ${head.start}`);
      if (head.start > head.seq) throw new Error(`the horizon ${head.start} lies after the newest sequence ${head.seq}`);
      if (!since({ since: head.start - 1 }).full) throw new Error('a request from before the horizon did not get the full state');
    });
    await ctx.step('delta', async () => {
      const after = since({ since: Number.MAX_SAFE_INTEGER });
      if (after.full) throw new Error('a request after the newest sequence got the full state');
      if (after.rows.length) throw new Error(`${after.rows.length} rows newer than the newest sequence`);
      const pot = `testlauf-${newNonce()}`;
      const at = queryCard<number[]>(CoreCard.Account, { sync: { q: 'changedAtMany', pot, ids: ['a', 'b'] } });
      if (at.length !== 2 || at[0] !== at[1]) throw new Error(`made-up entries got ${JSON.stringify(at)}`);
      if (!(at[0] > 0) || at[0] > Math.max(head.seq, Date.now()) + 60 * 60_000) throw new Error(`a made-up entry's change time ${at[0]} is no upper bound`);
    });
    await ctx.step('stored', async () => {
      const raw = readLocal(SYNC_HISTORY_KEY);
      if (raw === null) return; // nothing written yet on this device
      const h = JSON.parse(raw) as { seq?: unknown; start?: unknown; entries?: Record<string, { s?: unknown }> };
      if (typeof h.seq !== 'number' || typeof h.start !== 'number' || !h.entries) throw new Error('the stored history is no history');
      if (h.seq > since({ since: null }).seq) throw new Error(`the stored sequence ${h.seq} is ahead of the core's`);
      const bad = Object.values(h.entries).filter((r) => typeof r?.s !== 'number').length;
      if (bad) throw new Error(`${bad} stored rows without a sequence`);
      if (Object.keys(h.entries).length > 4000) throw new Error(`${Object.keys(h.entries).length} stored rows, past the cap`);
    });
    await ctx.step('peer', async () => {
      const seq = queryCard<unknown>(CoreCard.Account, { sync: { q: 'peerSeq', peer: `testlauf-${newNonce()}` } });
      if (seq !== null) throw new Error(`a made-up sibling has the watermark ${JSON.stringify(seq)}`);
    });
  },
});
