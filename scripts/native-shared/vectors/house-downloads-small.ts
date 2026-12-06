/**
 * House downloads and the small cloud files (N2, 5201i, cards 6 and 10): what
 * the web app's `space-downloads.ts`, `space-download-chunks.ts`,
 * `space-download-stream.ts`, `space-cloud-delegation.ts` and
 * `space-cloud-index-write-signature.ts` decide, through their exports, with a
 * stand-in house storage (`house-download-transport.ts`, a resolve hook) —
 *
 *   * `put`: `putSpaceDownloadFile` — a new entry under its storage key, a
 *     replaced one under a fresh key never the old one's (the first drawn key
 *     is made to collide), which entry key a bound entry takes (the given one,
 *     the stored one, a fresh one), a chunked upload failing at its third
 *     piece taking down what it wrote;
 *   * `superseded`: `dropSupersededDownloadObjects` — no current entry,
 *     another house, the same storage key, a new one (the old objects go, the
 *     new ones stay);
 *   * `decrypt`: `decryptSpaceDownloadBytes` — an open entry, a bound one with
 *     and without its key, a wrong key, other bytes than the record's hash;
 *   * `grants`: `verifyDelegationGrant` — no grant, no founder, another
 *     version, a founder check that says no;
 *
 * The open flow's choices around a cached copy (a corrupt one dropped and
 * fetched again, the whole-file hash) run over IndexedDB and are proven end
 * to end by `tests/space-download-vault.smoke.mjs`; their rule is the core's
 * since 5201i (`core/tests/attack_house_downloads_small.rs`).
 *
 * Since 5201i these rules are the core's; the committed file is the web
 * app's behaviour from before (`core/tests/vectors_house_downloads_small.rs`).
 */
import { register } from 'node:module';
import { installEnv, FIXED_NOW } from './env';

type Rec = Record<string, unknown>;

