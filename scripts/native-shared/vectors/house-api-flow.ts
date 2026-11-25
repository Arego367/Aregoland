/**
 * House cloud API flow vectors (N2, 5201e, card 10 10.57): what the web
 * app's `space-cloud-api.ts` does around its rules (`house-api.json` holds
 * the rules themselves), driven through its exported functions:
 *
 *   * tags — trimmed, an empty one refused, the record id, a tag edit as
 *     removals then additions;
 *   * delete requests — made, refused for another house or an unknown id,
 *     rejected, accepted (the bytes first: refused for a provider without
 *     a path, then the file, its tags and versions out of the index);
 *   * the provider chain — only the founder or a delegate sets it, an "own
 *     PC" entry keeps its binding;
 *   * upload targets — seeded on a bridge from its slots, minted without a
 *     chain on a member, for a file and a version;
 *   * the upload chain — a full storage moves on, a failed direct upload
 *     falls through, a server URL answered, an empty chain;
 *   * versions — committed (the old state archived once), restored, deleted
 *     (the bytes only when nothing else points at them), a provider without
 *     a path refused;
 *   * the trash, its emptying, and a folder delete that could not finish.
 *
 * Sends go through the real `sendSpaceSync` with a stand-in seal; the
 * storage is a stand-in server. Since 5201e these rules are the core's
 * (part `houseApi`); the committed file is the web app's behaviour from
 * before (`core/tests/vectors_house_api_flow.rs`).
 */
import { register } from 'node:module';
import { installEnv, FIXED_NOW } from './env';

const S = 'sp-api-1';
const OTHER = 'sp-api-2';
const iso = (ms: number) => new Date(ms).toISOString();

