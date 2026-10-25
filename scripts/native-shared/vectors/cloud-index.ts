/**
 * Cloud index vectors (N2, 3642 card 10; `Doku/10 Cloud Module.md` „Cloud
 * index local", 10.6, 10.1): the user cloud's metadata index and the view
 * mode of a folder as the web app keeps them, written by the web app's own
 * functions —
 *
 *   * the seven pots `aregoland_cloud_index_*` and the deletion notes
 *     `aregoland_sync_tombstones` after every step of `cloud-index-sync.ts`:
 *     reading (broken JSON = empty, a stored non-list or a `null` entry throws
 *     as the web code did), last-write-wins with the deletion notes
 *     (resurrection, removal is final for folders/files/versions), store
 *     first then announce, the user writers that stamp a missing `updatedAt`
 *     and hand the record to the sync engine (`sent`: what went out), and a
 *     store that refuses — each with its answer and the window events fired;
 *   * `cloud-folder-mode.ts`: the override per folder, the guess from the
 *     MIME mix, the effective mode and the bookmark mode of the top folder.
 *
 * The clock is set per step (`now`). Records a caller builds are carried as
 * their JSON TEXT (the file sorts object members, the store keeps the
 * caller's order); a top-level member whose value is the text `"\u0000undef"`
 * stands for a member that is there with the value `undefined`. Answers that
 * are records are their JSON text.
 *
 * Since 3642 (card 10) these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's behaviour
 * from before the switch, which the core must keep
 * (`core/tests/vectors_cloud_index.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const UNDEF = '\u0000undef';

const KEYS = [
  'aregoland_cloud_index_folders',
  'aregoland_cloud_index_files',
  'aregoland_cloud_index_versions',
  'aregoland_cloud_index_tags',
  'aregoland_cloud_index_replicas',
  'aregoland_cloud_index_settings',
  'aregoland_cloud_index_providers',
  'aregoland_sync_tombstones',
] as const;
const MODE_PREFIX = 'aregoland.cloud.folderMode.v1.';

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** A caller-built record: JSON text, `UNDEF` members as `undefined` in place. */
function record(text: string): Record<string, unknown> {
  const v = JSON.parse(text) as unknown;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(v)) if ((v as Record<string, unknown>)[k] === UNDEF) (v as Record<string, unknown>)[k] = undefined;
  }
  return v as Record<string, unknown>;
}

const folder = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: 'f-1', updatedAt: iso(T0), parentFolderId: null, name: 'Fotos', storageProvider: 's3',
  storageConfig: null, createdAt: T0, ...over,
});
const file = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: 'file-1', updatedAt: iso(T0), folderId: 'f-1', name: 'Bild.jpg', mimeType: 'image/jpeg', sizeBytes: 1234,
  storageProvider: 's3', storageKey: 'k/1', createdAt: T0, ...over,
});
const tag = (over: Record<string, unknown> = {}) => JSON.stringify({ id: 'file-1:urlaub', updatedAt: iso(T0), fileId: 'file-1', tag: 'urlaub', ...over });

