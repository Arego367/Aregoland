/**
 * House cloud, slice f (N2, 4015f; card 6 part 8f): the bound vault on the
 * device, written by the web app's own functions in `space-download-vault.ts`
 * (1081b, 1215a/c, 2945) — every call over a small IndexedDB stand-in, with the
 * vault's rows before and after (the `blob` of a row as its size in bytes), the
 * "lay here" list in `localStorage` before and after (`aregoland_space_download_kept_v1`),
 * the device the call ran as and its answer.
 *
 * Covered: the keys (`<space>/<entry>`, `…#<n>`), a whole entry put (own,
 * foreign, over the limit, over a chunked one of the same entry), a chunked one
 * begun (fresh, the same version again = go on, another version = start over,
 * foreign, over the limit), pieces put / read / dropped (own, foreign, absent),
 * marked unfinished, finished, read back with and without the version it must
 * match (keyId, contentHash), listed (one house, all, unfinished and pieces
 * left out, newest first), the entry ids of a house (pieces and unfinished
 * included), dropped, the own vault cleared (pieces not counted), a house's
 * rows dropped (only the own) and the list read in its odd forms (garbage,
 * no array, rows without owner or key, extra members, 500 rows and more).
 *
 * Since 4015f these functions are adapters over the core
 * (`core/src/cards/house/download_vault.rs`); IndexedDB stays the web's.
 * Writing this file then runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_house_download_vault.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

interface Row { key: string; [k: string]: unknown }

/** The stand-in the vault smoke uses: put/get/delete, key ranges, owner indexes, abort. */
function makeVaultDb(rows: Map<string, Row>) {
  const cursorReq = (hits: Row[]) => {
    const req: Record<string, unknown> = {};
    let i = 0;
    const step = () => queueMicrotask(() => {
      if (i >= hits.length) { req.result = null; (req.onsuccess as (() => void) | undefined)?.(); return; }
      const row = hits[i++];
      req.result = { value: row, key: row.key, primaryKey: row.key, continue: step, delete: () => rows.delete(row.key) };
      (req.onsuccess as (() => void) | undefined)?.();
    });
    step();
    return req;
  };
  const inRange = (key: string, range: unknown) => {
    const r = range as { lower?: string; upper?: string; only?: unknown } | string;
    if (r && typeof r === 'object' && 'lower' in r) return key >= r.lower! && key <= r.upper!;
    return key === (r && typeof r === 'object' && 'only' in r ? r.only : r);
  };
  const objectStore = {
    put: (v: Row) => { rows.set(v.key, v); return {}; },
    get: (k: string) => { const r: Record<string, unknown> = {}; queueMicrotask(() => { r.result = rows.get(k); (r.onsuccess as (() => void) | undefined)?.(); }); return r; },
    delete: (k: unknown) => { for (const key of [...rows.keys()]) if (inRange(key, k)) rows.delete(key); return {}; },
    openCursor: (range: unknown) => cursorReq([...rows.values()].filter((r) => inRange(r.key, range)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))),
    indexNames: { contains: () => false },
    createIndex: () => {},
    index: (name: string) => {
      const open = (range: { only: unknown }) => {
        const want = range.only as string | [string, string];
        return cursorReq([...rows.values()].filter((r) => (name === 'owner' ? r.ownerDeviceId === want : r.ownerDeviceId === want[0] && r.spaceId === want[1])));
      };
      return { openCursor: open, openKeyCursor: open };
    },
  };
  return {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => objectStore,
          transaction: () => {
            let aborted = false;
            const tx: Record<string, unknown> = {
              objectStore: () => objectStore,
              abort: () => { aborted = true; queueMicrotask(() => (tx.onabort as (() => void) | undefined)?.()); },
            };
            setTimeout(() => { if (!aborted) (tx.oncomplete as (() => void) | undefined)?.(); }, 0);
            return tx;
          },
          close() {},
        };
        (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };
}