let hooked = false;
function hookSeal() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-traffic-seal.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-sync-crypto(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

type Rec = Record<string, unknown>;

export async function build() {
  hookSeal();
  const env = installEnv('house-api-flow-5201');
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
  const realFetch = g.fetch;
  const realWarn = console.warn;
  const realInfo = console.info;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  console.warn = () => undefined;
  console.info = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const api = await import('../../../src/app/lib/space-cloud-api');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const sec = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const ls = globalThis.localStorage;
    const ME = 'dev-api-me', M = 'dev-api-member', PC = 'dev-api-pc';
    const be = (who: string) => ls.setItem('aregoland_identity', JSON.stringify({ deviceId: who }));
    be(ME);
    ls.setItem('aregoland_spaces', JSON.stringify([
      { id: S, name: 'Haus', founderId: ME, members: [{ deviceId: ME, role: 'founder' }, { deviceId: M, role: 'member' }, { deviceId: PC, role: 'member' }] },
      { id: OTHER, name: 'Anderes', founderId: M, members: [{ deviceId: M, role: 'founder' }, { deviceId: ME, role: 'member' }] },
    ]));

    // Sends sealed (who and what), the storage answering per bucket.
    let sends: unknown[] = [];
    g.__houseTrafficSeal = (_my: string, to: string, p: Rec) => {
      sends.push([to, p.op ?? null, p.record_kind ?? null, p.op === 'remove' ? p.record_id ?? null : (p.record as Rec | undefined)?.id ?? null]);
      return { sealed: to };
    };
    let storage: string[] = [];
    g.fetch = async (url: string, init?: { method?: string }) => {
      const u = String(url);
      if (u.endsWith('/space-sync')) return new Response('{}', { status: 200 });
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = u.replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0];
      storage.push(`${method} ${u.replace(/\?.*$/, '')}`);
      if (u.startsWith('https://upload.example/')) {
        const status = Number(path.split('/')[1]) || 200;
        return new Response(status >= 300 ? 'nein' : '', { status });
      }
      if (method === 'PUT' && path.startsWith('/full/')) return new Response('', { status: 507 });
      if (method === 'PUT' && path.startsWith('/locked/')) return new Response('', { status: 403 });
      if (method === 'DELETE' && path.startsWith('/broken/')) return new Response('', { status: 500 });
      return method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('', { status: 200, headers: { etag: '"e"' } });
    };

    const ts = iso(FIXED_NOW - 3_600_000);
    const at = { createdAt: ts, updatedAt: ts };
    for (const [id, parent] of [['fo-top', null], ['fo-sub', 'fo-top'], ['fo-2', null], ['fo-desk', null], ['fo-mix', null]] as const) {
      idx.internalSaveSpaceRecord('folder', { id, spaceId: S, parentFolderId: parent, name: id, createdByDeviceId: ME, ...at } as never);
    }
    const file = (id: string, folderId: string, provider: string, storageKey: string, extra: Rec = {}) => idx.internalSaveSpaceRecord('file', {
      id, spaceId: S, folderId, name: `${id}.txt`, mimeType: 'text/plain', sizeBytes: 3, storageProvider: provider, storageKey, createdByDeviceId: ME,
      mlsEpoch: null, folderKeyId: null, contentHash: 'aa', deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null,
      deletedAt: null, retentionMode: null, retentionValue: null, ...at, ...extra,
    } as never);
    const k1 = `space-cloud/${S}/fi-1`;
    file('fi-1', 'fo-top', 'custom-s3', k1);
    file('fi-od', 'fo-2', 'onedrive', `space-cloud/${S}/fi-od`);
    file('fi-sub', 'fo-sub', 'custom-s3', `space-cloud/${S}/fi-sub`);
    file('fi-mix-a', 'fo-mix', 'onedrive', `space-cloud/${S}/fi-mix-a`);
    file('fi-mix-b', 'fo-mix', 'webdav', `space-cloud/${S}/fi-mix-b`);
    const version = (id: string, fileId: string, storageKey: string, provider = 'custom-s3') => idx.internalSaveSpaceRecord('fileVersion', {
      id, spaceId: S, fileId, storageProvider: provider, storageKey, mimeType: 'text/plain', sizeBytes: 2, mlsEpoch: null, folderKeyId: null, contentHash: 'bb',
      createdByDeviceId: ME, createdAt: iso(FIXED_NOW - 7_200_000), archivedAt: ts, updatedAt: ts,
    } as never);
    version('v-1', 'fi-1', `${k1}/v-1`);
    version('v-2', 'fi-1', `${k1}/v-2`);
    version('v-shared', 'fi-sub', k1); // a version under the current file's key
    for (const tag of ['rot', 'blau']) idx.internalSaveSpaceRecord('fileTag', { spaceId: S, id: `fi-1:${tag}`, fileId: 'fi-1', tag, updatedAt: ts } as never);
    const s3 = (bucket: string) => ({ endpoint: 'https://s3.example', bucket, region: 'eu-central-1', accessKey: 'AK', secretKey: 'SK' });
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 0, 'custom-s3', s3('full'));
    sec.setSpaceFolderProviderSecret(S, 'fo-top', 1, 'custom-s3', s3('room'));
    sec.setSpaceFolderProviderSecret(S, 'fo-desk', 0, 'aregoland-desktop', { desktop_device_id: PC });

    /** The house's index as it reads after a step. */
    const view = () => ({
      file: idx.readSpaceRecords('file', S).map((r) => { const f = r as Rec; return `${f.id}|${f.folderId}|${f.storageProvider}|${f.storageKey}|${f.deletedAt ?? ''}|${f.contentHash ?? ''}|${f.updatedAt}`; }),
      fileVersion: idx.readSpaceRecords('fileVersion', S).map((r) => { const v = r as Rec; return `${v.id}|${v.fileId}|${v.storageKey}`; }),
      fileTag: idx.readSpaceRecords('fileTag', S).map((r) => (r as Rec).id),
      fileDeleteRequest: idx.readSpaceRecords('fileDeleteRequest', S).map((r) => { const d = r as Rec; return `${d.id}|${d.spaceFileId}|${d.status}|${d.decidedByDeviceId}|${d.decidedReason}`; }),
    });
    const steps: Rec[] = [];
    const settle = (ms = 20) => new Promise((res) => setTimeout(res, ms));
    const RAW = ['aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_index_versions', 'aregoland_space_index_tags',
      'aregoland_space_index_delete_requests', 'aregoland_sync_tombstones', 'aregoland_space_cloud_folder_secrets'];
    const step = async (name: string, f: () => unknown, extra: Rec = {}) => {
      sends = [];
      storage = [];
      // The stores the step ran on (the core's questions are asked on these).
      const before = Object.fromEntries(RAW.map((k) => [k, ls.getItem(k)]));
      let ret: unknown;
      try { ret = await f(); } catch (e) { ret = { throws: String(e instanceof Error ? e.message : e), kind: e instanceof Error ? e.name : typeof e, remaining: (e as { remaining?: number }).remaining ?? null }; }
      await settle();
      const v = view();
      steps.push({ name, ...extra, now: clock, before, ret: ret === undefined ? null : JSON.stringify(ret), sends, storage, index: v });
    };
    const key = {} as never;

    // ── A. tags ──
    await step('add a padded tag', () => api.addSpaceFileTag(key, ME, S, 'fi-1', '  gelb '));
    await step('add an empty tag', () => api.addSpaceFileTag(key, ME, S, 'fi-1', '   '));
    await step('remove a padded tag', () => api.removeSpaceFileTag(key, ME, S, 'fi-1', ' blau'));
    await step('remove an empty tag', () => api.removeSpaceFileTag(key, ME, S, 'fi-1', ''));
    await step('edit the tags', () => api.setSpaceFileTags(key, ME, S, 'fi-1', ['rot', 'gelb'], ['gelb', 'grün', ' grün ']));

    // ── B. delete requests ──
    clock += 1000;
    let reqA = '';
    await step('a member asks to delete', () => { be(M); try { reqA = api.createSpaceCloudFileDeleteRequest(S, 'fi-sub', 'DSGVO').request_id; return reqA; } finally { be(ME); } });
    let reqB = '';
    await step('a second request', () => { reqB = api.createSpaceCloudFileDeleteRequest(S, 'fi-od', 'bitte').request_id; return reqB; });
    let reqC = '';
    await step('a third request', () => { reqC = api.createSpaceCloudFileDeleteRequest(S, 'fi-1', '').request_id; return reqC; });
    await step('decide an unknown request', () => api.decideSpaceCloudFileDeleteRequest(ME, S, 'nix', 'accept', ''));
    await step('decide it as another house', () => api.decideSpaceCloudFileDeleteRequest(ME, OTHER, reqA, 'reject', ''));
    clock += 1000;
    await step('reject a request', () => api.decideSpaceCloudFileDeleteRequest(ME, S, reqA, 'reject', 'nein'));
    await step('accept one whose provider has no path', () => api.decideSpaceCloudFileDeleteRequest(ME, S, reqB, 'accept', ''));
    clock += 1000;
    await step('accept one: bytes, then the file, its tags and versions', () => api.decideSpaceCloudFileDeleteRequest(ME, S, reqC, 'accept', 'ok'));
    await step('the requests listed', () => [api.listSpaceCloudFileDeleteRequests(S), api.listSpaceCloudFileDeleteRequests(S, 'all')]);
    // fi-1 comes back for the next parts (the accepted request left deletion notes over its old versions).
    file('fi-1', 'fo-top', 'custom-s3', k1, { updatedAt: iso(clock + 1) });

    // ── C. the provider chain ──
    await step('a member sets the chain', () => api.setSpaceFolderProviderChain(key, M, S, 'fo-desk', [{ provider: 'custom-s3', config: s3('x') }]));
    await step('a member with a grant sets the chain', () => api.setSpaceFolderProviderChain(key, M, S, 'fo-2', [{ provider: 'custom-s3', config: s3('room') }], { v: 1 } as never));
    await step('the founder re-sorts an own-PC chain', () => api.setSpaceFolderProviderChain(key, ME, S, 'fo-desk', [{ provider: 'custom-s3', config: s3('room') }, { provider: 'aregoland-desktop', config: {} }]));
    await step('the chain read', () => api.getSpaceFolderProviderChain(ME, S, 'fo-desk'));

    // ── D. upload targets ──
    await step('an upload target on the bridge', () => api.getSpaceUploadUrl(key, ME, S, 'fo-sub'));
    await step('an upload target where this device has no slot', () => api.getSpaceUploadUrl(key, ME, S, 'fo-mix'));
    await step('a version target on the bridge', () => api.getSpaceFileVersionUploadUrl(key, ME, S, 'fi-1', 'text/plain'));
    await step('a version target of a file with no path', () => api.getSpaceFileVersionUploadUrl(key, ME, S, 'fi-od', 'text/plain'));
    await step('a version target of an unknown file', () => api.getSpaceFileVersionUploadUrl(key, ME, S, 'fi-nix', 'text/plain'));

    // ── E. the upload chain ──
    const blob = () => new Blob([new Uint8Array([1, 2, 3])], { type: 'text/plain' });
    const cand = (position: number, provider: string, storageKey: string, url = '') => ({ position, provider, storage_key: storageKey, upload_url: url });
    const ctx = { spaceId: S, folderId: 'fo-top' };
    await step('an empty chain', () => api.uploadBlobToSpaceChain([], blob(), 'text/plain', ctx));
    await step('a full storage, then the next slot', () => api.uploadBlobToSpaceChain([cand(0, 'custom-s3', `space-cloud/${S}/up-1`), cand(1, 'custom-s3', `space-cloud/${S}/up-1`)], blob(), 'text/plain', ctx));
    await step('only the full storage', () => api.uploadBlobToSpaceChain([cand(0, 'custom-s3', `space-cloud/${S}/up-2`)], blob(), 'text/plain', ctx));
    sec.setSpaceFolderProviderSecret(S, 'fo-2', 0, 'custom-s3', s3('locked'));
    await step('a refused direct upload falls through to the next', () => api.uploadBlobToSpaceChain([cand(0, 'custom-s3', `space-cloud/${S}/up-3`), cand(0, 'custom-s3', `space-cloud/${S}/up-3`, 'https://upload.example/200/x')], blob(), 'text/plain', { spaceId: S, folderId: 'fo-2' }));
    await step('server URLs: full, then taken', () => api.uploadBlobToSpaceChain([cand(0, 'onedrive', 'k-a', 'https://upload.example/507/a'), cand(1, 'onedrive', 'k-b', 'https://upload.example/201/b')], blob(), 'text/plain'));
    await step('a server URL refusing', () => api.uploadBlobToSpaceChain([cand(0, 'onedrive', 'k-c', 'https://upload.example/403/c'), cand(1, 'onedrive', 'k-d', 'https://upload.example/200/d')], blob(), 'text/plain'));
    await step('no URL and no direct way', () => api.uploadBlobToSpaceChain([cand(0, 'onedrive', 'k-e')], blob(), 'text/plain'));

    // ── F. versions ──
    clock += 1000;
    const freshVersion = (id: string, fileId: string, storageKey: string, provider = 'custom-s3') => idx.internalSaveSpaceRecord('fileVersion', {
      id, spaceId: S, fileId, storageProvider: provider, storageKey, mimeType: 'text/plain', sizeBytes: 2, mlsEpoch: null, folderKeyId: null, contentHash: 'dd',
      createdByDeviceId: ME, createdAt: iso(clock - 60_000), archivedAt: iso(clock - 60_000), updatedAt: iso(clock),
    } as never);
    freshVersion('v-a', 'fi-1', `${k1}/v-a`);
    freshVersion('v-b', 'fi-1', `${k1}/v-b`);
    freshVersion('v-twin', 'fi-1', `${k1}/v-a`);
    const commit = (name: string, storageKey: string, provider = 'custom-s3', fileId = 'fi-1') => step(name, () => api.commitSpaceFileVersion(key, ME, S, {
      file_id: fileId, version_id: 'v-new', storage_key: storageKey, mime_type: 'text/plain', size_bytes: 4, storage_provider: provider, content_hash: 'cc',
    }));
    await commit('commit a new version: the old state archived', `${k1}/v-new`);
    clock += 1000;
    await commit('commit the same key again: nothing archived', `${k1}/v-new`);
    await commit('commit for a provider without a path', 'k-x', 'onedrive', 'fi-od');
    await commit('commit for an unknown file', 'k-y', 'custom-s3', 'fi-nix');
    clock += 1000;
    await step('restore a version: the current one archived, the chosen one current', () => api.restoreSpaceFileVersion(key, ME, S, 'fi-1', 'v-a'));
    await step('restore an unknown version', () => api.restoreSpaceFileVersion(key, ME, S, 'fi-1', 'v-nix'));
    await step('restore on a provider without a path', () => api.restoreSpaceFileVersion(key, ME, S, 'fi-od', 'v-b'));
    await step('delete a version whose key the current file holds', () => api.deleteSpaceFileVersion(key, ME, S, 'fi-1', 'v-twin'));
    await step('delete a version: its bytes too', () => api.deleteSpaceFileVersion(key, ME, S, 'fi-1', 'v-b'));
    await step('delete an unknown version', () => api.deleteSpaceFileVersion(key, ME, S, 'fi-1', 'v-nix'));
    version('v-od', 'fi-od', 'k-od', 'onedrive');
    await step('delete a version of a provider without a path', () => api.deleteSpaceFileVersion(key, ME, S, 'fi-od', 'v-od'));

    // ── G. the trash ──
    clock += 1000;
    await step('a file into the trash', () => api.deleteSpaceFile(key, ME, S, 'fi-sub'));
    await step('another into the trash', () => api.deleteSpaceFile(key, ME, S, 'fi-od'));
    await step('the trash listed', () => api.listSpaceTrashFiles(key, ME, S));
    await step('one back out of it', () => api.restoreSpaceFile(key, ME, S, 'fi-od'));
    await step('it in again', () => api.deleteSpaceFile(key, ME, S, 'fi-od'));
    clock += 1000;
    await step('empty the trash: one purged, one with no path stays', () => api.emptySpaceTrash(key, ME, S));
    await step('purge an unknown file', () => api.purgeSpaceFile(key, ME, S, 'fi-nix'));

    // ── H. a folder delete that cannot finish ──
    await step('delete a folder: one reason', () => api.deleteSpaceFolder(key, ME, S, 'fo-2'));
    await step('delete a folder: two reasons', () => api.deleteSpaceFolder(key, ME, S, 'fo-mix'));

    return {
      about: 'what the house cloud API does around its rules (5201e, card 10 10.57)',
      sources: ['src/app/lib/space-cloud-api.ts'],
      note: '`ret` is JSON.stringify of the answer (a throw as {throws, kind, remaining}); `sends` the sealed index messages [to, op, kind, id]; `storage` the stand-in storage requests; `index` the house index after the step.',
      now: FIXED_NOW, space: S, otherSpace: OTHER, me: ME, member: M, pc: PC, steps,
    };
  } finally {
    g.fetch = realFetch;
    console.warn = realWarn;
    console.info = realInfo;
    win.dispatchEvent = realDispatch;
    delete g.__houseTrafficSeal;
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((s) => s.name === name) as Rec | undefined;
  if (!String(st('a member sets the chain')?.ret ?? '').includes('chain_not_allowed')) bad.push('house-api-flow: a member set the chain');
  if (!String(st('add an empty tag')?.ret ?? '').includes('empty tag')) bad.push('house-api-flow: an empty tag was taken');
  return bad;
}
