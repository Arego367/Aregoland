/**
 * Cloud index rules vectors (N2, 3835ah, card 10): the rules `cloud-api.ts`
 * applies to the local cloud index, written by the web app's own public
 * functions on a seeded index —
 *
 *   * the folder tree: children by the effective (cycle-broken) parent, a new
 *     folder and a move checked against an unknown parent, a cycle and the
 *     depth limit of 32, a moved folder losing its own offload filter, a
 *     folder deleted with its subtree;
 *   * files: a folder's files (not in the trash, tag filter regardless of
 *     case, newest first), the trash, restoring (its folder gone), a
 *     permanent delete and emptying the trash;
 *   * tags: setting a file's tags as a difference of old and new (trimmed,
 *     regardless of case), an empty tag refused;
 *   * versions and retention: the version list newest first, the effective
 *     rule (the file's own before the default), which old versions a rule
 *     removes (count, days);
 *   * the statistics (per type, per top folder, archived versions' bytes);
 *   * the settings: defaults, the rate limits read and set (rounded down,
 *     anything not positive is „unlimited").
 *
 * Providers without a client-side path (or with one but no way on this
 * device) need no network: their bytes are skipped, as the web does. Each
 * step records its answer and the index pots after it. Since 3835ah these
 * rules are the core's (`core/src/cards/cloud/index_rules.rs`); the committed
 * file is the web app's behaviour from before (`core/tests/vectors_cloud_api_rules.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const OWNER = 'AC-OWNER-3835-AH00-0000-0000-0000';
const POTS = {
  folder: 'aregoland_cloud_index_folders',
  file: 'aregoland_cloud_index_files',
  version: 'aregoland_cloud_index_versions',
  tag: 'aregoland_cloud_index_tags',
  settings: 'aregoland_cloud_index_settings',
};
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const T0 = FIXED_NOW;

const folder = (id: string, parent: string | null, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, updatedAt: iso(T0 - DAY), parentFolderId: parent, name, storageProvider: '', storageConfig: null, createdAt: T0 - 2 * DAY, ...extra });
const file = (id: string, folderId: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, updatedAt: iso(T0 - DAY), folderId, name, mimeType: 'image/jpeg', sizeBytes: 1000, storageProvider: 'onedrive', storageKey: `k-${id}`, createdAt: T0 - DAY, ...extra });
const version = (id: string, fileId: string, archivedDaysAgo: number, extra: Record<string, unknown> = {}) =>
  ({ id, updatedAt: iso(T0 - DAY), fileId, storageProvider: 'onedrive', storageKey: `k-${id}`, mimeType: 'image/jpeg', sizeBytes: 300, createdAt: iso(T0 - 10 * DAY), archivedAt: iso(T0 - archivedDaysAgo * DAY), ...extra });
const tag = (fileId: string, t: string) => ({ id: `${fileId}:${t}`, updatedAt: iso(T0 - DAY), fileId, tag: t });

function seed() {
  // A cycle (cyc-b ↔ cyc-a, both claim the other as parent) and a chain of 31.
  const chain = Array.from({ length: 31 }, (_, i) => folder(`deep-${String(i).padStart(2, '0')}`, i === 0 ? null : `deep-${String(i - 1).padStart(2, '0')}`, `Tief ${i}`));
  const folders = [
    folder('top-1', null, 'Fotos', { offloadFilter: { mime: 'image' } }),
    folder('top-2', null, 'Dokumente'),
    folder('sub-1', 'top-1', 'Urlaub'),
    folder('sub-2', 'sub-1', 'Strand'),
    folder('cyc-b', 'cyc-a', 'Kreis B'),
    folder('cyc-a', 'cyc-b', 'Kreis A'),
    folder('orphan', 'gone', 'Waise'),
    ...chain,
  ];
  const files = [
    file('f-1', 'top-1', 'a.jpg', { createdAt: T0 - 3 * DAY }),
    file('f-2', 'top-1', 'b.mp4', { mimeType: 'video/mp4', sizeBytes: 5000, createdAt: T0 - 2 * DAY }),
    file('f-3', 'sub-2', 'c.pdf', { mimeType: 'application/pdf', sizeBytes: 70 }),
    file('f-4', 'top-1', 'd.jpg', { deletedAt: iso(T0 - DAY) }),
    file('f-5', 'top-2', 'Link', { externalUrl: 'https://example.org', storageProvider: '', storageKey: '' }),
    file('f-6', 'sub-1', 'e.png', { mimeType: 'image/png', sizeBytes: 0, retentionMode: 'count', retentionValue: 1 }),
    file('f-7', 'gone-folder', 'f.jpg', { deletedAt: iso(T0 - DAY) }),
    file('f-8', 'cyc-a', 'g.jpg', { mimeType: '', sizeBytes: 9 }),
    file('f-9', 'top-2', 'h.jpg', { storageProvider: 's3', storageKey: 'shared-key', deletedAt: iso(T0) }),
    file('f-10', 'top-2', 'i.jpg', { storageProvider: 's3', storageKey: 'shared-key' }),
  ];
  const versions = [
    version('v-1', 'f-1', 1), version('v-2', 'f-1', 5), version('v-3', 'f-1', 3),
    version('v-4', 'f-6', 1), version('v-5', 'f-6', 2, { mimeType: 'video/mp4' }), version('v-6', 'f-2', 40, { archivedAt: 'kaputt' }),
  ];
  const tags = [tag('f-1', 'Urlaub'), tag('f-1', 'Meer'), tag('f-2', 'urlaub'), tag('f-3', 'Arbeit')];
  localStorage.setItem(POTS.folder, JSON.stringify(folders));
  localStorage.setItem(POTS.file, JSON.stringify(files));
  localStorage.setItem(POTS.version, JSON.stringify(versions));
  localStorage.setItem(POTS.tag, JSON.stringify(tags));
  localStorage.removeItem(POTS.settings);
}

type Step = { op: string } & Record<string, unknown>;
const STEPS: Step[] = [
  { op: 'listFolders', parent: null }, { op: 'listFolders', parent: 'top-1' }, { op: 'listFolders', parent: 'cyc-a' }, { op: 'listFolders', parent: 'cyc-b' }, { op: 'listFolders', parent: 'gone' },
  { op: 'listFiles', folder: 'top-1' }, { op: 'listFiles', folder: 'top-1', tag: '  URLAUB ' }, { op: 'listFiles', folder: 'top-1', tag: 'meer' }, { op: 'listFiles', folder: 'top-1', tag: 'nichts' }, { op: 'listFiles', folder: 'cyc-a' },
  { op: 'listTrash' },
  { op: 'stats' },
  { op: 'settings' }, { op: 'rates' },
  { op: 'versions', file: 'f-1' }, { op: 'versions', file: 'f-6' }, { op: 'versions', file: 'nope' },
  { op: 'createFolder', parent: 'gone', name: 'X' }, { op: 'createFolder', parent: 'deep-30', name: 'Zu tief' }, { op: 'createFolder', parent: 'deep-29', name: 'Gerade noch' }, { op: 'createFolder', parent: null, name: 'Oben' }, { op: 'createFolder', parent: 'cyc-b', name: 'Im Kreis' },
  { op: 'moveFolder', folder: 'top-1', parent: 'sub-2' }, { op: 'moveFolder', folder: 'top-1', parent: 'top-1' }, { op: 'moveFolder', folder: 'sub-1', parent: 'nope' }, { op: 'moveFolder', folder: 'top-2', parent: 'deep-30' }, { op: 'moveFolder', folder: 'sub-1', parent: 'deep-28' },
  { op: 'moveFolder', folder: 'top-1', parent: 'top-2' }, { op: 'listFolders', parent: 'top-2' }, { op: 'moveFolder', folder: 'top-1', parent: null }, { op: 'moveFolder', folder: 'cyc-a', parent: 'top-2' },
  { op: 'setTags', file: 'f-1', old: ['Urlaub', 'Meer'], new: [' urlaub ', 'Sonne', 'SONNE', ''] }, { op: 'setTags', file: 'f-3', old: ['Arbeit'], new: ['Arbeit'] }, { op: 'addTag', file: 'f-3', tag: '   ' },
  { op: 'restore', file: 'f-4' }, { op: 'restore', file: 'f-7' }, { op: 'restore', file: 'nope' }, { op: 'listTrash' },
  { op: 'setUploadRate', bps: 2048.9 }, { op: 'setDownloadRate', bps: -5 }, { op: 'rates' }, { op: 'setUploadRate', bps: 0 }, { op: 'setDownloadRate', bps: 100 }, { op: 'rates' }, { op: 'settings' },
  { op: 'setRetention', file: 'f-1', mode: 'days', value: 4 }, { op: 'versions', file: 'f-1' },
  { op: 'setSettings', mode: 'count', value: 1 }, { op: 'versions', file: 'f-1' }, { op: 'versions', file: 'f-6' }, { op: 'versions', file: 'f-2' }, { op: 'settings' }, { op: 'stats' },
  { op: 'purge', file: 'f-9' }, { op: 'emptyTrash' }, { op: 'listTrash' },
  { op: 'deleteFolder', folder: 'sub-1' }, { op: 'listFolders', parent: 'top-1' }, { op: 'deleteFolder', folder: 'nope' }, { op: 'stats' },
];

export async function build() {
  const env = installEnv('cloud-api-rules-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: OWNER, displayName: 'Prüfgerät' }));
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const ds = await import('../../../src/app/lib/device-sync');
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async () => {};
    const idx = await import('../../../src/app/lib/cloud-index-sync');
    await idx.initCloudIndexSync();
    const api = await import('../../../src/app/lib/cloud-api');
    seed();
    const pots = () => Object.fromEntries(Object.entries(POTS).map(([k, key]) => [k, localStorage.getItem(key)]));
    // The seeded index (the fixture, as stored): the replay starts from it.
    const seeded = pots();
    const SK = null as never;
    const steps = [];
    let before = JSON.stringify(pots());
    for (const [i, s] of STEPS.entries()) {
      clock = T0 + i * 1000;
      events.length = 0;
      let ret: unknown;
      try {
        switch (s.op) {
          case 'listFolders': ret = (await api.listFolders(OWNER, s.parent as string | null)).map((f) => `${f.id}<${f.parent_folder_id}>`); break;
          case 'listFiles': ret = (await api.listFiles(OWNER, s.folder as string, s.tag as string | undefined)).map((f) => `${f.id}[${(f.tags ?? []).join(',')}]`); break;
          case 'listTrash': ret = (await api.listTrashFiles(OWNER)).map((f) => f.id); break;
          case 'stats': ret = JSON.stringify(await api.getCloudStats(OWNER)); break;
          case 'settings': ret = JSON.stringify(await api.getCloudSettings(OWNER)); break;
          case 'rates': ret = [api.getUploadRateLimitBytesPerSec(), api.getDownloadRateLimitBytesPerSec()]; break;
          case 'versions': { const v = await api.getFileVersions(OWNER, s.file as string); ret = JSON.stringify({ current: v.current.id, versions: v.versions.map((x) => x.id), retention: v.retention }); break; }
          case 'createFolder': { const f = await api.createFolder(SK, OWNER, s.name as string, s.parent as string | null); ret = `ok<${f.parent_folder_id}>`; break; }
          case 'moveFolder': { const f = await api.moveFolder(SK, OWNER, s.folder as string, s.parent as string | null); ret = `ok<${f.parent_folder_id}>`; break; }
          case 'setTags': ret = await api.setFileTags(SK, OWNER, s.file as string, s.old as string[], s.new as string[]); break;
          case 'addTag': ret = await api.addFileTag(SK, OWNER, s.file as string, s.tag as string); break;
          case 'restore': await api.restoreFile(SK, OWNER, s.file as string); ret = 'ok'; break;
          case 'setUploadRate': ret = JSON.stringify(await api.setCloudUploadRateLimit(SK, OWNER, s.bps as number)); break;
          case 'setDownloadRate': ret = JSON.stringify(await api.setCloudDownloadRateLimit(SK, OWNER, s.bps as number)); break;
          case 'setRetention': { const f = await api.setFileRetention(SK, OWNER, s.file as string, s.mode as never, s.value as number); ret = `${f.retention_mode}:${f.retention_value}`; break; }
          case 'setSettings': ret = JSON.stringify(await api.setCloudSettings(SK, OWNER, s.mode as never, s.value as number)); break;
          case 'purge': await api.purgeFile(SK, OWNER, s.file as string); ret = 'ok'; break;
          case 'emptyTrash': ret = JSON.stringify(await api.emptyTrash(SK, OWNER)); break;
          case 'deleteFolder': await api.deleteFolder(SK, OWNER, s.folder as string); ret = 'ok'; break;
          default: throw new Error(`no op ${s.op}`);
        }
      } catch (e) {
        ret = { throws: (e as Error).message };
      }
      const now = JSON.stringify(pots());
      // The pots only when they changed; folder ids minted fresh are named by place.
      steps.push({ ...s, at: iso(clock), ret, events: [...events], pots: now === before ? null : pots() });
      before = now;
    }
    return { about: "cloud-api.ts's index rules (3835ah, card 10): folder tree, files and trash, tags, versions and retention, statistics, settings", owner: OWNER, seeded, steps };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const move = doc.steps.find((s) => s.op === 'moveFolder' && s.folder === 'top-1' && s.parent === 'sub-2');
  if (!move || JSON.stringify(move.ret) !== JSON.stringify({ throws: 'move_cycle' })) bad.push('cloud-api-rules: a move into a descendant was not refused');
  return bad;
}
