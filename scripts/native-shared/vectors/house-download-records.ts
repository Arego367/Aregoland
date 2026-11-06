/**
 * House cloud, slice d (N2, 4015d; card 6 part 8d): the download records of a
 * house and their way to the public page, written by the web app's own
 * functions in `space-downloads.ts` and `space-download-publish.ts` — the
 * storage key, the list (newest first), what a device sees (the room mask),
 * the public list, whether a seal holds for exactly its record, who may
 * publish, remove, list publicly and seal, the objects and the chunk plan of
 * a record, the build rules on the sending side, building and saving a record
 * (stamped, the stale write proof dropped), sealing, resealing after the
 * founder's key turned over, the public switch (founder only, open only, a
 * seal that holds), the sweep after another device's deletion (only what a
 * deletion note proves), the public link (https only, no credentials in it),
 * the row the public page gets and the list the founder sends.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), who ran it (`as`), the moment (`now`), the stores before (`seed`) and
 * after (`stores`), its answer (`ret`), the strings it signed (`signed`) and
 * what it read of this device (`device`). The signature checks are the core's
 * own (card 2).
 *
 * Since 4015d these functions are adapters over the core
 * (`core/src/cards/house/download_records.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_download_records.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** The stores a case reads and writes. */
const STORES = ['aregoland_spaces', 'aregoland_space_index_downloads', 'aregoland_space_room_rights', 'aregoland_space_cloud_folder_secrets', 'aregoland_sync_tombstones'];

