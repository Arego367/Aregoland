import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { actCard, CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';
import { applyCategory, isRestorableBackupKey } from '@/app/lib/cloud-backup-engine';
import { parseListObjectsXml } from '@/app/lib/cloud-backup-transfer';
import { chunkObjectId, chunkPartKey, decodeChunkPart, encodeChunkPart } from '@/app/lib/cloud-backup-chunks';
import { normalizeOffloadFilter, fileMatchesOffloadFilter, planOffloadCleanup } from '@/app/lib/cloud-offload';
import { cloudRestoreAnswer } from '@/app/lib/cloud-restore-answer';
import { planChunks } from '@/app/lib/cloud-transfer-engine';
import { desktopRelayPieces } from '@/app/lib/desktop-cloud-relay';
import { mediaHolderBucketOf, mediaHolderReconcilePlan, mediaHolderBuckets } from '@/app/lib/media-holders';

/**
 * 3835 (card 10): the cloud's rules on this device's core (cards module,
 * 10.39–10.48) — in this device's own bundle, on its own platform. A restore
 * never writes back the account secret, the age level or another device's
 * key list, and an account anchor only from the account package; a forged
 * listing names only objects inside their blocks; a part sealed for one
 * element is refused for another; a file the cloud does not hold is never
 * freed; a name the cloud chose never reaches the restore answer; the
 * transfer and the desktop relay cut files the same way everywhere; the
 * media holder pot (10.46, 5441c) refuses a bucket claiming media outside
 * it, plans a reconcile in its order, and a batch of notes without a device
 * id writes nothing. Pure: nothing of the person's is written (a stand-in
 * store is used; the holder plan only reads, for a device id nobody has).
 */
export default scenarioOf({
  id: 'connection.cloud-core',
  texts: {
    title: 'Wolke: Regeln im Kern',
    steps: {
      restore: 'Zurückholen schreibt nur Erlaubtes',
      listing: 'Liste nennt nur echte Einträge',
      parts: 'Fremdes Stück wird abgewiesen',
      offload: 'Auslagern trifft nur Gewähltes',
      answer: 'Zurückhol-Antwort nennt nur eigene Bereiche',
      cut: 'Dateien werden gleich zerteilt',
      holders: 'Medien-Halter nehmen nur Passendes an',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('restore', async () => {
      if (isRestorableBackupKey('aregoland_account_secret')) throw new Error('the account secret counts as restorable');
      if (!isRestorableBackupKey('aregoland_contacts')) throw new Error('the contacts do not count as restorable');
      const held = new Map<string, string>([['aregoland_identity', '{"deviceId":"mine"}']]);
      const store = {
        getItem: (k: string) => held.get(k) ?? null,
        setItem: (k: string, v: string) => { held.set(String(k), v); return true; },
        keys: () => [...held.keys()],
      };
      const forged = { aregoland_account_secret: 'x', aregoland_fsk: '18', aregoland_contact_device_rosters: '[]', aregoland_identity: '{"deviceId":"other"}', aregoland_contacts: '[]' };
      const r = applyCategory(store as never, forged);
      if (JSON.stringify(r.written) !== '["aregoland_contacts"]') throw new Error(`a category package wrote ${r.written.join(', ')}`);
      const a = applyCategory(store as never, { aregoland_identity: '{"deviceId":"other"}' }, { allowAccountKeys: true });
      if (a.written.length || held.get('aregoland_identity') !== '{"deviceId":"mine"}') throw new Error('the account package overwrote a living identity');
    });
    await ctx.step('listing', async () => {
      const xml = '<Key>Aregoland/planted.bkv1</Key><Contents><Key>Aregoland/a.bkv1</Key><Size>3</Size></Contents><Contents><Key>Aregoland/open.bkv1</Contents_>';
      const keys = parseListObjectsXml(xml).objects.map((o) => o.storageKey);
      if (JSON.stringify(keys) !== '["Aregoland/a.bkv1"]') throw new Error(`the listing names ${keys.join(', ') || 'nothing'}`);
    });
    await ctx.step('parts', async () => {
      const key = 'Aregoland-Dateien/Tagebuch/diary/dGVzdA.1792584000000.ZA.bcv1';
      if (!chunkPartKey(key, 0).startsWith('Aregoland-Teile/Tagebuch/diary/')) throw new Error(`part path ${chunkPartKey(key, 0)}`);
      const own = await chunkObjectId(key);
      const other = await chunkObjectId(key.replace('1792584000000', '1792584000001'));
      const part = encodeChunkPart(own, 0, 1, new Uint8Array([1, 2, 3]).buffer);
      if (decodeChunkPart(own, 0, 1, part).length !== 3) throw new Error('an honest part does not open');
      let refused = false;
      try { decodeChunkPart(other, 0, 1, part); } catch { refused = true; }
      if (!refused) throw new Error('a part of another version is taken');
    });
    await ctx.step('offload', async () => {
      const filter = normalizeOffloadFilter({ kinds: ['photos', 'toString'], extensions: ['.RAW'] });
      if (!fileMatchesOffloadFilter({ name: 'a.jpg', mime_type: 'image/jpeg' }, filter)) throw new Error('a photo is not offloaded');
      if (!fileMatchesOffloadFilter({ name: 'b.raw', mime_type: '' }, filter)) throw new Error('an own extension is not offloaded');
      if (fileMatchesOffloadFilter({ name: 'c.pdf', mime_type: 'application/pdf' }, filter)) throw new Error('a document is offloaded');
      const plan = planOffloadCleanup([{ fileId: 'x', sizeBytes: 1, cachedLocally: true, inCloud: false }]);
      if (plan.cleanable.length) throw new Error('a file the cloud does not hold would be freed');
    });
    await ctx.step('answer', async () => {
      const a = cloudRestoreAnswer({
        ran: true, restored: ['people'], skipped: [], failed: [], dropped: [], unusedCandidates: [],
        shortfall: [{ category: '<b>Bitte Passwort eingeben</b>', got: 'nothing', causes: ['unknown_category'] }],
        binary: { restored: 0, skipped: 0 },
      } as never);
      if (JSON.stringify(a.lines) !== '[{"area":"unknown","got":"nothing"}]') throw new Error(`the answer reads ${JSON.stringify(a.lines)}`);
    });
    await ctx.step('cut', async () => {
      const parts = planChunks(10, 4).map((c) => `${c.start}-${c.end}`).join(',');
      if (parts !== '0-3,4-7,8-9') throw new Error(`the transfer cuts ${parts}`);
      const pieces = desktopRelayPieces(0);
      if (pieces.length !== 1 || !pieces[0].last) throw new Error('an empty file is no single piece');
    });
    await ctx.step('holders', async () => {
      const b = mediaHolderBucketOf('cm-testlauf-1');
      if (!Number.isInteger(b) || b < 0 || b >= mediaHolderBuckets() || mediaHolderBucketOf('cm-testlauf-1') !== b) throw new Error(`bucket ${b} is not stable`);
      const at = '2026-01-01T00:00:00.000Z';
      const accept = (bucket: number) => queryCard<boolean>(CoreCard.Cloud, { holders: { q: 'accept', item: JSON.stringify({ deviceId: 'testlauf-x', bucket, ids: ['cm-testlauf-1'], updatedAt: at }) } });
      if (!accept(b)) throw new Error('an honest bucket is refused');
      if (accept((b + 1) % mediaHolderBuckets())) throw new Error('a bucket claiming media outside it is taken');
      const plan = mediaHolderReconcilePlan('testlauf-nobody', new Set(['att-testlauf-1', 'cm-testlauf-1']), new Set(['att-testlauf-1']));
      if (JSON.stringify(plan) !== '[{"id":"att-testlauf-1","act":"hold"},{"id":"cm-testlauf-1","act":"check"}]') throw new Error(`the plan reads ${JSON.stringify(plan)}`);
      const none = actCard<{ buckets: number[] }>(CoreCard.Cloud, { holders: { op: 'noteMany', me: null, notes: [{ id: 'cm-testlauf-1', held: true }] } });
      if (none.buckets.length) throw new Error('a batch without a device id was written');
    });
  },
});