const SCENARIOS: Scenario[] = [
  {
    name: 'last-write-wins',
    steps: [
      { op: 'read', now: T0, kind: 'folder' },
      { op: 'readOne', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'saveIn', now: T0 + MIN, kind: 'folder', record: folder({ name: 'Gleich alt' }) },
      { op: 'saveIn', now: T0 + MIN, kind: 'folder', record: folder({ name: 'Älter', updatedAt: iso(T0 - MIN) }) },
      { op: 'saveIn', now: T0 + MIN, kind: 'folder', record: folder({ name: 'Neuer', updatedAt: iso(T0 + MIN) }) },
      { op: 'saveIn', now: T0 + MIN, kind: 'folder', record: folder({ id: 'f-2', name: 'Zweiter', parentFolderId: 'f-1', bookmarkMode: true, offloadFilter: { kinds: ['photo'], extensions: [] } }) },
      { op: 'readOne', now: T0 + MIN, kind: 'folder', id: 'f-2' },
      { op: 'readOne', now: T0 + MIN, kind: 'folder', id: 'gibt-es-nicht' },
      // A zone offset and a date-only stamp, as Date.parse reads them.
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ name: 'Zone', updatedAt: '2026-10-21T14:02:00+02:00' }) },
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ name: 'Nur Datum', updatedAt: '2026-10-22' }) },
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ name: 'Kein Datum', updatedAt: 'kein Datum' }) },
      // Missing / empty stamps count as epoch: they lose against any stamp, and tie with each other.
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ id: 'f-3', updatedAt: UNDEF }) },
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ id: 'f-3', updatedAt: '', name: 'Leer' }) },
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ id: 'f-3', name: 'Mit Stempel' }) },
      // Member order of the caller, a lone surrogate, an undefined member.
      { op: 'saveIn', now: T0 + 3 * MIN, kind: 'file', record: '{"name":"\\ud83d","id":"file-1","updatedAt":"2026-10-21T12:00:00.000Z","folderId":"f-1","deletedAt":"\\u0000undef","sizeBytes":0.5}' },
      { op: 'saveIn', now: T0 + 3 * MIN, kind: 'file', record: file({ id: 'file-2', contentAt: null, previewStorageKey: 'p/2' }) },
      { op: 'removeIn', now: T0 + 4 * MIN, kind: 'file', id: 'file-2' },
      { op: 'removeIn', now: T0 + 4 * MIN, kind: 'file', id: 'file-2' },
      { op: 'removeIn', now: T0 + 4 * MIN, kind: 'file', id: 'file-1' },
      { op: 'read', now: T0 + 4 * MIN, kind: 'file' },
      { op: 'read', now: T0 + 4 * MIN, kind: 'folder' },
    ],
  },
  {
    name: 'deletion-notes',
    steps: [
      { op: 'save', now: T0, kind: 'folder', record: folder() },
      { op: 'remove', now: T0 + MIN, kind: 'folder', id: 'f-1' },
      // Removal is final for minted ids: even a newer edit stays out.
      { op: 'saveIn', now: T0 + 2 * MIN, kind: 'folder', record: folder({ updatedAt: iso(T0 + 2 * MIN) }) },
      { op: 'save', now: T0 + 3 * MIN, kind: 'file', record: file() },
      { op: 'remove', now: T0 + 4 * MIN, kind: 'file', id: 'file-1' },
      { op: 'saveIn', now: T0 + 5 * MIN, kind: 'file', record: file({ updatedAt: iso(T0 + 5 * MIN) }) },
      { op: 'save', now: T0 + 5 * MIN, kind: 'fileVersion', record: JSON.stringify({ id: 'v-1', fileId: 'file-1', storageProvider: 's3', storageKey: 'k/v1', mimeType: 'image/jpeg', sizeBytes: 9, createdAt: iso(T0), archivedAt: iso(T0 + MIN), updatedAt: UNDEF }) },
      { op: 'remove', now: T0 + 6 * MIN, kind: 'fileVersion', id: 'v-1' },
      { op: 'saveIn', now: T0 + 7 * MIN, kind: 'fileVersion', record: JSON.stringify({ id: 'v-1', fileId: 'file-1', updatedAt: iso(T0 + 7 * MIN) }) },
      // Tags keep plain last-write-wins: an older state stays out, a newer one lives again and clears the note.
      { op: 'save', now: T0 + 8 * MIN, kind: 'fileTag', record: tag({ updatedAt: UNDEF }) },
      { op: 'remove', now: T0 + 9 * MIN, kind: 'fileTag', id: 'file-1:urlaub' },
      { op: 'saveIn', now: T0 + 10 * MIN, kind: 'fileTag', record: tag({ updatedAt: iso(T0 + 8 * MIN) }) },
      { op: 'saveIn', now: T0 + 10 * MIN, kind: 'fileTag', record: tag({ updatedAt: iso(T0 + 9 * MIN) }) },
      { op: 'saveIn', now: T0 + 10 * MIN, kind: 'fileTag', record: tag({ updatedAt: iso(T0 + 10 * MIN) }) },
      { op: 'saveIn', now: T0 + 11 * MIN, kind: 'replica', record: JSON.stringify({ id: 'file-1:dev-a', updatedAt: iso(T0 + 11 * MIN), fileId: 'file-1', deviceId: 'dev-a', status: 'cached', deviceName: null }) },
      { op: 'remove', now: T0 + 12 * MIN, kind: 'replica', id: 'file-1:dev-a' },
      { op: 'saveIn', now: T0 + 13 * MIN, kind: 'replica', record: JSON.stringify({ id: 'file-1:dev-a', updatedAt: iso(T0 + 13 * MIN), fileId: 'file-1', deviceId: 'dev-a', status: 'dropped' }) },
      // A note set from outside (snapshot of a sibling), then a save over it.
      { op: 'raw', now: T0 + 14 * MIN, key: 'aregoland_sync_tombstones', value: JSON.stringify({ cloudidx_provider: { 'acc-1': T0 + 14 * MIN }, cal_event: { x: T0 } }) },
      { op: 'saveIn', now: T0 + 14 * MIN, kind: 'providerAccountRef', record: JSON.stringify({ id: 'acc-1', updatedAt: iso(T0 + 14 * MIN), provider: 'webdav', config: {} }) },
      { op: 'saveIn', now: T0 + 14 * MIN, kind: 'providerAccountRef', record: JSON.stringify({ id: 'acc-1', updatedAt: iso(T0 + 15 * MIN), provider: 'webdav', label: 'NAS', config: { url: 'https://nas' }, quotaBytes: null }) },
      // Numeric ids: the note's key is the id as text, the match stays strict.
      { op: 'saveIn', now: T0 + 15 * MIN, kind: 'fileTag', record: '{"id":5,"updatedAt":"2026-10-21T12:15:00.000Z","fileId":"x","tag":"y"}' },
      { op: 'removeIn', now: T0 + 15 * MIN, kind: 'fileTag', id: '5' },
      { op: 'remove', now: T0 + 16 * MIN, kind: 'fileTag', id: 'nie-da' },
    ],
  },
  {
    name: 'user-writers-stamp',
    steps: [
      { op: 'save', now: T0, kind: 'settings', record: JSON.stringify({ id: 'default', defaultRetentionMode: 'all', defaultRetentionValue: null }) },
      // An `updatedAt` member that is there but undefined keeps its slot.
      { op: 'save', now: T0 + MIN, kind: 'settings', record: JSON.stringify({ id: 'default', updatedAt: UNDEF, defaultRetentionMode: 'count', defaultRetentionValue: 3, uploadRateLimitBps: 0 }) },
      { op: 'save', now: T0 + 2 * MIN, kind: 'settings', record: JSON.stringify({ id: 'default', updatedAt: '', defaultRetentionMode: 'days', defaultRetentionValue: 30, downloadRateLimitBps: UNDEF }) },
      // A stamp of the caller is kept as it is, even an old one (then nothing applies, it is still sent).
      { op: 'save', now: T0 + 3 * MIN, kind: 'settings', record: JSON.stringify({ id: 'default', updatedAt: iso(T0), defaultRetentionMode: 'all', defaultRetentionValue: null }) },
      { op: 'save', now: T0 + 4 * MIN, kind: 'providerAccountRef', record: JSON.stringify({ id: 'account:1', provider: 'gdrive', config: { pkce: true }, createdAt: T0 }) },
      { op: 'stamp', now: T0 + 5 * MIN, record: JSON.stringify({ id: 'a', updatedAt: UNDEF, name: 'x' }) },
      { op: 'stamp', now: T0 + 5 * MIN, record: JSON.stringify({ id: 'a', name: 'x', updatedAt: iso(T0) }) },
      { op: 'stamp', now: T0 + 5 * MIN, record: JSON.stringify({ id: 'a' }) },
      { op: 'read', now: T0 + 5 * MIN, kind: 'settings' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: '{kaputt' },
      { op: 'read', now: T0, kind: 'folder' },
      { op: 'readOne', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: '' },
      { op: 'read', now: T0, kind: 'folder' },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: '{"a":1}' },
      { op: 'read', now: T0, kind: 'folder' },
      { op: 'readOne', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'removeIn', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: 'null' },
      { op: 'read', now: T0, kind: 'folder' },
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: '"text"' },
      { op: 'readOne', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_folders', value: '[null,{"id":"f-1"}]' },
      { op: 'readOne', now: T0, kind: 'folder', id: 'f-1' },
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'removeIn', now: T0, kind: 'folder', id: 'f-1' },
      // Numbers and odd members of entries already there come back as JSON.stringify writes them.
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_files', value: '[ {"id":"old","sizeBytes":1.50,"neg":-0,"big":1e21,"small":1e-7,"__proto__":{"x":1},"2":"two","b":[1,{"c":true}],"dup":1,"dup":2} ]' },
      { op: 'saveIn', now: T0, kind: 'file', record: file() },
      { op: 'readOne', now: T0, kind: 'file', id: 'old' },
      { op: 'raw', now: T0, key: 'aregoland_cloud_index_files', value: '[{"id":"old"},{"id":"old","second":true}]' },
      { op: 'readOne', now: T0, kind: 'file', id: 'old' },
      { op: 'saveIn', now: T0, kind: 'file', record: '{"id":"old","updatedAt":"2026-10-21T12:00:00.000Z"}' },
      { op: 'removeIn', now: T0, kind: 'file', id: 'old' },
      // An unknown kind throws as the table lookup did.
      { op: 'read', now: T0, kind: 'nope' },
      { op: 'readOne', now: T0, kind: 'nope', id: 'x' },
      { op: 'saveIn', now: T0, kind: 'nope', record: folder() },
      { op: 'removeIn', now: T0, kind: 'nope', id: 'x' },
      { op: 'save', now: T0, kind: 'nope', record: folder() },
    ],
  },
  {
    name: 'store-refuses',
    steps: [
      { op: 'saveIn', now: T0, kind: 'folder', record: folder() },
      { op: 'save', now: T0 + MIN, kind: 'fileTag', record: tag() },
      { op: 'remove', now: T0 + 2 * MIN, kind: 'fileTag', id: 'file-1:urlaub' },
      { op: 'full', now: T0 + 3 * MIN, on: true },
      { op: 'saveIn', now: T0 + 3 * MIN, kind: 'folder', record: folder({ id: 'f-9' }) },
      // Refused: the note stays (only a write that landed clears it).
      { op: 'saveIn', now: T0 + 3 * MIN, kind: 'fileTag', record: tag({ updatedAt: iso(T0 + 3 * MIN) }) },
      { op: 'read', now: T0 + 3 * MIN, kind: 'folder' },
      { op: 'removeIn', now: T0 + 3 * MIN, kind: 'folder', id: 'f-1' },
      { op: 'save', now: T0 + 3 * MIN, kind: 'folder', record: folder({ id: 'f-8', updatedAt: UNDEF }) },
      { op: 'modeSave', now: T0 + 3 * MIN, folderId: 'f-1', mode: 'gallery' },
      { op: 'modeLoad', now: T0 + 3 * MIN, folderId: 'f-1' },
      { op: 'full', now: T0 + 4 * MIN, on: false },
      { op: 'read', now: T0 + 4 * MIN, kind: 'folder' },
    ],
  },
  {
    name: 'folder-mode',
    steps: [
      { op: 'modeLoad', now: T0, folderId: 'f-1' },
      { op: 'modeSave', now: T0, folderId: 'f-1', mode: 'video-gallery' },
      { op: 'modeLoad', now: T0, folderId: 'f-1' },
      { op: 'modeResolve', now: T0, folderId: 'f-1', mimes: ['text/plain'] },
      { op: 'modeSave', now: T0, folderId: 'f-1', mode: null },
      { op: 'modeLoad', now: T0, folderId: 'f-1' },
      { op: 'raw', now: T0, key: `${MODE_PREFIX}f-2`, value: 'grid' },
      { op: 'modeLoad', now: T0, folderId: 'f-2' },
      { op: 'modeResolve', now: T0, folderId: 'f-2', mimes: ['image/png', 'image/jpeg'] },
      { op: 'modeResolve', now: T0, folderId: null, mimes: ['image/png'] },
      { op: 'modeResolve', now: T0, folderId: '', mimes: ['image/png'] },
      { op: 'modeSave', now: T0, folderId: 'f-3', mode: 'list' },
      { op: 'modeResolve', now: T0, folderId: 'f-3', mimes: ['image/png'] },
      { op: 'modeDetect', now: T0, mimes: [] },
      { op: 'modeDetect', now: T0, mimes: ['IMAGE/PNG', 'Image/Jpeg', 'video/mp4', 'text/plain', 'application/pdf'] },
      { op: 'modeDetect', now: T0, mimes: ['image/png', 'image/png', 'image/png', 'text/plain', 'text/plain'] },
      { op: 'modeDetect', now: T0, mimes: ['video/mp4', 'video/mp4', 'video/mp4', 'image/png', 'text/plain'] },
      { op: 'modeDetect', now: T0, mimes: ['video/mp4', 'video/mp4', 'image/png', 'image/png', 'text/plain'] },
      { op: 'modeDetect', now: T0, mimes: ['video/mp4', 'image/png', 'image/png', 'text/plain', 'text/plain'] },
      { op: 'modeDetect', now: T0, mimes: ['video/mp4', 'video/mp4', 'video/mp4', 'image/png', 'image/png', 'image/png'] },
      { op: 'modeDetect', now: T0, mimes: ['', null, 'video/', 'image', ' image/png'] },
      { op: 'modeDetect', now: T0, mimes: ['videos/x', 'video/x', 'İmage/png'] },
      { op: 'modeDetect', now: T0, mimes: ['image/png', 5] },
      { op: 'topBookmark', now: T0, tops: [{ id: 'merk', bookmark_mode: true }, { id: 'docs', bookmark_mode: false }, { id: 'old' }, { id: 'str', bookmark_mode: 'true' }, { id: 'merk', bookmark_mode: false }], topIds: ['merk', 'docs', 'old', 'str', 'gone', null, ''] },
      { op: 'topBookmark', now: T0, tops: [], topIds: ['merk', null] },
    ],
  },
];

