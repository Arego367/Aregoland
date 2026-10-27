/**
 * House cloud relay vectors (N2, 3835dg, card 10), written by the web app's
 * own `space-cloud-relay.ts` (its rules, gathered as `relayRules`):
 *
 *   * which storage keys a member may relay an upload into;
 *   * the limits, the offer's and the chunk's checks, the bytes held after a
 *     piece, the chunk plan, the bridge's assembly check, a full storage;
 *   * the real folders of a storage key (with and without its provider) and
 *     the rooms of download entries under it, from the house index;
 *   * this device's secret slots of a folder's chain, the other bridges a
 *     member asks, and every message shape.
 *
 * Each case holds the core call the adapter makes (`call`) and the web's
 * answer as `JSON.stringify` gives it (`ret`); `stores` are the store texts
 * the folder, slot and bridge cases ran on. Since 3835dg the rules are the
 * core's (`core/src/cards/cloud/house_relay.rs`); the committed file is the
 * web app's behaviour from before (`core/tests/vectors_house_relay.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const S = 'sp-haus-1';
const OTHER = 'sp-haus-2';
const CHUNK = 256 * 1024;
const iso = (ms: number) => new Date(ms).toISOString();
const STORES = ['aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_index_versions', 'aregoland_space_index_downloads', 'aregoland_space_cloud_folder_secrets'];

export async function build() {
  const env = installEnv('house-relay-vectors-3835');
  const RealDate = Date;
  class PinnedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  globalThis.Date = PinnedDate as DateConstructor;
  // The stores' change events go nowhere here.
  const win = globalThis as unknown as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    // Loaded before the house is seeded: spaces-domain migrates the stored houses on load.
    const relay = await import('../../../src/app/lib/space-cloud-relay');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const sec = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const R = relay.relayRules;
    const ls = globalThis.localStorage;
    const NOW = FIXED_NOW;
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    /** A JSON field of a core call: absent when the value is `undefined`. */
    const F = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

    const ME = 'dev-me', F1 = 'dev-founder', F2 = 'dev-founder-2', D = 'dev-delegate', M = 'dev-member';
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    const house = (founder: string, meRole: string) => [{ id: S, name: 'Haus', founderId: founder, members: [
      { deviceId: F1, role: 'founder', memberDevices: { devices: [{ deviceId: F2 }] } },
      { deviceId: D, roles: ['trainer'] }, { deviceId: M, role: 'member' }, { deviceId: ME, role: meRole },
    ] }];
    const policyKey = `aregoland_space_delegation:${S}`;

    const cases: Array<{ name: string; call: Record<string, unknown>; ret: string | null; policy?: string | null }> = [];
    const c = (name: string, call: Record<string, unknown>, ret: unknown) => cases.push({ name, call, ret: J(ret) });

    // ── which keys a member may upload into ──
    const keys: Array<[string, unknown, unknown]> = [
      ['own cloud file', S, `space-cloud/${S}/file-1`], ['own version', S, `space-cloud/${S}/file-1/v-2`],
      ['own download piece', S, `space-downloads/${S}/e1.c3`], ['own task attachment', S, `room-task-attachments/${S}/a_1`],
      ['own image', S, `space-images/${S}/img-1.webp`], ['another house', S, `space-cloud/${OTHER}/file-1`],
      ['a personal cloud key', S, 'cloud/user/file-1'], ['dot-dot', S, `space-cloud/${S}/../../etc`],
      ['a dot segment', S, `space-cloud/${S}/./x`], ['a leading dot', S, `space-cloud/${S}/.hidden`],
      ['no tail', S, `space-cloud/${S}/`], ['two slashes', S, `space-cloud/${S}//x`], ['a trailing slash', S, `space-cloud/${S}/x/`],
      ['a space in the tail', S, `space-cloud/${S}/a b`], ['an umlaut', S, `space-cloud/${S}/ä`], ['a dash first', S, `space-cloud/${S}/-x`],
      ['a number', S, 42], ['null', S, null], ['undefined', S, undefined], ['no house', '', `space-cloud//x`],
      ['512 long', S, `space-cloud/${S}/` + 'a'.repeat(512 - `space-cloud/${S}/`.length)],
      ['513 long', S, `space-cloud/${S}/` + 'a'.repeat(513 - `space-cloud/${S}/`.length)],
      ['the house a prefix of another', 'sp', `space-cloud/sp-haus-1/x`], ['a prefix alone', S, 'space-cloud'],
    ];
    for (const [name, space, key] of keys) c(`upload key: ${name}`, F({ q: 'uploadKey', spaceId: J(space), storageKey: J(key) }), R.uploadKey(space as string, key));

    // ── the limits ──
    for (const [a, t] of [[0, 0], [2, 11], [3, 0], [0, 12], [2, 12], [4, 3]]) c(`admit ${a}/${t}`, { q: 'admit', openOfSender: a, openTotal: t }, R.admit(a, t));

    // ── an upload offer ──
    const okKey = `space-cloud/${S}/file-9`;
    const offers: Array<[string, unknown, unknown, unknown, boolean]> = [
      ['fine', 10, okKey, 'fo-1', false], ['empty file', 0, okKey, 'fo-1', false], ['exactly 1 GiB', 1024 ** 3, okKey, 'fo-1', false],
      ['one byte over', 1024 ** 3 + 1, okKey, 'fo-1', false], ['negative', -1, okKey, 'fo-1', false], ['fractional', 1.5, okKey, 'fo-1', false],
      ['a text size', '10', okKey, 'fo-1', false], ['no size', undefined, okKey, 'fo-1', false], ['a null size', null, okKey, 'fo-1', false],
      ['another house\'s key', 10, `space-cloud/${OTHER}/x`, 'fo-1', false], ['no folder', 10, okKey, '', false],
      ['a folder number', 10, okKey, 7, false], ['the request id taken', 10, okKey, 'fo-1', true],
    ];
    for (const [name, total, key, folder, held] of offers) {
      c(`offer: ${name}`, F({ q: 'offer', spaceId: J(S), totalBytes: J(total), storageKey: J(key), folderId: J(folder), held }), R.offer(S, total, key, folder, held));
    }

    // ── an arriving chunk ──
    const seqs: Array<[number, unknown, boolean]> = [
      [10, 0, true], [10, 1, true], [0, 0, true], [CHUNK, 0, true], [CHUNK, 1, true], [CHUNK + 1, 1, true], [CHUNK + 1, 2, true],
      [10, -1, true], [10, 0.5, true], [10, '0', true], [10, undefined, true], [10, null, true], [10, 0, false], [5 * CHUNK, 4, true],
    ];
    for (const [total, seq, isText] of seqs) c(`chunk ${String(seq)} of ${total}${isText ? '' : ' (data no text)'}`, F({ q: 'chunkSeq', totalBytes: total, seq: J(seq), dataIsString: isText }), R.chunkSeq(total, seq, isText));
    const pieces: Array<[number, number, number, number]> = [
      [10, 0, 0, 10], [10, 0, 0, 11], [10, 4, 0, 6], [10, 4, 0, 7], [10, 10, 10, 10], [10, 10, 4, 5], [3 * CHUNK, 0, 0, CHUNK], [3 * CHUNK, 0, 0, CHUNK + 1],
    ];
    for (const [t, r, b, l] of pieces) c(`piece ${l} after ${r} (before ${b}) of ${t}`, { q: 'piece', totalBytes: t, receivedBytes: r, before: b, length: l }, R.piece(t, r, b, l));
    for (const t of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK, 5 * CHUNK + 7]) c(`plan ${t}`, { q: 'plan', total: t }, R.plan(t));
    const assemblies: Array<[Array<number | undefined>, number]> = [
      [[], 0], [[], 1], [[10], 10], [[4, 6], 10], [[4, undefined, 6], 10], [[4, 5], 10], [[CHUNK, 3], CHUNK + 3], [[undefined], 0],
    ];
    for (const [lengths, total] of assemblies) c(`assemble ${JSON.stringify(lengths)} → ${total}`, { q: 'assemble', lengths: J(lengths.map((l) => l ?? null)), totalBytes: total }, R.assemble(lengths, total));
    for (const st of [507, 413, 500, 403, 0]) c(`full ${st}`, { q: 'full', status: st }, R.full(st));

    // ── the house index: folders and download rooms of a key ──
    const ts = iso(NOW - 3_600_000);
    const at = { createdAt: ts, updatedAt: ts };
    for (const [id, parent] of [['fo-top', null], ['fo-sub', 'fo-top'], ['fo-deep', 'fo-sub'], ['fo-2', null]] as const) {
      idx.internalSaveSpaceRecord('folder', { id, spaceId: S, parentFolderId: parent, name: id, createdByDeviceId: F1, ...at } as never);
    }
    const k1 = `space-cloud/${S}/fi-1`;
    const file = (id: string, folderId: string, extra: Record<string, unknown>) => idx.internalSaveSpaceRecord('file', { id, spaceId: S, folderId, name: id, mimeType: 'text/plain', size: 3, createdByDeviceId: F1, ...at, ...extra } as never);
    file('fi-1', 'fo-top', { storageKey: k1, storageProvider: 'custom-s3' });
    file('fi-2', 'fo-2', { storageKey: k1, storageProvider: 'webdav' }); // a second record under the same key
    file('fi-3', 'fo-sub', { storageKey: `space-cloud/${S}/fi-3`, storageProvider: 'custom-s3' });
    file('fi-4', 'fo-2', {}); // no key at all
    file('fi-5', 'fo-top', { storageKey: k1, storageProvider: 'custom-s3' }); // the same key and folder again
    idx.internalSaveSpaceRecord('file', { id: 'fi-x', spaceId: OTHER, folderId: 'fo-x', name: 'x', mimeType: 'text/plain', size: 1, createdByDeviceId: F1, storageKey: k1, storageProvider: 'custom-s3', ...at } as never);
    const version = (id: string, fileId: string, extra: Record<string, unknown>) => idx.internalSaveSpaceRecord('fileVersion', { id, spaceId: S, fileId, size: 3, createdByDeviceId: F1, ...at, ...extra } as never);
    version('v-1', 'fi-3', { storageKey: `space-cloud/${S}/fi-3/v-1`, storageProvider: 'custom-s3' });
    version('v-2', 'fi-gone', { storageKey: `space-cloud/${S}/gone/v-2`, storageProvider: 'custom-s3' });
    version('v-3', 'fi-3', { storageKey: k1, storageProvider: 'webdav' }); // an old version under a current file's key
    const dl = (id: string, roomId: string, storageKey: unknown) => idx.internalSaveSpaceRecord('download', { id, spaceId: S, roomId, name: id, createdByDeviceId: F1, ...at, ...(storageKey === undefined ? {} : { storageKey }) } as never);
    const dk = `space-downloads/${S}/dl-1`;
    dl('dl-1', 'room-a', dk); dl('dl-2', 'room-b', ''); dl('dl-3', 'room-c', dk); dl('dl-4', 'room-d', `space-downloads/${S}/dl-4`); dl('dl-5', 'room-e', undefined);

    const folderCases: Array<[string, string, unknown, { is: unknown } | null]> = [
      ['S3 under the shared key', S, k1, { is: 'custom-s3' }], ['WebDAV under the shared key', S, k1, { is: 'webdav' }],
      ['any provider under the shared key', S, k1, null], ['a version\'s key', S, `space-cloud/${S}/fi-3/v-1`, { is: 'custom-s3' }],
      ['a version of a vanished file', S, `space-cloud/${S}/gone/v-2`, null], ['an unknown key', S, `space-cloud/${S}/nix`, null],
      ['no key and no provider (a record without either)', S, undefined, { is: undefined }], ['no key, any provider', S, undefined, null],
      ['the other house', OTHER, k1, null], ['a provider of the wrong kind', S, k1, { is: 7 }],
    ];
    for (const [name, space, key, p] of folderCases) {
      const ret = p === null ? R.foldersAny(space, key as string) : R.folders(space, p.is as string, key as string);
      c(`folders: ${name}`, F({ q: 'folders', spaceId: space, storageKey: J(key), provider: p === null ? undefined : J(p.is), anyProvider: p === null }), ret);
    }
    for (const key of [dk, `${dk}.c0`, `${dk}.c12`, `${dk}.c`, `${dk}.cx`, `${dk}.c1x`, `${dk}x`, `space-downloads/${S}/dl-4.c2`, `space-downloads/${S}/nix`, '']) {
      c(`download rooms: ${key || '(empty)'}`, { q: 'downloadRooms', spaceId: S, storageKey: J(key) }, R.downloadRooms(S, key));
    }

    // ── this device's slots of a folder's chain ──
    const s3 = { endpoint: 'https://s3.example', bucket: 'b', accessKey: 'AK', secretKey: 'SK' };
    const dav = { url: 'https://dav.example', username: 'u', password: 'PW' };
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 2, 'custom-s3', s3);
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 0, 'webdav', dav);
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 1, 'custom-s3', { ...s3, bucket: 'c' });
    sec.setSpaceFolderProviderSecret(S, 'fo-2', 0, 'nextcloud', dav);
    sec.setSpaceFolderProviderSecret(OTHER, 'fo-top', 0, 'custom-s3', s3);
    sec.setSpaceFolderProviderSecret(S, 'fo-top-x', 0, 'custom-s3', s3); // a folder whose id starts like another
    const slotCases: Array<[string, string, string, { is: unknown } | null, boolean]> = [
      ['the top folder by position', S, 'fo-top', null, true], ['the top folder in store order', S, 'fo-top', null, false],
      ['a subfolder takes its top folder\'s chain', S, 'fo-sub', null, true], ['two levels down', S, 'fo-deep', { is: 'custom-s3' }, false],
      ['only WebDAV', S, 'fo-top', { is: 'webdav' }, false], ['a provider not there', S, 'fo-top', { is: 'google-drive' }, false],
      ['provider undefined', S, 'fo-top', { is: undefined }, false], ['another folder', S, 'fo-2', null, true],
      ['an unknown folder', S, 'fo-nix', null, true], ['the other house', OTHER, 'fo-top', null, true],
    ];
    for (const [name, space, folder, p, sorted] of slotCases) {
      c(`slots: ${name}`, F({ q: 'slots', spaceId: space, folderId: folder, provider: p === null ? undefined : J(p.is), anyProvider: p === null, sorted }), R.slots(space, folder, p, sorted));
    }

    // ── the other bridges a member asks ──
    const houseText = () => ls.getItem('aregoland_spaces');
    const bridgeCases: Array<[string, unknown[], Record<string, unknown> | null, string]> = [
      ['a member asks the founder\'s devices and the delegate', house(F1, 'member'), { roles: ['trainer'], issuedDeviceIds: [D], lastIssuedAt: '', expiresAt: NOW + 86_400_000 }, ME],
      ['the grants ran out', house(F1, 'member'), { roles: ['trainer'], issuedDeviceIds: [D], lastIssuedAt: '', expiresAt: NOW }, ME],
      ['no delegation choice', house(F1, 'member'), null, ME],
      ['the founder\'s second device asks the others', house(F1, 'member'), { roles: ['trainer'], issuedDeviceIds: [D], lastIssuedAt: '', expiresAt: NOW + 86_400_000 }, F2],
      ['the server as founder', house('aregoland', 'member'), null, ME],
      ['the house unknown', [], null, ME],
    ];
    for (const [name, spaces, policy, me] of bridgeCases) {
      ls.setItem('aregoland_spaces', JSON.stringify(spaces));
      if (policy === null) ls.removeItem(policyKey); else ls.setItem(policyKey, JSON.stringify(policy));
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: me }));
      const stored = JSON.parse(houseText() ?? '[]') as Array<{ id: string }>;
      cases.push({ name: `other bridges: ${name}`, call: { q: 'otherBridges', spaceId: S, space: J(stored.find((x) => x.id === S) ?? null), me }, ret: J(R.otherBridges(S)), policy: ls.getItem(policyKey) });
    }
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));

    // ── the message shapes ──
    const shapes: Array<[string, Record<string, unknown> | undefined]> = [
      ['upload-offer', { folderId: 'fo-1', storageKey: okKey, contentType: 'image/png', totalBytes: 10 }],
      ['upload-chunk', { seq: 0, data: 'QUJD', last: true }],
      ['upload-result', { ok: true, provider: 'custom-s3', storage_key: okKey }],
      ['upload-result', { ok: false, error: 'size_mismatch' }],
      ['download-request', { folderId: 'fo-1', provider: 'webdav', storageKey: okKey, mimeType: 'text/plain', size: 3 }],
      ['download-request', { folderId: 'fo-1', provider: 'webdav', storageKey: okKey, mimeType: 'text/plain', size: undefined }],
      ['download-go', undefined], ['download-chunk', { seq: 2, data: '', last: false }], ['download-result', { ok: false, error: 'no_adapter' }],
      ['accept', undefined], ['reject', { reason: 'denied' }], ['reject', { reason: 'unsupported' }], ['cancel', undefined],
    ];
    for (const [op, fields] of shapes) {
      c(`message ${op}${fields && 'ok' in fields ? ` ok=${String(fields.ok)}` : ''}${fields && 'size' in fields && fields.size === undefined ? ' without size' : ''}${op === 'reject' ? ` ${String(fields?.reason)}` : ''}`,
        F({ q: 'message', op, spaceId: J(S), requestId: J('req-1'), fields: J(fields ?? {}) }), R.message(op as never, S, 'req-1', fields));
    }

    const stores = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
    return {
      about: 'the house cloud\'s member→bridge relay rules (3835dg, card 10)',
      sources: ['src/app/lib/space-cloud-relay.ts'],
      note: 'The folder and slot cases ran on `stores`; each bridge case names its policy (the store family aregoland_space_delegation:<house>) and its house. `ret` is JSON.stringify of the web\'s answer.',
      now: NOW, space: S, cases, stores,
    };
  } finally {
    win.dispatchEvent = realDispatch;
    globalThis.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('upload key: another house') !== 'false') bad.push('house-relay: another house\'s key was taken');
  if (ret('upload key: dot-dot') !== 'false') bad.push('house-relay: a `..` key was taken');
  if (ret('offer: one byte over') !== 'false') bad.push('house-relay: an offer over 1 GiB was taken');
  if (!(ret('folders: any provider under the shared key') ?? '').includes('fo-2')) bad.push('house-relay: the second record under a key was not gated');
  return bad;
}