export async function build() {
  const env = installEnv('house-download-records-4015d');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  // The bound vault (IndexedDB) is slice f's: here it is unreachable, the way
  // the sweep and the forget already take it (`.catch`).
  const realIdb = Object.getOwnPropertyDescriptor(g, 'indexedDB');
  Object.defineProperty(g, 'indexedDB', {
    configurable: true, writable: true,
    value: { open: () => { const req: Record<string, unknown> = { error: new Error('vault unreachable here') }; queueMicrotask(() => (req.onerror as (() => void) | undefined)?.()); return req; } },
  });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const roles = await import('../../../src/app/lib/space-role-signature');
    const dl = await import('../../../src/app/lib/space-downloads');
    const pub = await import('../../../src/app/lib/space-download-publish');
    const sig = await import('../../../src/app/lib/space-download-signature');
    const { markTombstone } = await import('../../../src/app/lib/device-sync-tombstones');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-download-records vectors: no cert');
    };
    const F = await person();   // founder
    const D = await person();   // delegate with the room-rights power
    const W = await person();   // writer with the room's ticks
    const G = await person();   // guest
    const X = await person();   // a stranger
    const F0 = await person();  // a former founder whose seal still stands
    const S = 'space-4015-shelf';
    const S2 = 'space-4015-nebenan';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const HASH = 'ab'.repeat(32);

    await actAs(F);
    const delRooms = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [roles.CAP_ASSIGN_ROLES, roles.CAP_ASSIGN_ROOM_RIGHTS], now: NOW - 5 * DAY });
    if (!delRooms) throw new Error('house-download-records vectors: no delegation');
    const house = {
      id: S, name: 'Regal', founderId: F.deviceId, createdAt: iso(NOW - 90 * DAY),
      members: [
        { deviceId: F.deviceId, role: 'founder' }, { deviceId: D.deviceId, role: 'schreiber' },
        { deviceId: W.deviceId, role: 'schreiber' }, { deviceId: G.deviceId, role: 'guest' },
      ],
      rooms: [
        { id: 'r-open', name: 'Offen', memberIds: [] },
        { id: 'r-mask', name: 'Nur W', memberIds: [W.deviceId] },
        { id: 'r-roles', name: 'Schreiber', memberIds: [], visibleRoles: ['schreiber'] },
        { id: 'r-free', name: 'Ohne Maske' },
        { id: 'r-creator', name: 'Von G', memberIds: [], creatorId: G.deviceId },
      ],
      roleDelegations: [delRooms],
      attachmentCloudFolder: { folderId: 'fold-att', providers: [{ position: 0, provider: 'custom-s3' }, { position: 1, provider: 'webdav' }], setAt: iso(NOW - 9 * DAY) },
    };
    const other = { id: S2, name: 'Nebenan', founderId: X.deviceId, members: [{ deviceId: X.deviceId, role: 'founder' }], rooms: [{ id: 'r-open', name: 'X' }] };

    // Seals over real entries, made by the web's own functions.
    const rec = (id: string, extra: Record<string, unknown> = {}) => ({
      spaceId: S, id, updatedAt: iso(NOW - 3 * DAY), roomId: 'r-open', title: `Titel ${id}`, description: '', version: '1.0', fileName: `${id}.pdf`,
      mimeType: 'application/pdf', sizeBytes: 1234, contentHash: HASH, storageProvider: 'custom-s3', storageKey: `space-downloads/${S}/${id}`,
      access: 'open', entryKeyId: null, publicListed: false, createdByDeviceId: F.deviceId, createdAt: iso(NOW - 3 * DAY), ...extra,
    });
    const sealOf = async (r: Record<string, unknown>, as: Person, founderId = F.deviceId, delegation?: unknown) => {
      await actAs(as);
      const s = await sig.createSpaceDownloadSeal({ spaceId: S, entryId: r.id as string, contentHash: r.contentHash as string, sizeBytes: r.sizeBytes as number, fileName: r.fileName as string, version: r.version as string, access: r.access as never, founderId, delegation: delegation as never, sealedAt: iso(NOW - 2 * DAY), allowTouch: false });
      if (!s) throw new Error('house-download-records vectors: no seal');
      return s;
    };
    const pubA = rec('dl-pub', { createdAt: iso(NOW - 2 * DAY) });
    (pubA as Record<string, unknown>).seal = await sealOf(pubA, F);
    pubA.publicListed = true;
    const pubB = rec('dl-pub-chunked', { chunkBytes: 8 * 1024 * 1024, sizeBytes: 20 * 1024 * 1024, createdAt: iso(NOW - 4 * DAY) });
    (pubB as Record<string, unknown>).seal = await sealOf(pubB, F);
    pubB.publicListed = true;
    const pubForged = rec('dl-pub-forged', { createdAt: iso(NOW - 5 * DAY), publicListed: true });
    (pubForged as Record<string, unknown>).seal = { ...(pubA as { seal: Record<string, unknown> }).seal, entry_id: 'dl-pub-forged' };
    const sealedOnly = rec('dl-sealed', { createdAt: iso(NOW - 6 * DAY) });
    (sealedOnly as Record<string, unknown>).seal = await sealOf(sealedOnly, F);
    const byDelegate = rec('dl-delegate', { createdAt: iso(NOW - 7 * DAY) });
    (byDelegate as Record<string, unknown>).seal = await sealOf(byDelegate, D, F.deviceId, delRooms);
    const oldFounder = rec('dl-old-founder', { createdAt: iso(NOW - 8 * DAY) });
    await actAs(F0);
    (oldFounder as Record<string, unknown>).seal = await sig.createSpaceDownloadSeal({ spaceId: S, entryId: 'dl-old-founder', contentHash: HASH, sizeBytes: 1234, fileName: 'dl-old-founder.pdf', version: '1.0', access: 'open', founderId: F0.deviceId, sealedAt: iso(NOW - 30 * DAY), allowTouch: false });
    const records = [
      pubA, pubB, pubForged, sealedOnly, byDelegate, oldFounder,
      rec('dl-bound', { access: 'bound', entryKeyId: 'key-1', roomId: 'r-mask', createdAt: iso(NOW - DAY) }),
      rec('dl-roles', { roomId: 'r-roles', createdAt: iso(NOW - 9 * DAY) }),
      rec('dl-free', { roomId: 'r-free', createdAt: iso(NOW - 12 * DAY) }),
      rec('dl-creator', { roomId: 'r-creator', createdAt: iso(NOW - 13 * DAY) }),
      rec('dl-lost-room', { roomId: 'r-gone', createdAt: iso(NOW - 10 * DAY) }),
      rec('dl-same-time-a', { createdAt: iso(NOW - 11 * DAY) }), rec('dl-same-time-b', { createdAt: iso(NOW - 11 * DAY) }),
      rec('dl-no-time', { createdAt: undefined }),
      rec('dl-foreign', { spaceId: S2 }),
    ];
    const rights = [
      { id: `r-open:${W.deviceId}`, spaceId: S, roomId: 'r-open', memberDeviceId: W.deviceId, canSee: true, canUpload: true, canDelete: false, updatedAt: iso(NOW - DAY) },
      { id: `r-mask:${W.deviceId}`, spaceId: S, roomId: 'r-mask', memberDeviceId: W.deviceId, canSee: true, canUpload: true, canDelete: true, updatedAt: iso(NOW - DAY) },
      { id: `r-open:${G.deviceId}`, spaceId: S, roomId: 'r-open', memberDeviceId: G.deviceId, canSee: true, canUpload: true, canDelete: true, updatedAt: iso(NOW - DAY) },
    ];
    const secrets = [
      { id: `${S}:fold-att:0`, spaceId: S, folderId: 'fold-att', position: 0, provider: 'custom-s3', secrets: { secretKey: 'geheim' }, config: { endpoint: 'https://s3.example.eu/', bucket: 'haus regal', region: 'eu' }, setByDeviceId: F.deviceId, updatedAt: iso(NOW - DAY) },
      { id: `${S}:fold-att:1`, spaceId: S, folderId: 'fold-att', position: 1, provider: 'webdav', secrets: { password: 'p' }, config: { url: 'https://dav.example.eu/remote.php/' }, setByDeviceId: F.deviceId, updatedAt: iso(NOW - DAY) },
    ];
    // The deletion notes a sweep reads: one for an entry of this house (both key forms), one for a record still here.
    ls.removeItem('aregoland_sync_tombstones');
    markTombstone('spaceidx_download', `${S}:dl-gone`, NOW - DAY);
    markTombstone('spaceidx_download', 'dl-gone-old', NOW - DAY);
    markTombstone('spaceidx_download', `${S}:dl-pub`, NOW - 9 * DAY);
    const tombs = ls.getItem('aregoland_sync_tombstones');
    const base: Record<string, string | null> = {
      aregoland_spaces: JSON.stringify([house, other]),
      aregoland_space_index_downloads: JSON.stringify(records),
      aregoland_space_room_rights: JSON.stringify(rights),
      aregoland_space_cloud_folder_secrets: JSON.stringify(secrets),
      aregoland_sync_tombstones: tombs,
      'aregoland_space_delegation:space-4015-shelf': JSON.stringify({ roles: ['verwalter'], issuedDeviceIds: [], lastIssuedAt: '', expiresAt: 0 }),
      aregoland_space_download_keys: JSON.stringify([{ spaceId: S, entryId: 'dl-gone', keyId: 'k', keyB64: 'AAAA', createdAt: iso(NOW - DAY) }, { spaceId: S, entryId: 'dl-pub', keyId: 'k', keyB64: 'AAAA', createdAt: iso(NOW - DAY) }]),
      aregoland_space_download_grants: JSON.stringify([{ spaceId: S, entryId: 'dl-gone-old', memberDeviceId: W.deviceId, accountId: null, grantedAt: iso(NOW - DAY), expiresAt: null }, { spaceId: S, entryId: 'dl-never-noted', memberDeviceId: W.deviceId, accountId: null, grantedAt: iso(NOW - DAY), expiresAt: null }]),
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}: ${(e as Error).message}`;
      }
    };
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown,
      o: { seed?: Record<string, string | null>; now?: number } = {}) => {
      clock = o.now ?? NOW;
      await actAs(as);
      for (const k of [...STORES, ...Object.keys(base)]) ls.removeItem(k);
      const seed: Record<string, string | null> = { ...base, ...(o.seed ?? {}) };
      for (const [k, v] of Object.entries(seed)) if (v !== null) ls.setItem(k, v);
      const identity = as ? hausIdentity(S) : null;
      const device = {
        me: identity?.deviceId ?? '',
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && identity.deviceId !== F.deviceId ? founderSiblingPersona(S, F.deviceId) : null),
        cert: identity ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
      };
      const signed: Array<[string, string]> = [];
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          signed.push([new TextDecoder().decode(bytes), Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const stores: Record<string, string | null> = {};
      for (const k of ['aregoland_space_index_downloads', 'aregoland_space_download_keys', 'aregoland_space_download_grants']) stores[k] = ls.getItem(k);
      cases.push({ name, fn, as: as?.deviceId ?? null, args: argText(args), now: clock, seed, device, signed, ret, stores });
    };

    // ── reading ──
    await add('key', 'downloadStorageKey', null, { spaceId: S, entryId: 'dl-x' }, () => dl.downloadStorageKey(S, 'dl-x'));
    await add('key: odd ids', 'downloadStorageKey', null, { spaceId: 'a/b', entryId: '' }, () => dl.downloadStorageKey('a/b', ''));
    await add('list', 'listSpaceDownloads', null, { spaceId: S }, () => dl.listSpaceDownloads(S));
    await add('list: no records', 'listSpaceDownloads', null, { spaceId: S }, () => dl.listSpaceDownloads(S), { seed: { aregoland_space_index_downloads: null } });
    for (const who of [F, W, G, X]) {
      await add(`visible: ${who === F ? 'founder' : who === W ? 'writer' : who === G ? 'guest' : 'stranger'}`, 'visibleSpaceDownloads', null, { spaceId: S, deviceId: who.deviceId }, () => dl.visibleSpaceDownloads(S, who.deviceId));
    }
    await add('visible: nobody', 'visibleSpaceDownloads', null, { spaceId: S, deviceId: '' }, () => dl.visibleSpaceDownloads(S, ''));
    await add('visible: an unknown house', 'visibleSpaceDownloads', null, { spaceId: 'space-x', deviceId: F.deviceId }, () => dl.visibleSpaceDownloads('space-x', F.deviceId));
    await add('public', 'publicSpaceDownloads', null, { spaceId: S }, () => dl.publicSpaceDownloads(S));
    for (const r of records) {
      await add(`seal holds? ${r.id}`, 'downloadSealIsValid', null, { entry: r }, () => dl.downloadSealIsValid(r as never));
    }
    await add('seal holds? the name changed beside it', 'downloadSealIsValid', null, { entry: { ...pubA, fileName: 'other.pdf' } }, () => dl.downloadSealIsValid({ ...pubA, fileName: 'other.pdf' } as never));
    await add('seal holds? a new one from the future', 'downloadSealIsValid', null, { entry: pubA, opts: { now: NOW - 3 * DAY, grandfathered: false } }, () => dl.downloadSealIsValid(pubA as never, { now: NOW - 3 * DAY, grandfathered: false }));
    await add('seal holds? none', 'downloadSealIsValid', null, { entry: null }, () => dl.downloadSealIsValid(null));

    // ── who may ──
    for (const [label, who] of [['founder', F], ['delegate', D], ['writer', W], ['guest', G], ['stranger', X]] as Array<[string, Person]>) {
      for (const room of ['r-open', 'r-mask', '']) {
        await add(`publish? ${label} ${room}`, 'mayPublishDownload', null, { spaceId: S, roomId: room, deviceId: who.deviceId }, () => dl.mayPublishDownload(S, room, who.deviceId));
        await add(`remove? ${label} ${room}`, 'mayRemoveDownload', null, { spaceId: S, roomId: room, deviceId: who.deviceId }, () => dl.mayRemoveDownload(S, room, who.deviceId));
      }
      await add(`list publicly? ${label}`, 'mayListPublicly', null, { spaceId: S, deviceId: who.deviceId }, () => dl.mayListPublicly(S, who.deviceId));
      await add(`seal? ${label}`, 'maySealDownloads', null, { spaceId: S, deviceId: who.deviceId }, () => dl.maySealDownloads(S, who.deviceId));
    }
    await add('publish? an unknown house', 'mayPublishDownload', null, { spaceId: 'space-x', roomId: 'r-open', deviceId: F.deviceId }, () => dl.mayPublishDownload('space-x', 'r-open', F.deviceId));

    // ── objects and pieces ──
    for (const e of [
      { spaceId: S, storageProvider: 'custom-s3', storageKey: 'k', sizeBytes: 10 }, { spaceId: S, storageProvider: 's', storageKey: 'k', sizeBytes: 20, chunkBytes: 8 },
      { spaceId: S, storageProvider: 's', storageKey: 'k', sizeBytes: 16, chunkBytes: 8 }, { spaceId: S, storageProvider: 's', storageKey: 'k', sizeBytes: 0, chunkBytes: 8 },
      { spaceId: S, storageProvider: 's', storageKey: 'k', sizeBytes: 10, chunkBytes: 0 }, { spaceId: S, storageProvider: 's', storageKey: 'k', sizeBytes: 10, chunkBytes: -3 },
    ]) {
      await add(`objects: ${JSON.stringify(e)}`, 'downloadObjectKeys', null, { entry: e }, () => dl.downloadObjectKeys(e as never));
      await add(`plan: ${JSON.stringify(e)}`, 'downloadChunkPlan', null, { entry: e }, () => dl.downloadChunkPlan(e as never));
      for (const [index, count] of [[0, 3], [2, 3], [1, 2], [0, 1], [0, 2]]) {
        await add(`length: ${JSON.stringify(e)} ${index}/${count}`, 'expectedChunkLength', null, { entry: e, index, count }, () => dl.expectedChunkLength(e as never, index, count));
      }
    }

    // ── building and saving ──
    const buildArgs = { spaceId: S, roomId: 'r-open', entryId: 'dl-new', title: 'Neu', fileName: 'neu.pdf', mimeType: '', sizeBytes: 5, contentHash: HASH, storageProvider: 'custom-s3', storageKey: 'k', access: 'open', createdByDeviceId: W.deviceId };
    for (const [label, a] of [
      ['plain', buildArgs], ['bound with a key', { ...buildArgs, access: 'bound', entryKeyId: 'key-1', chunkBytes: 8, version: '2', description: 'd' }],
      ['bound without a key', { ...buildArgs, access: 'bound' }], ['open with a key given', { ...buildArgs, entryKeyId: 'key-1', publicListed: 1, seal: pubA.seal }],
      ['with a creation proof and a moment', { ...buildArgs, createdAt: iso(NOW - DAY), createProof: { v: 1, sig: 'x' }, chunkBytes: 0 }],
      ['nulls', { ...buildArgs, title: null, fileName: null, description: null, version: null }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`build: ${label}`, 'buildSpaceDownload', null, { args: a }, () => dl.buildSpaceDownload(a as never));
    }
    for (const [label, e] of [
      ['a new record', { ...rec('dl-new'), writeProof: { stale: true } }], ['no room', rec('dl-new', { roomId: '' })], ['a bad kind', rec('dl-new', { access: 'secret' })],
      ['an upper-case hash', rec('dl-new', { contentHash: HASH.toUpperCase() })], ['bound without a key id', rec('dl-new', { access: 'bound' })],
      ['open with a key id', rec('dl-new', { entryKeyId: 'k' })], ['bound and public', rec('dl-new', { access: 'bound', entryKeyId: 'k', publicListed: true })],
      ['public without a seal', rec('dl-new', { publicListed: true })], ['an update', { ...pubA, title: 'Neuer Titel' }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`save: ${label}`, 'saveSpaceDownload', W, { entry: e, mode: label === 'an update' ? 'update' : 'add' }, () => dl.saveSpaceDownload(e as never, label === 'an update' ? 'update' : 'add'));
    }

    // ── sealing ──
    await add('seal: the founder', 'sealSpaceDownload', F, { entry: rec('dl-new'), opts: { allowTouch: false } }, () => dl.sealSpaceDownload(rec('dl-new') as never, { allowTouch: false }));
    await add('seal: the delegate', 'sealSpaceDownload', D, { entry: rec('dl-new') }, () => dl.sealSpaceDownload(rec('dl-new') as never));
    await add('seal: a writer may not', 'sealSpaceDownload', W, { entry: rec('dl-new') }, () => dl.sealSpaceDownload(rec('dl-new') as never));
    await add('seal: no identity', 'sealSpaceDownload', null, { entry: rec('dl-new') }, () => dl.sealSpaceDownload(rec('dl-new') as never));
    await add('seal: an unknown house', 'sealSpaceDownload', F, { entry: rec('dl-new', { spaceId: 'space-x' }) }, () => dl.sealSpaceDownload(rec('dl-new', { spaceId: 'space-x' }) as never));
    await add('reseal: the founder', 'resealRetiredDownloads', F, { spaceId: S }, () => dl.resealRetiredDownloads(S));
    await add('reseal: a writer gets nowhere', 'resealRetiredDownloads', W, { spaceId: S }, () => dl.resealRetiredDownloads(S));
    await add('reseal: an unknown house', 'resealRetiredDownloads', F, { spaceId: 'space-x' }, () => dl.resealRetiredDownloads('space-x'));

    // ── the public switch ──
    for (const [label, as, id, on] of [
      ['the founder lists a sealed entry', F, 'dl-sealed', true], ['the founder takes one off', F, 'dl-pub', false], ['already listed', F, 'dl-pub', true],
      ['a forged seal stays inside', F, 'dl-pub-forged', true], ['a bound entry', F, 'dl-bound', true], ['no seal', F, 'dl-roles', true],
      ['a writer may not', W, 'dl-sealed', true], ['the delegate may not', D, 'dl-sealed', true], ['an unknown entry', F, 'dl-none', true], ['no identity', null, 'dl-sealed', true],
      ['the old founder\'s seal', F, 'dl-old-founder', true], ['the delegate\'s seal', F, 'dl-delegate', true],
    ] as Array<[string, Person | null, string, boolean]>) {
      await add(`public: ${label}`, 'setSpaceDownloadPublic', as, { entryId: id, publicListed: on }, () => dl.setSpaceDownloadPublic(id, on));
    }

    // ── the sweep ──
    await add('sweep: what a deletion note proves', 'sweepRemovedDownloads', F, { spaceId: S }, () => dl.sweepRemovedDownloads(S));
    await add('sweep: nothing here', 'sweepRemovedDownloads', F, { spaceId: S2 }, () => dl.sweepRemovedDownloads(S2));
    await add('sweep: no house', 'sweepRemovedDownloads', F, { spaceId: '' }, () => dl.sweepRemovedDownloads(''));

    // ── the public page ──
    for (const [label, key, seed] of [
      ['s3', 'space-downloads/s/dl 1', {}], ['webdav only', 'a/b', { aregoland_space_cloud_folder_secrets: JSON.stringify([secrets[1]]) }],
      ['an http endpoint', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[0], config: { endpoint: 'http://s3.example.eu', bucket: 'b' } }]) }],
      ['credentials in the dav address', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[1], config: { url: 'https://u:p@dav.example.eu/x' } }]) }],
      ['a dav address with a query', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[1], config: { url: 'https://dav.example.eu/x?token=1' } }]) }],
      ['an endpoint with a port and a path', 'k/ä', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[0], config: { endpoint: 'https://S3.Example.EU:8443/path/', bucket: 'b/c' } }]) }],
      ['an unparseable endpoint', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[0], config: { endpoint: 'nicht eine url', bucket: 'b' } }]) }],
      ['no bucket', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[0], config: { endpoint: 'https://s3.example.eu' } }]) }],
      ['a provider without links', 'k', { aregoland_space_cloud_folder_secrets: JSON.stringify([{ ...secrets[0], provider: 'onedrive' }]) }],
      ['no secrets here', 'k', { aregoland_space_cloud_folder_secrets: null }], ['no key', '', {}],
    ] as Array<[string, string, Record<string, string | null>]>) {
      await add(`url: ${label}`, 'derivePublicDownloadUrl', null, { spaceId: S, storageKey: key }, () => pub.derivePublicDownloadUrl(S, key), { seed });
    }
    await add('url: a house without storage', 'derivePublicDownloadUrl', null, { spaceId: S2, storageKey: 'k' }, () => pub.derivePublicDownloadUrl(S2, 'k'));
    for (const r of [pubA, pubB, { ...pubA, description: 'Text', version: '' }, { ...rec('dl-x'), seal: undefined }]) {
      await add(`wire: ${r.id}`, 'toWire', null, { entry: r }, () => pub.toWire(r as never));
    }
    await add('wire list', 'publicDownloadsWire', null, { spaceId: S }, () => pub.publicDownloadsWire(S));
    await add('broadcast: a writer is no founder', 'broadcastPublicDownloads', W, { spaceId: S }, () => pub.broadcastPublicDownloads(S));
    await add('broadcast: no identity', 'broadcastPublicDownloads', null, { spaceId: S }, () => pub.broadcastPublicDownloads(S));

    for (const k of [...STORES, ...Object.keys(base)]) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 house cloud, slice d (4015d): every case is one web function of space-downloads.ts / space-download-publish.ts with its arguments (args, each JSON text), who ran it (as), the moment (now), the stores before (seed) and after (stores), its answer (ret, JSON text or "throws <name>: <message>"), the strings it signed (signed) and what it read of this device (device). The checks are card 2\'s.',
      people: Object.fromEntries(Object.entries({ F, D, W, G, X, F0 }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    if (realIdb) Object.defineProperty(g, 'indexedDB', realIdb); else delete g.indexedDB;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ name: string; fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-download-records: no case where ${what}`);
  };
  any('a seal held', (c) => c.fn === 'downloadSealIsValid' && c.ret === 'true');
  any('a seal failed', (c) => c.fn === 'downloadSealIsValid' && c.ret === 'false');
  any('an entry went public', (c) => c.name === 'public: the founder lists a sealed entry' && (c.ret ?? '').includes('"publicListed":true'));
  any('a link was made', (c) => c.fn === 'derivePublicDownloadUrl' && (c.ret ?? '').startsWith('"https://'));
  any('a save was refused', (c) => c.fn === 'saveSpaceDownload' && (c.ret ?? '').startsWith('throws'));
  if (cases.length < 150) problems.push(`house-download-records: only ${cases.length} cases`);
  return problems;
}