export async function build() {
  const env = installEnv('house-download-vault-4015f');
  const g = globalThis as Record<string, unknown>;
  const saved = { indexedDB: g.indexedDB, IDBKeyRange: g.IDBKeyRange, Date: g.Date };
  // `storedAt` is `new Date().toISOString()`: every call runs one second after the one before.
  const RealDate = Date;
  let now = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(now); }
    static now() { return now; }
  };
  const rows = new Map<string, Row>();
  g.indexedDB = makeVaultDb(rows);
  g.IDBKeyRange = { only: (v: unknown) => ({ only: v }), bound: (lower: unknown, upper: unknown) => ({ lower, upper }) };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const v = await import('../../../src/app/lib/space-download-vault');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;
    const KEPT = 'aregoland_space_download_kept_v1';
    const LIMIT = 'aregoland.storage.limit.v1';

    const person = async () => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), pub: id.publicKeyJwk, priv: id.privateKeyJwk! };
    };
    const A = await person();
    const B = await person();
    let who: string | null = null;
    const actAs = (p: { deviceId: string; pub: JsonWebKey; priv: JsonWebKey } | null) => {
      ls.removeItem('aregoland_identity');
      who = p?.deviceId ?? null;
      if (p) ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.pub, privateKeyJwk: p.priv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
    };

    // In the store's own order (insertion; a put over a row keeps its place) — the
    // owner indexes walk it so, and the list's sort keeps it for equal times.
    const dump = () => [...rows.values()].map((r) => (r.blob instanceof Blob ? { ...r, blob: r.blob.size } : { ...r }));
    const cases: Array<Record<string, unknown>> = [];
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        const out = await run();
        if (out instanceof Blob) return J({ blob: out.size });
        if (out instanceof Set) return J([...out].sort((a, b) => a - b));
        return J(out);
      } catch (e) {
        const full = e as { reason?: string; capacityBytes?: number };
        const extra = full.reason ? ` ${JSON.stringify({ reason: full.reason, capacityBytes: full.capacityBytes })}` : '';
        return `throws ${(e as Error).name}: ${(e as Error).message}${extra}`;
      }
    };
    const call = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      now += 1000;
      const before = { rows: dump(), kept: ls.getItem(KEPT), limit: ls.getItem(LIMIT) };
      const ret = await answer(run);
      cases.push({
        name, fn, owner: who, now: new RealDate(now).toISOString(),
        args: Object.fromEntries(Object.entries(args).filter(([, x]) => x !== undefined).map(([k, x]) => [k, JSON.stringify(x)])),
        rowsBefore: before.rows, keptBefore: before.kept, limit: before.limit,
        ret, rowsAfter: dump(), keptAfter: ls.getItem(KEPT),
      });
    };
    const fresh = () => { rows.clear(); ls.removeItem(KEPT); ls.removeItem(LIMIT); };
    const S = 'space-4015-vault';
    const S2 = 'space-4015-nebenan';
    const cipher = (n: number) => new Blob([new Uint8Array(n).fill(7)]);
    const whole = (entryId: string, over: Record<string, unknown> = {}) => ({
      spaceId: S, entryId, keyId: 'k1', contentHash: 'aa'.repeat(32), fileName: 'spiel.bin', mimeType: 'application/octet-stream', sizeBytes: 40, ...over,
    });
    const chunked = (entryId: string, over: Record<string, unknown> = {}) => ({
      spaceId: S, entryId, chunkBytes: 8, chunkCount: 3, cipherBytes: 260, keyId: 'k1', contentHash: 'bb'.repeat(32), fileName: 'film.mp4', mimeType: 'video/mp4', sizeBytes: 20, ...over,
    });
    const put = (name: string, args: ReturnType<typeof whole>, bytes = 68) =>
      call(name, 'putVaultEntry', { ...args, cipher: { blob: bytes } }, () => v.putVaultEntry({ ...args, cipher: cipher(bytes) }));
    const begin = (name: string, args: ReturnType<typeof chunked>) => call(name, 'beginVaultChunks', args, () => v.beginVaultChunks(args));
    const putChunk = (name: string, space: string, entryId: string, index: number, bytes = 88) =>
      call(name, 'putVaultChunk', { spaceId: space, entryId, index, frame: { blob: bytes } }, () => v.putVaultChunk(space, entryId, index, cipher(bytes)));
    const two = (fn: string, run: (s: string, e: string) => unknown) => (name: string, space: string, entryId: string) => call(name, fn, { spaceId: space, entryId }, () => run(space, entryId));
    const finish = two('finishVaultChunks', v.finishVaultChunks);
    const pending = two('markVaultEntryPending', v.markVaultEntryPending);
    const has = two('hasVaultEntry', v.hasVaultEntry);
    const drop = two('dropVaultEntry', v.dropVaultEntry);
    const kept = two('wasKeptOnDevice', v.wasKeptOnDevice);
    const indexes = two('listVaultChunkIndexes', v.listVaultChunkIndexes);
    const info = (name: string, space: string, entryId: string, expect?: Record<string, unknown>) =>
      call(name, 'getVaultEntryInfo', { spaceId: space, entryId, expect }, () => v.getVaultEntryInfo(space, entryId, expect as never));
    const cipherOf = (name: string, space: string, entryId: string, expect?: Record<string, unknown>) =>
      call(name, 'getVaultCipher', { spaceId: space, entryId, expect }, () => v.getVaultCipher(space, entryId, expect as never));
    const chunk = (name: string, space: string, entryId: string, index: number) =>
      call(name, 'getVaultChunk', { spaceId: space, entryId, index }, () => v.getVaultChunk(space, entryId, index));
    const dropChunk = (name: string, space: string, entryId: string, index: number) =>
      call(name, 'dropVaultChunk', { spaceId: space, entryId, index }, () => v.dropVaultChunk(space, entryId, index));
    const list = (name: string, space?: string) => call(name, 'listVaultEntries', { spaceId: space }, () => v.listVaultEntries(space));
    const ids = (name: string, space: string) => call(name, 'listVaultEntryIds', { spaceId: space }, () => v.listVaultEntryIds(space));
    const clear = (name: string) => call(name, 'clearOwnVault', {}, () => v.clearOwnVault());
    const dropSpace = (name: string, space: string) => call(name, 'dropVaultEntriesForSpace', { spaceId: space }, () => v.dropVaultEntriesForSpace(space));

    // ── the keys ──
    for (const [s, e, i] of [[S, 'e1', 0], ['', '', 3], ['a/b', 'c#d', -1], ['ä', 'ü', 1.5], [S, 'e1', 4294967296]] as Array<[string, string, number]>) {
      await call(`key ${s}/${e}`, 'vaultKey', { spaceId: s, entryId: e }, () => v.vaultKey(s, e));
      await call(`chunk key ${s}/${e}#${i}`, 'vaultChunkKey', { spaceId: s, entryId: e, index: i }, () => v.vaultChunkKey(s, e, i));
    }

    for (const [s2, e2] of [['__proto__', 'constructor'], [' ', '\u0000'], ['x'.repeat(300), 'y']]) {
      await call(`key ${s2.slice(0, 9)}/${e2}`, 'vaultKey', { spaceId: s2, entryId: e2 }, () => v.vaultKey(s2, e2));
    }

    // ── nobody at the device ──
    fresh(); actAs(null);
    await put('nobody: put does nothing', whole('e1'));
    await begin('nobody: begin does nothing', chunked('e2'));
    await has('nobody: has nothing', S, 'e1');
    await list('nobody: lists nothing');
    await kept('nobody: nothing kept', S, 'e1');
    await clear('nobody: clears nothing');
    await dropSpace('nobody: drops no house', S);
    await ids('nobody: no ids', S);
    await indexes('nobody: no pieces', S, 'e1');
    await chunk('nobody: no piece', S, 'e1', 0);
    await finish('nobody: finishes nothing', S, 'e1');

    // ── a whole entry ──
    fresh(); actAs(A);
    await put('A: put whole', whole('e1'));
    await has('A: has it', S, 'e1');
    await kept('A: it lay here', S, 'e1');
    await info('A: info without expectation', S, 'e1');
    await info('A: info of the same version', S, 'e1', { keyId: 'k1', contentHash: 'aa'.repeat(32) });
    await info('A: info of another key generation', S, 'e1', { keyId: 'k2', contentHash: 'aa'.repeat(32) });
    await info('A: info of another content', S, 'e1', { keyId: 'k1', contentHash: 'cc'.repeat(32) });
    await info('A: empty expectations count as none', S, 'e1', { keyId: '', contentHash: null });
    await cipherOf('A: cipher of the same version', S, 'e1', { keyId: 'k1' });
    await cipherOf('A: cipher of another version', S, 'e1', { keyId: 'k9' });
    await put('A: put again over its own', whole('e1', { sizeBytes: 41, fileName: 'neu.bin' }), 70);
    actAs(B);
    await put('B: put over A\'s row is refused', whole('e1'));
    await has('B: does not see A\'s', S, 'e1');
    await info('B: no info of A\'s', S, 'e1');
    await cipherOf('B: no cipher of A\'s', S, 'e1');
    await kept('B: nothing kept for B', S, 'e1');
    await drop('B: drop leaves A\'s row', S, 'e1');
    await put('B: put its own entry', whole('e3', { spaceId: S2 }));
    await list('B: lists only its own');
    actAs(A);
    await list('A: lists only its own');
    await ids('A: entry ids of the house', S);
    await drop('A: drop its own', S, 'e1');
    await kept('A: dropped is not kept', S, 'e1');

    // ── the limit ──
    fresh(); actAs(A);
    ls.setItem(LIMIT, '50');
    await put('A: whole over the limit', whole('e1'), 68);
    await put('A: whole under the limit', whole('e1'), 40);
    await begin('A: chunked over the limit', chunked('e2', { cipherBytes: 51 }));
    ls.setItem(LIMIT, 'unlimited');
    await put('A: no limit', whole('e4'), 9000);
    ls.setItem(LIMIT, 'garbage');
    await put('A: an unreadable limit is none', whole('e5'), 9000);

    // ── chunked ──
    fresh(); actAs(A);
    await begin('A: begin fresh', chunked('e2'));
    await has('A: unfinished is not there', S, 'e2');
    await info('A: no info of unfinished', S, 'e2');
    await list('A: unfinished not listed', S);
    await ids('A: unfinished has an id', S);
    await putChunk('A: piece 0', S, 'e2', 0);
    await putChunk('A: piece 2', S, 'e2', 2, 90);
    await indexes('A: pieces 0 and 2', S, 'e2');
    await chunk('A: read piece 0', S, 'e2', 0);
    await chunk('A: piece 1 is absent', S, 'e2', 1);
    await begin('A: begin the same version goes on', chunked('e2'));
    await begin('A: begin another chunking starts over', chunked('e2', { chunkCount: 4 }));
    await putChunk('A: piece 0 again', S, 'e2', 0);
    await putChunk('A: piece 1', S, 'e2', 1);
    await putChunk('A: piece 2 again', S, 'e2', 2);
    await putChunk('A: piece 3', S, 'e2', 3);
    await finish('A: finish', S, 'e2');
    await has('A: finished is there', S, 'e2');
    await kept('A: finished lay here', S, 'e2');
    await info('A: info of finished', S, 'e2', { keyId: 'k1', contentHash: 'bb'.repeat(32) });
    await cipherOf('A: a chunked entry has no whole cipher', S, 'e2');
    await pending('A: mark unfinished', S, 'e2');
    await pending('A: mark unfinished twice', S, 'e2');
    await has('A: marked unfinished is not there', S, 'e2');
    await finish('A: finish again', S, 'e2');
    await dropChunk('A: drop piece 1', S, 'e2', 1);
    await indexes('A: pieces without 1', S, 'e2');
    await begin('A: begin another key generation starts over', chunked('e2', { chunkCount: 4, keyId: 'k2' }));
    await begin('A: begin another content starts over', chunked('e2', { chunkCount: 4, keyId: 'k2', contentHash: 'dd'.repeat(32) }));
    await putChunk('A: piece of another house', S2, 'e2', 0);
    await indexes('A: pieces of one house only', S, 'e2');
    await put('A: a whole put drops the own pieces', whole('e2'));
    await indexes('A: no pieces after a whole put', S, 'e2');
    await finish('A: finish without a head does nothing', S, 'e9');
    await pending('A: mark without a head does nothing', S, 'e9');
    actAs(B);
    await begin('B: begin over A\'s head is refused', chunked('e2'));
    await putChunk('B: piece over A\'s piece is refused', S2, 'e2', 0);
    await chunk('B: does not read A\'s piece', S2, 'e2', 0);
    await dropChunk('B: drop of A\'s piece leaves it', S2, 'e2', 0);
    await finish('B: finish of A\'s head does nothing', S, 'e2');
    await pending('B: mark of A\'s head does nothing', S, 'e2');
    await indexes('B: no pieces of A\'s', S2, 'e2');
    await putChunk('B: an own piece with no head', S, 'loose', 5);
    await ids('B: a loose piece has an id', S);
    await list('B: a loose piece is no entry', S);

    // ── listing, clearing, a house ──
    fresh(); actAs(A);
    await put('A: first', whole('e1'));
    await begin('A: second (chunked)', chunked('e2'));
    for (const i of [0, 1, 2]) await putChunk(`A: second piece ${i}`, S, 'e2', i);
    await finish('A: second finished', S, 'e2');
    await put('A: third in the other house', whole('e3', { spaceId: S2 }));
    await begin('A: fourth unfinished', chunked('e4'));
    // rows with odd stored times: missing, equal, older
    rows.set(`${S}/e5`, { key: `${S}/e5`, spaceId: S, entryId: 'e5', ownerDeviceId: A.deviceId, keyId: 'k1', contentHash: 'ee', fileName: 'x', mimeType: 'text/plain', sizeBytes: 1 });
    rows.set(`${S}/e6`, { key: `${S}/e6`, spaceId: S, entryId: 'e6', ownerDeviceId: A.deviceId, keyId: 'k1', contentHash: 'ff', fileName: 'y', mimeType: 'text/plain', sizeBytes: 1, storedAt: '2026-10-21T12:00:00.000Z' });
    rows.set(`${S}/e7`, { key: `${S}/e7`, spaceId: S, entryId: 'e7', ownerDeviceId: A.deviceId, keyId: 'k1', contentHash: 'ff', fileName: 'z', mimeType: 'text/plain', sizeBytes: 1, storedAt: '2025-01-01T00:00:00.000Z' });
    rows.set(`${S}/e8`, { key: `${S}/e8`, spaceId: S, entryId: 'e8', ownerDeviceId: A.deviceId, keyId: 'k1', contentHash: 'ff', fileName: 'z', mimeType: 'text/plain', sizeBytes: 1, storedAt: '2026-10-21T12:00:00.000Z', pending: false });
    await list('A: all, newest first, unfinished and pieces left out');
    await list('A: one house', S);
    await list('A: the other house', S2);
    await ids('A: ids of a house', S);
    await ids('A: ids of no house', '');
    actAs(B);
    await put('B: own entry', whole('b1'));
    await begin('B: own chunked', chunked('b2'));
    await putChunk('B: own piece', S, 'b2', 0);
    actAs(A);
    await dropSpace('A: drop the house (only A\'s rows)', S);
    await dropSpace('A: drop no house', '');
    await list('A: after the house drop');
    actAs(B);
    await clear('B: clear own vault (pieces not counted)');
    await clear('B: clear an empty vault');
    actAs(A);
    await clear('A: clear own vault');

    // ── the kept list in its odd forms ──
    actAs(A);
    const odd: Array<[string, string | null]> = [
      ['none', null], ['empty', ''], ['garbage', '{nope'], ['no array', '{"owner":"x","key":"y"}'], ['null', 'null'],
      ['rows without owner or key', JSON.stringify([null, 0, 'x', { owner: A.deviceId }, { key: `${S}/e1` }, { owner: '', key: `${S}/e1` }, { owner: A.deviceId, key: `${S}/e1`, extra: [1, { z: 2 }] }])],
      ['numbers as owner', JSON.stringify([{ owner: 5, key: `${S}/e1` }, { owner: A.deviceId, key: 7 }])],
      ['another device', JSON.stringify([{ owner: B.deviceId, key: `${S}/e1` }])],
    ];
    for (const [label, raw] of odd) {
      fresh();
      if (raw !== null) ls.setItem(KEPT, raw);
      await kept(`kept list ${label}: was e1 kept`, S, 'e1');
      await put(`kept list ${label}: put e1`, whole('e1'));
      await drop(`kept list ${label}: drop e1`, S, 'e1');
    }
    fresh();
    ls.setItem(KEPT, JSON.stringify(Array.from({ length: 501 }, (_, i) => ({ owner: i % 2 ? A.deviceId : B.deviceId, key: `${S}/k${i}` }))));
    await kept('a full list: the oldest is still read', S, 'k1');
    await put('a full list: put cuts it to 500', whole('e1'));
    await kept('a full list: the oldest fell out', S, 'k1');
    await dropSpace('a full list: a house drop forgets A\'s of the house', S);
    ls.setItem(KEPT, JSON.stringify([{ owner: A.deviceId, key: `${S}/e1` }, { owner: A.deviceId, key: `${S2}/e1` }, { owner: A.deviceId, key: `${S}x/e1` }, { owner: B.deviceId, key: `${S}/e1` }]));
    await dropSpace('a house drop forgets only that house\'s, not a longer name', S);
    ls.setItem(KEPT, JSON.stringify([{ owner: A.deviceId, key: `${S}/e1` }, { owner: B.deviceId, key: `${S}/e1` }]));
    await clear('a clear forgets only the own');
    ls.setItem(KEPT, JSON.stringify([{ owner: B.deviceId, key: `${S}/e1` }]));
    await drop('a drop that forgets nothing leaves the list as it was', S, 'e1');

    return {
      note: 'Card 6 house cloud, slice f (4015f): every case is one call of space-download-vault.ts as the device `owner` (null = nobody), with its arguments (args, each JSON text; a Blob as {"blob": size}), the vault rows before and after (rowsBefore/rowsAfter, in the store\'s insertion order, a row\'s blob as its size), the kept list text before and after (keptBefore/keptAfter), the storage limit text (limit) and the answer (ret, JSON text — a Set as its sorted numbers, a Blob as {"blob": size} — or "throws <name>: <message>").',
      cases,
    };
  } finally {
    g.indexedDB = saved.indexedDB;
    g.IDBKeyRange = saved.IDBKeyRange;
    g.Date = saved.Date;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  for (const want of ['VaultForeignOwnerError', 'VaultFullError']) {
    if (!cases.some((c) => (c.ret ?? '').includes(want))) problems.push(`house-download-vault: no call refused with ${want}`);
  }
  for (const fn of ['putVaultEntry', 'beginVaultChunks', 'putVaultChunk', 'finishVaultChunks', 'markVaultEntryPending', 'getVaultEntryInfo', 'listVaultEntries', 'listVaultEntryIds', 'clearOwnVault', 'dropVaultEntriesForSpace', 'wasKeptOnDevice']) {
    if (!cases.some((c) => c.fn === fn)) problems.push(`house-download-vault: no case of ${fn}`);
  }
  if (cases.length < 150) problems.push(`house-download-vault: only ${cases.length} cases`);
  return problems;
}
