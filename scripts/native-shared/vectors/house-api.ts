/**
 * House cloud API vectors (N2, 3835ct, card 10), written by the web app's own
 * `space-cloud-api.ts` (its rules, gathered as `apiRules`):
 *
 *   * the views of folders, files and versions and the records made from
 *     them; a new folder and a committed file;
 *   * the folder and file lists with the tag filter, the trash, a file's
 *     tags and the tag edit;
 *   * the folder tree: depth on create, moves into itself or too deep, what
 *     a folder delete takes along and which folders keep a file that stayed;
 *   * which keys a purge deletes, whether a key is still referenced, the
 *     archived copy of a file's state, the content hash binding;
 *   * delete requests, the provider chain and its non-secret result, the
 *     „Eigener PC" slots, the settings, a file's versions and retention, the
 *     storage key forms.
 *
 * Each case holds the core call the adapter makes (`call`) and the web's
 * answer as `JSON.stringify` gives it (`ret`); `stores` are the store texts
 * the cases ran on. Since 3835ct the rules are the core's
 * (`core/src/cards/cloud/house_api.rs`); the committed file is the web app's
 * behaviour from before (`core/tests/vectors_house_api.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const S = 'sp-haus-1';
const OTHER = 'sp-haus-2';
const iso = (ms: number) => new Date(ms).toISOString();
const STORES = ['aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_index_versions', 'aregoland_space_index_tags', 'aregoland_space_index_settings', 'aregoland_space_index_delete_requests', 'aregoland_space_cloud_folder_secrets'];

export async function build() {
  const env = installEnv('house-api-vectors-3835');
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
    // Loaded before anything is seeded: spaces-domain migrates the stored houses on load.
    const api = await import('../../../src/app/lib/space-cloud-api');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const sec = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const R = api.apiRules;
    const ls = globalThis.localStorage;
    const NOW = FIXED_NOW;
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    /** A core call: members whose value is `undefined` are left out. */
    const F = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const ME = 'dev-me';
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    const cases: Array<{ name: string; call: Record<string, unknown>; ret: string | null; at: number }> = [];
    /** The store texts each case ran on: a new snapshot whenever they changed. */
    const snapshots: Array<Record<string, string | null>> = [];
    const snapshot = (): number => {
      const now = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      const last = snapshots[snapshots.length - 1];
      if (!last || JSON.stringify(last) !== JSON.stringify(now)) snapshots.push(now);
      return snapshots.length - 1;
    };
    const c = (name: string, call: Record<string, unknown>, ret: unknown) => cases.push({ name, call, ret: J(ret), at: snapshot() });
    const ts = (h: number) => iso(NOW - h * 3_600_000);
    const save = (kind: string, r: Record<string, unknown>) => idx.internalSaveSpaceRecord(kind as never, { updatedAt: ts(5), ...r } as never);

    // ── views and records (pure) ──
    const fileRec = { spaceId: S, id: 'fi-v', updatedAt: ts(4), folderId: 'fo-a', name: 'Plan.pdf', mimeType: 'application/pdf', sizeBytes: 12, storageProvider: 'custom-s3', storageKey: `space-cloud/${S}/fi-v`, createdByDeviceId: ME, createdAt: ts(4), mlsEpoch: null, folderKeyId: 'g-1', deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null };
    const recs: Array<[string, Record<string, unknown>]> = [
      ['a full file', { ...fileRec, contentAt: ts(3), contentHash: 'a'.repeat(64) }],
      ['a file without content time or hash', fileRec],
      ['an older file without the later fields', { spaceId: S, id: 'fi-old', folderId: 'fo-a', name: 'alt', storageKey: 'k' }],
    ];
    for (const [name, r] of recs) {
      c(`file view: ${name}`, { q: 'fileView', record: J(r), tags: J(['rot', 'blau']) }, R.fileView(r as never, ['rot', 'blau']));
      const view = R.fileView(r as never, []);
      c(`file record: ${name}`, { q: 'fileRecord', view: J(view) }, R.fileRecord(view));
    }
    const fileViews: Array<[string, Record<string, unknown>]> = [
      ['no creation time', { owner_space_id: S, id: 'x', folder_id: 'f', name: 'n', created_at: '' }],
      ['an empty hash', { owner_space_id: S, id: 'x', created_at: ts(1), content_hash: '' }],
      ['nulls kept', { owner_space_id: S, id: 'x', created_at: ts(1), mls_epoch: 3, deleted_at: ts(0), retention_mode: 'count', retention_value: 2 }],
    ];
    for (const [name, v] of fileViews) c(`file record: ${name}`, { q: 'fileRecord', view: J(v) }, R.fileRecord(v as never));
    const folderRec = { spaceId: S, id: 'fo-v', updatedAt: ts(2), parentFolderId: null, name: 'Oben', createdByDeviceId: ME, createdAt: ts(3) };
    c('folder view', { q: 'folderView', record: J(folderRec) }, R.folderView(folderRec as never));
    for (const [name, v] of [
      ['with both times', R.folderView(folderRec as never)],
      ['no update time', { ...R.folderView(folderRec as never), updated_at: '' }],
      ['no time at all', { owner_space_id: S, id: 'fo-x', parent_folder_id: 'fo-v', name: 'x', created_by_device_id: ME }],
    ] as Array<[string, Record<string, unknown>]>) c(`folder record: ${name}`, { q: 'folderRecord', view: J(v) }, R.folderRecord(v as never));
    const verRec = { spaceId: S, id: 'v-x', fileId: 'fi-v', storageProvider: 'webdav', storageKey: 'k/v', mimeType: 'text/plain', sizeBytes: 3, mlsEpoch: 2, folderKeyId: null, createdByDeviceId: ME, createdAt: ts(9), archivedAt: ts(8), updatedAt: ts(8) };
    c('version view', { q: 'versionView', record: J(verRec) }, R.versionView(verRec as never));
    for (const [name, parent, title] of [['a top folder', null, 'Neu'], ['a subfolder', 'fo-a', 'Unter'], ['an empty name', null, '']] as Array<[string, string | null, string]>) {
      c(`new folder: ${name}`, { q: 'newFolder', spaceId: S, id: 'scfolder-1', parent: J(parent), name: J(title), actor: ME, now: iso(NOW) }, R.newFolder(S, 'scfolder-1', parent, title, ME, iso(NOW)));
    }
    const commit = { file_id: 'scfile-1', folder_id: 'fo-a', name: 'Bild.jpg', mime_type: 'image/jpeg', size_bytes: 99, storage_key: `space-cloud/${S}/scfile-1`, mls_epoch: 4, folder_key_id: 'g-2', content_hash: 'b'.repeat(64), deletable_after: ts(-24) };
    const commitBare = { file_id: 'scfile-2', folder_id: 'fo-a', name: 'x', mime_type: 'text/plain', size_bytes: 0, storage_key: `space-cloud/${S}/scfile-2`, content_hash: 'c'.repeat(64) };
    for (const [name, a] of [['every field', commit], ['the optional fields left out', commitBare]] as Array<[string, typeof commit]>) {
      c(`new file: ${name}`, { q: 'newFile', spaceId: S, actor: ME, now: iso(NOW), provider: 'webdav', args: J(a) }, R.newFile(S, ME, iso(NOW), 'webdav', a));
    }

    // ── the house index ──
    // A tree: fo-a ← fo-b ← fo-c, fo-d alone; a cycle ring-1 ↔ ring-2; a chain of 32 levels.
    save('folder', { spaceId: S, id: 'fo-a', parentFolderId: null, name: 'A', createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: S, id: 'fo-b', parentFolderId: 'fo-a', name: 'B', createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: S, id: 'fo-c', parentFolderId: 'fo-b', name: 'C', createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: S, id: 'fo-d', name: 'D (no parent field)', createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: S, id: 'ring-1', parentFolderId: 'ring-2', name: 'R1', createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: S, id: 'ring-2', parentFolderId: 'ring-1', name: 'R2', createdByDeviceId: ME, createdAt: ts(9) });
    for (let i = 1; i <= 32; i++) save('folder', { spaceId: S, id: `d${i}`, parentFolderId: i === 1 ? null : `d${i - 1}`, name: `d${i}`, createdByDeviceId: ME, createdAt: ts(9) });
    save('folder', { spaceId: OTHER, id: 'fo-x', parentFolderId: null, name: 'X', createdByDeviceId: ME, createdAt: ts(9) });
    const file = (id: string, folderId: string, extra: Record<string, unknown> = {}) => save('file', { spaceId: S, id, folderId, name: id, mimeType: 'text/plain', sizeBytes: 3, storageProvider: 'custom-s3', storageKey: `space-cloud/${S}/${id}`, createdByDeviceId: ME, createdAt: ts(8), ...extra });
    file('fi-1', 'fo-a');
    file('fi-2', 'fo-a', { deletedAt: ts(1) });
    file('fi-3', 'fo-b', { storageKey: `space-cloud/${S}/shared` });
    file('fi-4', 'fo-c', { storageKey: `space-cloud/${S}/shared` });
    file('fi-5', 'fo-c', { retentionMode: 'count', retentionValue: 3, contentHash: 'd'.repeat(64) });
    file('fi-6', 'fo-d', { storageKey: '' });
    save('file', { spaceId: OTHER, id: 'fi-x', folderId: 'fo-x', name: 'x', storageKey: `space-cloud/${S}/fi-1`, createdByDeviceId: ME, createdAt: ts(8) });
    const version = (id: string, fileId: string, key: string, archivedAt: string) => save('fileVersion', { spaceId: S, id, fileId, storageProvider: 'custom-s3', storageKey: key, mimeType: 'text/plain', sizeBytes: 2, createdByDeviceId: ME, createdAt: ts(10), archivedAt });
    version('v-1', 'fi-1', `space-cloud/${S}/fi-1/v-1`, ts(7));
    version('v-2', 'fi-1', `space-cloud/${S}/fi-1/v-2`, ts(6));
    version('v-3', 'fi-1', `space-cloud/${S}/shared`, ts(6)); // the same time as v-2, a key another file uses
    version('v-4', 'fi-5', `space-cloud/${S}/fi-5`, ts(5)); // the current state already archived
    const tag = (fileId: string, t: string) => save('fileTag', { spaceId: S, id: `${fileId}:${t}`, fileId, tag: t });
    tag('fi-1', 'rot'); tag('fi-1', 'Blau'); tag('fi-3', 'ROT'); tag('fi-1', 'ärger'); tag('fi-1', 'Zebra');

    // lists
    for (const [name, parent] of [['top level', null], ['under fo-a', 'fo-a'], ['under fo-c', 'fo-c'], ['under nothing known', 'fo-nix']] as Array<[string, string | null]>) {
      c(`folders: ${name}`, { q: 'folders', spaceId: S, parent: J(parent) }, R.folders(S, parent));
    }
    for (const [name, folder, t] of [['fo-a', 'fo-a', undefined], ['fo-a, empty tag', 'fo-a', ''], ['fo-a, tag rot', 'fo-a', 'rot'], ['fo-a, tag „ ROT “', 'fo-a', ' ROT '], ['fo-a, tag grün', 'fo-a', 'grün'], ['fo-b, tag rot', 'fo-b', 'rot'], ['fo-c', 'fo-c', undefined], ['the other house\'s folder', 'fo-x', undefined]] as Array<[string, string, string | undefined]>) {
      c(`files: ${name}`, F({ q: 'files', spaceId: S, folderId: J(folder), tag: J(t) }), R.files(S, folder, t));
    }
    c('trash', { q: 'trash', spaceId: S }, R.trash(S));
    for (const f of ['fi-1', 'fi-3', 'fi-nix']) c(`tags of ${f}`, { q: 'tags', spaceId: S, fileId: J(f) }, R.tags(S, f));
    const diffs: Array<[string[], string[]]> = [
      [['rot', 'blau'], ['rot', 'grün']], [['Rot'], [' rot ']], [[], ['a', 'A', ' a']], [['x', 'y'], []], [['ÄRGER'], ['ärger']], [[' '], [' b　']],
    ];
    for (const [o, n] of diffs) c(`tag edit ${JSON.stringify(o)} → ${JSON.stringify(n)}`, { q: 'tagDiff', old: J(o), new: J(n) }, R.tagDiff(o, n));

    // the tree
    for (const [name, parent] of [['at the top', null], ['under fo-c', 'fo-c'], ['under level 30', 'd30'], ['under level 31', 'd31'], ['under level 32', 'd32'], ['under a cycle', 'ring-1'], ['under an unknown folder', 'fo-nix']] as Array<[string, string | null]>) {
      c(`create ${name}`, { q: 'createOk', spaceId: S, parent: J(parent) }, R.createOk(S, parent));
    }
    for (const [name, folder, parent] of [
      ['fo-b to the top', 'fo-b', null], ['fo-a into itself', 'fo-a', 'fo-a'], ['fo-a below itself', 'fo-a', 'fo-c'], ['fo-d under fo-c', 'fo-d', 'fo-c'],
      ['fo-a under level 29 (three deep)', 'fo-a', 'd29'], ['fo-a under level 30 (three deep)', 'fo-a', 'd30'], ['d2 under fo-c', 'd2', 'fo-c'], ['into a cycle', 'fo-d', 'ring-2'],
    ] as Array<[string, string, string | null]>) {
      c(`move ${name}`, { q: 'moveCheck', spaceId: S, folderId: J(folder), parent: J(parent) }, R.moveCheck(S, folder, parent));
    }
    for (const f of ['fo-a', 'fo-c', 'ring-1', 'fo-nix']) c(`subtree of ${f}`, { q: 'subtree', spaceId: S, folderId: J(f) }, R.subtree(S, f));
    const subA = R.subtree(S, 'fo-a');
    c('files of fo-a\'s subtree', { q: 'subtreeFiles', spaceId: S, subtree: J(subA) }, R.subtreeFiles(S, subA));
    for (const [name, from, keep] of [['a file in fo-c stays', 'fo-c', []], ['then one in fo-b', 'fo-b', ['fo-c', 'fo-b', 'fo-a']], ['one in fo-b first', 'fo-b', []], ['outside the subtree', 'fo-d', []]] as Array<[string, string, string[]]>) {
      c(`keep: ${name}`, { q: 'keepUp', spaceId: S, from: J(from), subtree: J(subA), keep: J(keep) }, R.keepUp(S, from, subA, keep));
    }

    // bytes
    const rec = (id: string) => idx.readSpaceRecord('file', id) as never;
    for (const f of ['fi-1', 'fi-3', 'fi-5', 'fi-6']) c(`purge keys of ${f}`, { q: 'purgeKeys', spaceId: S, file: J(rec(f)) }, R.purgeKeys(S, rec(f)));
    for (const [name, key, ex] of [
      ['a key two files use, except one', `space-cloud/${S}/shared`, { fileId: 'fi-3' }], ['a version key, except its version', `space-cloud/${S}/fi-1/v-1`, { versionId: 'v-1' }],
      ['an unknown key', `space-cloud/${S}/nix`, {}], ['the other house\'s copy does not count', `space-cloud/${S}/fi-1`, { fileId: 'fi-1' }],
    ] as Array<[string, string, { fileId?: string; versionId?: string }]>) {
      c(`referenced: ${name}`, F({ q: 'referenced', spaceId: S, storageKey: J(key), exceptFileId: J(ex.fileId), exceptVersionId: J(ex.versionId) }), R.referenced(S, key, ex));
    }
    for (const [f, key] of [['fi-5', `space-cloud/${S}/fi-5`], ['fi-1', `space-cloud/${S}/fi-1`], ['fi-1', `space-cloud/${S}/shared`]]) {
      c(`archived ${f} ${key}`, { q: 'archived', spaceId: S, fileId: J(f), storageKey: J(key) }, R.archived(S, f, key));
    }
    for (const [name, prev] of [
      ['with content time, hash and proof', { ...(rec('fi-5') as object), contentAt: ts(2), createProof: { sig: 'p' } }],
      ['without them', rec('fi-1')],
    ] as Array<[string, Record<string, unknown>]>) {
      c(`archive copy: ${name}`, { q: 'archiveRecord', spaceId: S, id: 'cfilever-1', fileId: J(prev.id), prev: J(prev), now: iso(NOW) }, R.archiveRecord(S, 'cfilever-1', prev.id as string, prev as never, iso(NOW)));
    }
    for (const [name, r, key, h] of [
      ['a first hash', rec('fi-1'), `space-cloud/${S}/fi-1`, 'e'.repeat(64)], ['already has one', rec('fi-5'), `space-cloud/${S}/fi-5`, 'e'.repeat(64)],
      ['another body', rec('fi-1'), `space-cloud/${S}/other`, 'e'.repeat(64)], ['upper case', rec('fi-1'), `space-cloud/${S}/fi-1`, 'E'.repeat(64)], ['too short', rec('fi-1'), `space-cloud/${S}/fi-1`, 'e'.repeat(63)],
    ] as Array<[string, never, string, string]>) {
      c(`content hash: ${name}`, { q: 'contentHashOk', record: J(r), storageKey: J(key), contentHash: J(h) }, R.contentHashOk(r, key, h));
    }

    // delete requests
    for (const [name, why] of [['with a reason', 'Bitte löschen'], ['no reason', ''], ['a reason of 600', 'x'.repeat(600)]]) {
      c(`delete request: ${name}`, { q: 'newDeleteRequest', spaceId: S, id: 'req-1', now: iso(NOW), spaceFileId: J('fi-1'), requestedBy: ME, reason: J(why) }, R.newDeleteRequest(S, 'req-1', iso(NOW), 'fi-1', ME, why));
    }
    const req = R.newDeleteRequest(S, 'req-2', ts(2), 'fi-3', 'dev-member', 'DSGVO');
    for (const [name, accept, why] of [['accepted', true, 'ok'], ['rejected', false, 'y'.repeat(510)]] as Array<[string, boolean, string]>) {
      c(`decided: ${name}`, { q: 'decided', record: J(req), accept, actor: ME, now: iso(NOW), reason: J(why) }, R.decided(req, accept, ME, iso(NOW), why));
    }
    save('fileDeleteRequest', req as never);
    save('fileDeleteRequest', R.decided(R.newDeleteRequest(S, 'req-3', ts(3), 'fi-1', 'dev-member', 'alt'), false, ME, ts(2), 'nein') as never);
    for (const all of [false, true]) c(`delete requests (${all ? 'all' : 'open'})`, { q: 'deleteRequests', spaceId: S, all }, R.deleteRequests(S, all));

    // the chain
    const s3 = { endpoint: 'https://s3.example', bucket: 'b', accessKey: 'AK', secretKey: 'SK' };
    sec.setSpaceFolderProviderSecret(S, 'fo-a', 1, 'webdav', { url: 'https://dav.example', username: 'u', password: 'PW' });
    sec.setSpaceFolderProviderSecret(S, 'fo-a', 0, 'custom-s3', s3);
    // „Eigener PC" slots carry no secret, so the store never takes them through a setter: laid in directly.
    const slots = JSON.parse(ls.getItem('aregoland_space_cloud_folder_secrets') ?? '[]') as unknown[];
    const desk = (folderId: string, position: number, config: Record<string, unknown>) => ({ id: `${S}:${folderId}:${position}`, spaceId: S, folderId, position, provider: 'aregoland-desktop', secrets: {}, config, updatedAt: ts(1) });
    slots.push(desk('fo-a', 2, { deviceId: 'pc-1', path: '/haus' }), desk('fo-a-x', 0, { deviceId: 'pc-9' }), desk('fo-a', 3, { path: '/ohne' }));
    ls.setItem('aregoland_space_cloud_folder_secrets', JSON.stringify(slots));
    sec.setSpaceFolderProviderSecret(OTHER, 'fo-a', 0, 'custom-s3', s3);
    for (const shell of [false, true]) {
      c(`chain of fo-a${shell ? ' (desktop shell)' : ''}`, { q: 'chain', spaceId: S, folderId: 'fo-a', desktopShell: shell }, R.chain(S, 'fo-a', shell));
    }
    c('chain of a folder without one', { q: 'chain', spaceId: S, folderId: 'fo-b', desktopShell: false }, R.chain(S, 'fo-b', false));
    const bound = [{ provider: 'custom-s3', config: s3 }, { provider: 'webdav', config: { url: 'https://dav.example', username: 'u', password: 'PW' } }, { provider: 'aregoland-desktop', config: { deviceId: 'pc-1' } }, { provider: 'custom-s3' }];
    for (const shell of [false, true]) {
      c(`chain set${shell ? ' (desktop shell)' : ''}`, { q: 'chainResult', spaceId: S, folderId: 'fo-a', bound: J(bound), desktopShell: shell }, R.chainResult(S, 'fo-a', bound, shell));
    }
    for (const f of ['fo-a', 'fo-b']) c(`„Eigener PC" slots of ${f}`, { q: 'desktopConfigs', spaceId: S, folderId: f }, R.desktopConfigs(S, f));

    // settings, versions, keys
    c('settings: none set', { q: 'settings', spaceId: S }, R.settings(S));
    c('versions of fi-1 (house default)', { q: 'versions', spaceId: S, fileId: J('fi-1') }, R.versions(S, 'fi-1'));
    c('versions of fi-5 (its own retention)', { q: 'versions', spaceId: S, fileId: J('fi-5') }, R.versions(S, 'fi-5'));
    c('versions of an unknown file', { q: 'versions', spaceId: S, fileId: J('fi-nix') }, R.versions(S, 'fi-nix'));
    save('settings', { spaceId: S, id: S, defaultRetentionMode: 'days', defaultRetentionValue: 30 });
    c('settings: 30 days', { q: 'settings', spaceId: S }, R.settings(S));
    c('versions of fi-1 (30 days)', { q: 'versions', spaceId: S, fileId: J('fi-1') }, R.versions(S, 'fi-1'));
    c('storage key of a file', { q: 'storageKey', spaceId: S, fileId: 'scfile-1' }, R.storageKey(S, 'scfile-1'));
    c('storage key of a version', { q: 'storageKey', spaceId: S, fileId: 'scfile-1', versionId: 'cfilever-1' }, R.storageKey(S, 'scfile-1', 'cfilever-1'));

    return {
      about: 'the house cloud\'s API rules (3835ct, card 10)',
      sources: ['src/app/lib/space-cloud-api.ts'],
      note: 'Each case ran on the store texts of `snapshots[at]`. `ret` is JSON.stringify of the web\'s answer.',
      now: NOW, space: S, cases, snapshots,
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
  if (ret('move fo-a below itself') !== '"folder_move_into_itself"') bad.push('house-api: a folder moved below itself');
  if (ret('create under level 32') !== 'false') bad.push('house-api: a 33rd level was allowed');
  if ((ret('chain set') ?? '').includes('SK')) bad.push('house-api: a secret in the chain answer');
  return bad;
}