export async function build() {
  const env = installEnv('cloud-index-vectors-3642');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    // A no-op before card 10 moved (the cards module did not carry it).
    await core.whenCards();
    const idx = await import('../../../src/app/lib/cloud-index-sync');
    const mode = await import('../../../src/app/lib/cloud-folder-mode');
    const store = await import('../../../src/app/lib/local-store');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: string[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async (e: unknown) => {
      const ev = e as Record<string, unknown>;
      sent.push(JSON.stringify({ op: ev.op, pot: ev.pot, id: ev.id, item: ev.item, updatedAt: ev.updatedAt }));
    };
    await idx.initCloudIndexSync();

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => {
      const out: Record<string, string | null> = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith(MODE_PREFIX)) out[k] = localStorage.getItem(k);
      }
      return out;
    };
    const text = (v: unknown) => (v === null || v === undefined || typeof v !== 'object' ? (v ?? null) : JSON.stringify(v));
    const guarded = (fn: () => unknown) => {
      try { return fn(); } catch (e) { return { throws: (e as Error).name }; }
    };
    type Kind = Parameters<typeof idx.readRecords>[0];
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      clock = sc.steps[0].now;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        sent.length = 0;
        let ret: unknown;
        const kind = step.kind as Kind;
        const rec = () => record(step.record as string) as never;
        switch (step.op) {
          case 'read': ret = guarded(() => JSON.stringify(idx.readRecords(kind))); break;
          case 'readOne': ret = guarded(() => text(idx.readRecord(kind, step.id as string))); break;
          case 'saveIn': ret = guarded(() => idx.internalSaveRecord(kind, rec())); break;
          case 'removeIn': ret = guarded(() => idx.internalRemoveRecord(kind, step.id as string)); break;
          case 'save': ret = guarded(() => idx.saveAndBroadcastRecord(kind, rec())); break;
          case 'remove': ret = guarded(() => { idx.removeAndBroadcastRecord(kind, step.id as string); return null; }); break;
          case 'stamp': ret = JSON.stringify(idx.stampUpdatedAt(rec())); break;
          case 'modeLoad': ret = mode.loadFolderModeOverride(step.folderId as string); break;
          case 'modeSave': mode.saveFolderModeOverride(step.folderId as string, step.mode as never); ret = null; break;
          case 'modeDetect': ret = guarded(() => mode.detectFolderMode(step.mimes as string[])); break;
          case 'modeResolve': ret = mode.resolveFolderMode(step.folderId as string | null, step.mimes as string[]); break;
          case 'topBookmark': ret = (step.topIds as (string | null)[]).map((id) => mode.topFolderBookmarkMode(step.tops as never, id)); break;
          case 'full': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`cloud-index vectors: no op ${step.op}`);
        }
        out.push({ ...step, ret: ret === undefined ? null : ret, events: [...events], sent: [...sent], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: "the user cloud's metadata index and the view mode of a folder (3642, card 10)",
      scenarios,
    };
  } finally {
    restoreClock();
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-index: a scenario is missing');
  const refused = doc.scenarios.find((s) => s.name === 'store-refuses');
  if (!refused?.steps.some((s) => s.op === 'saveIn' && s.ret === false && s.kind === 'folder')) problems.push('cloud-index: the refusing store never refused a save');
  const notes = doc.scenarios.find((s) => s.name === 'deletion-notes');
  if (!notes?.steps.some((s) => s.op === 'saveIn' && s.kind === 'folder' && s.ret === false)) problems.push('cloud-index: a removed folder came back');
  return problems;
}