let hooked = false;
function hookTransport() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-download-transport.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-attachment-transfer(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

export async function build() {
  hookTransport();
  const env = installEnv('house-downloads-small-5201');
  const g = globalThis as Rec;
  const realWarn = console.warn;
  console.warn = () => undefined;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  const realUuid = crypto.randomUUID.bind(crypto);
  let uuids: string[] = [];
  (crypto as { randomUUID: () => string }).randomUUID = () => (uuids.length ? uuids.shift()! : realUuid()) as never;
  const S = 'sp-dl-1';
  const objects = new Map<string, Blob>();
  const log: unknown[][] = [];
  let failAt: string | null = null;
  g.__houseDownloadTransport = {
    folder: (spaceId: string) => (spaceId === S ? { folderId: 'fo-dl', providers: [{ position: 1, provider: 'custom-s3' }] } : null),
    upload: async (a: { storageKey: string; encrypted: Blob }) => {
      if (failAt && a.storageKey === failAt) { log.push(['uploadFails', a.storageKey]); throw new Error('stand-in: upload failed'); }
      objects.set(a.storageKey, a.encrypted);
      log.push(['upload', a.storageKey, a.encrypted.size]);
      return { provider: 'custom-s3', storageKey: a.storageKey, folderId: 'fo-dl' };
    },
    download: async (a: { storageKey: string }) => objects.get(a.storageKey) ?? null,
    delete: async (a: { storageKey: string }) => { log.push(['delete', a.storageKey]); objects.delete(a.storageKey); return true; },
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const dl = await import('../../../src/app/lib/space-downloads');
    const _chunks = await import('../../../src/app/lib/space-download-chunks');
    const deleg = await import('../../../src/app/lib/space-cloud-delegation');
    const ent = await import('../../../src/app/lib/space-download-entitlements');
    const fk = await import('../../../src/app/lib/space-cloud-folder-key');

    const bytes = (n: number, salt: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 7 + salt) & 0xff; return b; };
    const hex = async (b: Uint8Array | ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
    const put: Rec[] = [];
    const doPut = async (name: string, args: Rec, pre: () => void = () => undefined) => {
      log.length = 0;
      pre();
      let ret: unknown;
      try {
        const r = await dl.putSpaceDownloadFile(args as never) as Rec;
        const key = r.entryKey as { keyId: string } | null;
        ret = { storageKey: r.storageKey, chunkBytes: r.chunkBytes, sizeBytes: r.sizeBytes, contentHash: r.contentHash, entryKeyId: key?.keyId ?? null };
      } catch (e) { ret = { throws: String((e as Error).message) }; }
      put.push({ name, ret, log: [...log] });
      return ret as Rec;
    };
    const base = dl.downloadStorageKey(S, 'scdl-a');
    const first = await doPut('a new open entry', { spaceId: S, entryId: 'scdl-a', access: 'open', file: new Blob([bytes(1000, 1)]), mimeType: 'text/plain' });
    const collide = 'aaaaaaaaaaaa0000000000000000';
    const prev = { id: 'scdl-a', spaceId: S, storageProvider: 'custom-s3', storageKey: `${base}.r${collide.slice(0, 12)}`, sizeBytes: 1000, chunkBytes: 0 };
    await doPut('a replaced entry: never the old key (the first drawn one collides)', { spaceId: S, entryId: 'scdl-a', access: 'open', file: new Blob([bytes(900, 2)]), mimeType: 'text/plain', previous: prev },
      () => { uuids = [`aaaaaaaa-aaaa-0000-0000-000000000000`, `bbbbbbbb-bbbb-1111-1111-111111111111`]; });
    await doPut('another house without storage', { spaceId: 'sp-none', entryId: 'scdl-x', access: 'open', file: new Blob([bytes(10, 3)]), mimeType: 'text/plain' });
    const given = fk.generateFolderKey();
    const r1 = await doPut('a bound entry with a given key', { spaceId: S, entryId: 'scdl-b', access: 'bound', file: new Blob([bytes(500, 4)]), mimeType: 'text/plain', entryKey: given });
    const r2 = await doPut('a bound entry again: the stored key is reused', { spaceId: S, entryId: 'scdl-b', access: 'bound', file: new Blob([bytes(600, 5)]), mimeType: 'text/plain' });
    const r3 = await doPut('a bound entry without a stored key: a fresh one', { spaceId: S, entryId: 'scdl-c', access: 'bound', file: new Blob([bytes(600, 6)]), mimeType: 'text/plain' });
    const keyFacts = {
      givenTaken: r1.entryKeyId === given.keyId,
      storedReused: r2.entryKeyId === given.keyId,
      freshDiffers: r3.entryKeyId !== given.keyId && typeof r3.entryKeyId === 'string',
      freshStored: ent.loadDownloadEntryKey(S, 'scdl-c')?.keyId === r3.entryKeyId,
    };
    const PIECE = 8 * 1024 * 1024;
    const big = PIECE * 3 + 5;
    const dkey = dl.downloadStorageKey(S, 'scdl-d');
    await doPut('a chunked bound upload failing at its third piece: what it wrote goes', { spaceId: S, entryId: 'scdl-d', access: 'bound', file: new Blob([bytes(big, 7)]), mimeType: 'application/octet-stream' },
      () => { failAt = `${dkey}.c2`; });
    failAt = null;
    const anyChunkKey = put[put.length - 1].log as unknown[][];
    void anyChunkKey;

    // ── superseded objects ──
    const superseded: Rec[] = [];
    const sup = async (name: string, previous: Rec) => {
      log.length = 0;
      const ret = await dl.dropSupersededDownloadObjects(previous as never);
      superseded.push({ name, ret, log: [...log] });
    };
    const rec = (id: string, storageKey: string, o: Rec = {}) => dl.buildSpaceDownload({
      spaceId: S, roomId: 'room-1', entryId: id, title: 'T', fileName: 'f.txt', mimeType: 'text/plain', sizeBytes: 1000,
      contentHash: 'a'.repeat(64), storageProvider: 'custom-s3', storageKey, access: 'open', createdByDeviceId: 'dev-me',
      createdAt: new Date(FIXED_NOW).toISOString(), ...o,
    } as never) as unknown as Rec;
    await sup('no current entry', rec('scdl-none', 'k-old'));
    const cur = rec('scdl-s', `${dl.downloadStorageKey(S, 'scdl-s')}.rnew`);
    let saved = true;
    try { dl.saveSpaceDownload(cur as never, 'add'); } catch { saved = false; }
    await sup('the same storage key', { ...cur });
    await sup('another house', { ...cur, spaceId: 'sp-other', storageKey: 'k-x' });
    await sup('a new storage key: the old objects go', { ...cur, storageKey: dl.downloadStorageKey(S, 'scdl-s') });
    await sup('a chunked old one beside a chunked new one', { ...cur, storageKey: dl.downloadStorageKey(S, 'scdl-s'), sizeBytes: PIECE * 2, chunkBytes: PIECE });

    // ── the decrypt branch ──
    const decrypt: Rec[] = [];
    const plain = bytes(300, 9);
    const h = await hex(plain);
    const entry = (o: Rec) => ({ id: 'scdl-e', spaceId: S, access: 'open', contentHash: h, ...o });
    const sealed = await fk.encryptFileWithFolderKey(given, plain.buffer.slice(0) as ArrayBuffer);
    const dec = async (name: string, e: Rec, stored: Blob, key?: unknown) => {
      let ret: unknown;
      try { ret = { bytes: (await dl.decryptSpaceDownloadBytes({ entry: e as never, stored, entryKey: key as never })).byteLength }; }
      catch (err) { ret = { throws: String((err as Error).message).slice(0, 60) }; }
      decrypt.push({ name, ret });
    };
    await dec('an open entry', entry({}), new Blob([plain]));
    await dec('an open entry with other bytes', entry({}), new Blob([bytes(300, 10)]));
    await dec('a bound entry with its key', entry({ access: 'bound' }), sealed, given);
    await dec('a bound entry without its key', entry({ access: 'bound' }), sealed, null);
    await dec('a bound entry with another key', entry({ access: 'bound' }), sealed, fk.generateFolderKey());
    await dec('a bound entry whose bytes are not the record\'s', entry({ access: 'bound', contentHash: 'b'.repeat(64) }), sealed, given);
    await dec('an unknown access reads as open', entry({ access: 'weird' }), new Blob([plain]));

    // ── the delegation's checks ──
    const grants: Rec[] = [];
    const gr = { v: 1, space_id: S, grantee_device_id: 'dev-g', capabilities: ['manage'], issued_at: FIXED_NOW, expires_at: FIXED_NOW + 1, founder_id: 'dev-f', founder_public_key_jwk: { kty: 'EC' }, signature: 'c2ln' };
    let asked = 0;
    const check = async (name: string, grant: unknown, founder: unknown) => {
      asked = 0;
      const f = typeof founder === 'function' ? (d: string) => { asked++; return (founder as (d: string) => boolean)(d); } : founder;
      grants.push({ name, ret: await deleg.verifyDelegationGrant(grant as never, f as never), founderAsked: asked });
    };
    await check('no grant', null, 'dev-f');
    await check('no founder known', gr, null);
    await check('another version', { ...gr, v: 2 }, () => true);
    await check('a founder check that says no', gr, () => false);
    await check('another founder id', gr, 'dev-x');

    return {
      about: 'what the house downloads and the small cloud files decide (5201i, cards 6 and 10)',
      sources: ['src/app/lib/space-downloads.ts', 'src/app/lib/space-download-chunks.ts', 'src/app/lib/space-download-stream.ts', 'src/app/lib/space-cloud-delegation.ts', 'src/app/lib/space-cloud-index-write-signature.ts'],
      note: 'put/superseded: the stand-in storage\'s log ([upload, key, size] / [uploadFails, key] / [delete, key]); a bound entry\'s key by its id only (keyFacts).',
      house: S, baseKey: base, first, keyFacts, saved,
      put, superseded, decrypt, grants,
    };
  } finally {
    console.warn = realWarn;
    g.dispatchEvent = realDispatch;
    (crypto as { randomUUID: () => string }).randomUUID = realUuid as never;
    delete g.__houseDownloadTransport;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.keyFacts.storedReused) bad.push('house-downloads-small: the stored key was not reused');
  return bad;
}
