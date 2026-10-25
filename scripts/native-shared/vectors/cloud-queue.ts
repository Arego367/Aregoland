/**
 * Nest upload queue and capture state vectors (N2, 3835c, card 10): what this
 * device still owes to which Nest, and what it keeps about its own pictures
 * going out by themselves — written by the web app's own functions:
 *
 *   * `nest/nest-upload-queue.ts`: enqueue (new entry, more addresses for an
 *     entry that is there), the target state machine the transport drives
 *     (resume id, an upload's end ok / full / rejected / interrupted, an own
 *     device over the mesh, an address that is no holder any more), the
 *     waiting count and the „voll" reports per address, what a stored queue
 *     the code does not expect reads as, and a store that refuses — each with
 *     the stored queue after it and the window events fired;
 *   * the photo backup's switch, folder and waiting list
 *     (`photo-backup-manager.ts`) and the Nest auto-capture's switches and
 *     waiting list (`nest/nest-capture-settings.ts`, `nest-capture-manager.ts`).
 *
 * The clock is set per step (`now`). Items a caller builds are carried as
 * their JSON TEXT (the file sorts object members, the store keeps the
 * caller's order). Before 3835c the transport changed an entry through
 * `updateNestQueueItem` with a callback; those callbacks (copied from
 * `nest-byte-transport.ts`) are the `legacy` branch below, and the waiting
 * lists' private load/save were the managers' own. Since 3835c every one of
 * these is an adapter over the core, so writing this file runs the core — and
 * the committed file is the web app's behaviour from before the switch, which
 * the core must keep (`core/tests/vectors_cloud_queue.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const QUEUE_KEY = 'aregoland_nest_upload_queue';
const PREFIXES = [
  'aregoland.photoBackup.enabled.v1.',
  'aregoland.photoBackup.folderId.v1.',
  'aregoland.photoBackup.retryQueue.v1.',
  'aregoland.nestCapture.waitingQueue.v1.',
  'aregoland.nestCapture.v1.',
];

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

const item = (over: Record<string, unknown> = {}) => JSON.stringify({
  hash: 'h-1', area: 'photos', name: 'IMG_1.jpg', mime: 'image/jpeg', sizeBytes: 2048, auto: true, drop: false, ...over,
});
const pic = (n: number, over: Record<string, unknown> = {}) => JSON.stringify({
  uri: `content://media/${n}`, name: `IMG_${n}.jpg`, mimeType: 'image/jpeg', family: 'image', size: 1000 + n, ...over,
});
const FULL = JSON.stringify({ reason: 'quota_exceeded', neededBytes: 2048, usedBytes: 9000, limitBytes: 10000, freeBytes: null });
const U1 = 'http://192.168.1.20:7443';
const U2 = 'https://nest.example:7443';
const U3 = 'http://10.0.0.5:7443';
const MESH = 'mesh:dev-2';

const SCENARIOS: Scenario[] = [
  {
    name: 'queue-enqueue',
    steps: [
      { op: 'items', now: T0 },
      { op: 'enqueue', now: T0, item: item(), urls: [U1, U2] },
      { op: 'enqueue', now: T0 + MIN, item: item({ auto: false, drop: true }), urls: [U2, U3] },
      { op: 'enqueue', now: T0 + MIN, item: item({ hash: 'h-2', area: 'videos', name: 'VID.mp4', mime: 'video/mp4' }), urls: [] },
      { op: 'enqueue', now: T0 + 2 * MIN, item: item({ hash: 'h-2', area: 'videos', name: 'VID.mp4', mime: 'video/mp4', auto: false }), urls: [MESH] },
      // A member order of its own, an `addedAt` the caller brought (replaced in place), no `drop`.
      { op: 'enqueue', now: T0 + 3 * MIN, item: '{"name":"Brief.pdf","hash":"h-3","addedAt":"gestern","area":"documents","mime":"application/pdf","sizeBytes":1,"auto":false}', urls: [U1] },
      // The newest offer has no `drop` and `auto` undefined: both members go.
      { op: 'enqueue', now: T0 + 4 * MIN, item: '{"hash":"h-3","name":"Brief.pdf"}', urls: [U1, U2] },
      { op: 'items', now: T0 + 4 * MIN },
      { op: 'waiting', now: T0 + 4 * MIN, urls: [U1, U2, U3, MESH, 'http://none'] },
      { op: 'full', now: T0 + 4 * MIN },
    ],
  },
  {
    name: 'queue-targets',
    steps: [
      { op: 'enqueue', now: T0, item: item(), urls: [U1, U2, MESH] },
      { op: 'enqueue', now: T0, item: item({ hash: 'h-2' }), urls: [U2] },
      { op: 'uploadId', now: T0 + MIN, hash: 'h-1', url: U1, id: 'up-1' },
      { op: 'outcome', now: T0 + MIN, hash: 'h-1', url: U1, outcome: { kind: 'interrupted', uploadId: 'up-1b' } },
      { op: 'outcome', now: T0 + 2 * MIN, hash: 'h-1', url: U2, outcome: { kind: 'full', info: FULL } },
      { op: 'outcome', now: T0 + 3 * MIN, hash: 'h-2', url: U2, outcome: { kind: 'full', info: FULL.replace('9000', '9500') } },
      { op: 'full', now: T0 + 3 * MIN },
      { op: 'outcome', now: T0 + 4 * MIN, hash: 'h-1', url: U2, outcome: { kind: 'rejected' } },
      { op: 'full', now: T0 + 4 * MIN },
      { op: 'outcome', now: T0 + 5 * MIN, hash: 'h-2', url: U2, outcome: { kind: 'interrupted', uploadId: null } },
      { op: 'peerTried', now: T0 + 6 * MIN, hash: 'h-1', url: MESH, sent: false },
      { op: 'peerTried', now: T0 + 7 * MIN, hash: 'h-1', url: MESH, sent: false },
      { op: 'peerTried', now: T0 + 8 * MIN, hash: 'h-1', url: MESH, sent: true },
      // A target that is not there: nothing changes, the queue is still saved.
      { op: 'outcome', now: T0 + 8 * MIN, hash: 'h-1', url: U3, outcome: { kind: 'interrupted', uploadId: 'x' } },
      { op: 'uploadId', now: T0 + 8 * MIN, hash: 'h-1', url: U3, id: 'x' },
      { op: 'peerTried', now: T0 + 8 * MIN, hash: 'h-1', url: U3, sent: false },
      // An entry that is not there: nothing at all.
      { op: 'outcome', now: T0 + 8 * MIN, hash: 'h-9', url: U1, outcome: { kind: 'ok', uploadId: null } },
      { op: 'outcome', now: T0 + 9 * MIN, hash: 'h-1', url: U1, outcome: { kind: 'ok', uploadId: 'up-1b' } },
      { op: 'waiting', now: T0 + 9 * MIN, urls: [U1, U2, MESH] },
      { op: 'dropTarget', now: T0 + 10 * MIN, hash: 'h-1', url: U2 },
      { op: 'dropTarget', now: T0 + 10 * MIN, hash: 'h-2', url: U3 },
      { op: 'remove', now: T0 + 11 * MIN, hash: 'h-2' },
      { op: 'remove', now: T0 + 11 * MIN, hash: 'h-2' },
      { op: 'items', now: T0 + 11 * MIN },
    ],
  },
  {
    name: 'queue-stored-shapes',
    steps: [
      { op: 'raw', now: T0, key: QUEUE_KEY, value: 'kein JSON' },
      { op: 'items', now: T0 },
      { op: 'raw', now: T0, key: QUEUE_KEY, value: '{"hash":"h-1"}' },
      { op: 'items', now: T0 },
      { op: 'raw', now: T0, key: QUEUE_KEY, value: 'null' },
      { op: 'items', now: T0 },
      // Entries the reader drops, and ones it keeps.
      { op: 'raw', now: T0, key: QUEUE_KEY, value: JSON.stringify([
        null, 5, 'h', { targets: {} }, { hash: 7, targets: {} }, { hash: 'h-a', targets: '' }, { hash: 'h-b', targets: 0 },
        { hash: 'h-c', targets: {} }, { hash: 'h-d', targets: 'abc' }, { hash: 'h-e', targets: { [U1]: {} } },
        { hash: 'h-f', targets: { [U1]: null, [U2]: { tries: 'x', full: { at: '2026-10-21T13:00:00.000Z', reason: 'disk_full' } } } },
        { hash: 'h-g', targets: { [U2]: { tries: 2, full: { at: '2026-10-21T12:30:00.000Z' } }, [U3]: { tries: true } } },
      ]) },
      { op: 'items', now: T0 },
      { op: 'waiting', now: T0, urls: [U1, U2, U3] },
      { op: 'full', now: T0 },
      // A missing count: NaN, written as null; a text count grows as text.
      { op: 'peerTried', now: T0 + MIN, hash: 'h-e', url: U1, sent: false },
      { op: 'outcome', now: T0 + MIN, hash: 'h-f', url: U2, outcome: { kind: 'interrupted', uploadId: 'u' } },
      { op: 'outcome', now: T0 + MIN, hash: 'h-g', url: U3, outcome: { kind: 'rejected' } },
      // `null` target: not there for the state machine; `??=` refills it on enqueue.
      { op: 'outcome', now: T0 + MIN, hash: 'h-f', url: U1, outcome: { kind: 'ok', uploadId: null } },
      { op: 'enqueue', now: T0 + MIN, item: item({ hash: 'h-f' }), urls: [U1] },
      // Targets that are text: delete is a no-op, a write throws.
      { op: 'dropTarget', now: T0 + 2 * MIN, hash: 'h-d', url: U1 },
      { op: 'enqueue', now: T0 + 2 * MIN, item: item({ hash: 'h-d' }), urls: [U1] },
      // An empty targets object: the entry goes at its next change.
      { op: 'dropTarget', now: T0 + 2 * MIN, hash: 'h-c', url: U1 },
      { op: 'items', now: T0 + 2 * MIN },
    ],
  },
  {
    name: 'queue-store-refuses',
    steps: [
      { op: 'enqueue', now: T0, item: item(), urls: [U1] },
      { op: 'full-store', now: T0 + MIN, on: true },
      // Refused: the shelf holds it, the reader sees it, the event still fires.
      { op: 'enqueue', now: T0 + MIN, item: item({ hash: 'h-2' }), urls: [U2] },
      { op: 'items', now: T0 + MIN },
      { op: 'outcome', now: T0 + 2 * MIN, hash: 'h-1', url: U1, outcome: { kind: 'full', info: FULL } },
      { op: 'full', now: T0 + 2 * MIN },
      { op: 'full-store', now: T0 + 3 * MIN, on: false },
      { op: 'items', now: T0 + 3 * MIN },
    ],
  },
  {
    name: 'photo-backup',
    steps: [
      { op: 'backupOn', now: T0, deviceId: 'dev-1' },
      { op: 'setBackup', now: T0, deviceId: 'dev-1', on: true },
      { op: 'backupOn', now: T0, deviceId: 'dev-1' },
      { op: 'backupOn', now: T0, deviceId: 'dev-2' },
      { op: 'folder', now: T0, deviceId: 'dev-1' },
      { op: 'setFolder', now: T0, deviceId: 'dev-1', id: 'folder-aufnahmen' },
      { op: 'folder', now: T0, deviceId: 'dev-1' },
      { op: 'park', now: T0, list: 'backup', deviceId: 'dev-1', items: `[${pic(1)},${pic(2)}]` },
      { op: 'noteFailed', now: T0, deviceId: 'dev-1', item: pic(3, { size: 0.5 }) },
      { op: 'take', now: T0 + MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'take', now: T0 + MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'park', now: T0 + MIN, list: 'backup', deviceId: 'dev-1', items: `[${pic(4)}]` },
      // Off: a failed upload is not noted, the list is dropped when taken.
      { op: 'setBackup', now: T0 + 2 * MIN, deviceId: 'dev-1', on: false },
      { op: 'backupOn', now: T0 + 2 * MIN, deviceId: 'dev-1' },
      { op: 'noteFailed', now: T0 + 2 * MIN, deviceId: 'dev-1', item: pic(5) },
      { op: 'take', now: T0 + 2 * MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland.photoBackup.enabled.v1.dev-1', value: 'true' },
      { op: 'backupOn', now: T0 + 3 * MIN, deviceId: 'dev-1' },
      { op: 'setBackup', now: T0 + 3 * MIN, deviceId: 'dev-1', on: true },
      // Stored lists the code does not expect read as empty.
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland.photoBackup.retryQueue.v1.dev-1', value: 'kaputt' },
      { op: 'park', now: T0 + 3 * MIN, list: 'backup', deviceId: 'dev-1', items: `[${pic(6)}]` },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland.photoBackup.retryQueue.v1.dev-1', value: '{"a":1}' },
      { op: 'take', now: T0 + 3 * MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland.photoBackup.retryQueue.v1.dev-1', value: '' },
      { op: 'take', now: T0 + 3 * MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'park', now: T0 + 3 * MIN, list: 'backup', deviceId: 'dev-1', items: '[]' },
      { op: 'clear', now: T0 + 4 * MIN, list: 'backup', deviceId: 'dev-1' },
      { op: 'park', now: T0 + 4 * MIN, list: 'backup', deviceId: 'dev-1', items: `[${pic(7)}, null, 3]` },
      { op: 'clear', now: T0 + 4 * MIN, list: 'backup', deviceId: 'dev-1' },
    ],
  },
  {
    name: 'waiting-cap',
    steps: [
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: JSON.stringify(Array.from({ length: 499 }, (_, i) => ({ n: i }))) },
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: '[{"n":499},{"n":500},{"n":501}]' },
      { op: 'take', now: T0, list: 'nest', deviceId: 'dev-1' },
    ],
  },
  {
    name: 'nest-capture',
    steps: [
      { op: 'nestSwitch', now: T0, deviceId: 'dev-1', areas: ['photos', 'videos', 'documents', 'music'] },
      { op: 'needsObserver', now: T0, deviceId: 'dev-1' },
      { op: 'setNestSwitch', now: T0, deviceId: 'dev-1', area: 'photos', on: false },
      { op: 'needsObserver', now: T0, deviceId: 'dev-1' },
      { op: 'setNestSwitch', now: T0, deviceId: 'dev-1', area: 'videos', on: false },
      { op: 'needsObserver', now: T0, deviceId: 'dev-1' },
      { op: 'setNestSwitch', now: T0, deviceId: 'dev-1', area: 'documents', on: true },
      { op: 'needsObserver', now: T0, deviceId: 'dev-1' },
      { op: 'setNestSwitch', now: T0, deviceId: 'dev-1', area: 'music', on: true },
      { op: 'nestSwitch', now: T0, deviceId: 'dev-1', areas: ['photos', 'videos', 'documents', 'music'] },
      { op: 'nestSwitch', now: T0, deviceId: 'dev-2', areas: ['photos'] },
      { op: 'raw', now: T0, key: 'aregoland.nestCapture.v1.dev-2.videos', value: 'true' },
      { op: 'raw', now: T0, key: 'aregoland.nestCapture.v1.dev-2.photos', value: '' },
      { op: 'nestSwitch', now: T0, deviceId: 'dev-2', areas: ['photos', 'videos'] },
      { op: 'needsObserver', now: T0, deviceId: 'dev-2' },
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: `[${pic(1, { family: 'video' })}]` },
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: `[${pic(2)},${pic(3)}]` },
      { op: 'take', now: T0, list: 'nest', deviceId: 'dev-1' },
      { op: 'take', now: T0, list: 'nest', deviceId: 'dev-1' },
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: `[${pic(4)}]` },
      { op: 'clear', now: T0, list: 'nest', deviceId: 'dev-1' },
      { op: 'full-store', now: T0, on: true },
      { op: 'park', now: T0, list: 'nest', deviceId: 'dev-1', items: `[${pic(5)}]` },
      { op: 'take', now: T0, list: 'nest', deviceId: 'dev-1' },
      { op: 'setNestSwitch', now: T0, deviceId: 'dev-1', area: 'photos', on: true },
      { op: 'nestSwitch', now: T0, deviceId: 'dev-1', areas: ['photos'] },
      { op: 'full-store', now: T0, on: false },
    ],
  },
];

type Outcome = { kind: string; uploadId?: string | null; info?: string };

export async function build() {
  const env = installEnv('cloud-queue-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const q = await import('../../../src/app/lib/nest/nest-upload-queue') as Record<string, (...a: never[]) => unknown>;
    const settings = await import('../../../src/app/lib/nest/nest-capture-settings');
    const store = await import('../../../src/app/lib/local-store');
    // Since 3835c the state is an adapter module of its own; before, the
    // managers' private load/save (exported for writing this file).
    const state = await import('../../../src/app/lib/media-capture-state').catch(() => null) as Record<string, (...a: never[]) => unknown> | null;
    const pbm = state ? null : await import('../../../src/app/lib/photo-backup-manager') as unknown as Record<string, (...a: never[]) => unknown>;
    const ncm = state ? null : await import('../../../src/app/lib/nest/nest-capture-manager') as unknown as Record<string, (...a: never[]) => unknown>;
    const call = <T>(m: Record<string, (...a: never[]) => unknown>, f: string, ...a: unknown[]) => (m[f] as (...x: unknown[]) => T)(...a);

    // ── the queue's entry changes: the adapter's, or the transport's callbacks of before ──
    const update = (hash: string, fn: (i: Record<string, unknown> & { targets: Record<string, Record<string, unknown>> }) => boolean) => call(q, 'updateNestQueueItem', hash, fn);
    const dropTarget = (hash: string, url: string) => (q.dropNestQueueTarget
      ? call(q, 'dropNestQueueTarget', hash, url)
      : update(hash, (i) => { delete i.targets[url]; return true; }));
    const peerTried = (hash: string, url: string, sent: boolean) => (q.noteNestPeerTry
      ? call(q, 'noteNestPeerTry', hash, url, sent)
      : update(hash, (i) => {
        if (sent) delete i.targets[url];
        else if (i.targets[url]) { (i.targets[url].tries as number) += 1; i.targets[url].lastTryAt = new Date().toISOString(); }
        return true;
      }));
    const uploadId = (hash: string, url: string, id: string) => (q.noteNestUploadId
      ? call(q, 'noteNestUploadId', hash, url, id)
      : update(hash, (i) => { if (i.targets[url]) i.targets[url].uploadId = id; return true; }));
    const outcomeOf = (o: Outcome) => (o.kind === 'full' ? { kind: 'full', info: JSON.parse(o.info!) } : o);
    const outcome = (hash: string, url: string, raw: Outcome) => {
      const o = outcomeOf(raw) as { kind: string; uploadId?: string | null; info?: Record<string, unknown> };
      if (q.noteNestUploadOutcome) return call(q, 'noteNestUploadOutcome', hash, url, o);
      const now = new Date().toISOString();
      return update(hash, (i) => {
        const t = i.targets[url];
        if (!t) return true;
        if (o.kind === 'ok') { delete i.targets[url]; return true; }
        t.lastTryAt = now;
        if (o.kind !== 'full') delete t.full;
        if (o.kind === 'full') {
          t.full = { ...o.info, at: now };
          t.uploadId = null;
        } else if (o.kind === 'rejected') {
          t.uploadId = null;
          (t.tries as number) += 1;
        } else {
          t.uploadId = o.uploadId;
          (t.tries as number) += 1;
        }
        return true;
      });
    };

    // ── the capture state ──
    type L = 'backup' | 'nest';
    const legacyLoad = (list: L, d: string) => (list === 'backup' ? call<unknown[]>(pbm!, 'loadRetryQueue', d) : call<unknown[]>(ncm!, 'loadWaiting', d));
    const legacySave = (list: L, d: string, items: unknown[]) => (list === 'backup' ? call(pbm!, 'saveRetryQueue', d, items) : call(ncm!, 'saveWaiting', d, items));
    const backupOn = (d: string) => (state ? call<boolean>(state, 'isPhotoBackupEnabledPref', d) : call<boolean>(pbm!, 'isPhotoBackupEnabledPref', d));
    const ops = {
      setBackup: (d: string, on: boolean) => (state ? call(state, 'setPhotoBackupEnabledPref', d, on) : call(pbm!, 'setPhotoBackupEnabledPref', d, on)),
      folder: (d: string) => (state ? call(state, 'getCachedFolderId', d) : call(pbm!, 'getCachedFolderId', d)),
      setFolder: (d: string, id: string) => (state ? call(state, 'setCachedFolderId', d, id) : call(pbm!, 'setCachedFolderId', d, id)),
      // parkQueue (both managers): the items behind the waiting ones.
      park: (list: L, d: string, items: unknown[]) => {
        if (state) return call(state, 'parkWaiting', list, d, items);
        const all = legacyLoad(list, d);
        for (const it of items) all.push(it);
        return legacySave(list, d, all);
      },
      // processQueue's catch (photo backup): noted only while it is on.
      noteFailed: (d: string, it: unknown) => {
        if (state) return call(state, 'noteFailedBackup', d, it);
        if (!backupOn(d)) return false;
        const all = legacyLoad('backup', d);
        all.push(it);
        legacySave('backup', d, all);
        return true;
      },
      clear: (list: L, d: string) => (state ? call(state, 'clearWaiting', list, d) : legacySave(list, d, [])),
      // drainRetryQueue / drainWaiting: what goes back into the working queue.
      take: (list: L, d: string) => {
        if (state) return call(state, 'takeWaiting', list, d);
        if (list === 'backup' && !backupOn(d)) { legacySave(list, d, []); return { items: [], off: true }; }
        const all = legacyLoad(list, d);
        if (all.length === 0) return { items: [], off: false };
        legacySave(list, d, []);
        return { items: all, off: false };
      },
    };

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => {
      const out: Record<string, string | null> = { [QUEUE_KEY]: localStorage.getItem(QUEUE_KEY) };
      const names: string[] = [];
      for (let i = 0; i < localStorage.length; i++) names.push(localStorage.key(i)!);
      for (const k of names.sort()) if (PREFIXES.some((p) => k.startsWith(p))) out[k] = localStorage.getItem(k);
      return out;
    };
    const guarded = (fn: () => unknown) => {
      try { return fn(); } catch (e) { return { throws: (e as Error).name }; }
    };
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      clock = sc.steps[0].now;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        let ret: unknown;
        const s = step as Record<string, never>;
        switch (step.op) {
          case 'items': ret = JSON.stringify(call(q, 'loadNestQueue')); break;
          case 'enqueue': ret = guarded(() => call(q, 'enqueueNestUpload', JSON.parse(s.item), s.urls)); break;
          case 'remove': ret = guarded(() => call(q, 'removeNestQueueItem', s.hash)); break;
          case 'dropTarget': ret = guarded(() => dropTarget(s.hash, s.url)); break;
          case 'peerTried': ret = guarded(() => peerTried(s.hash, s.url, s.sent)); break;
          case 'uploadId': ret = guarded(() => uploadId(s.hash, s.url, s.id)); break;
          case 'outcome': ret = guarded(() => outcome(s.hash, s.url, s.outcome)); break;
          case 'waiting': ret = guarded(() => (s.urls as string[]).map((u) => call(q, 'nestWaitingCount', u))); break;
          case 'full': ret = guarded(() => JSON.stringify([...(call<Map<string, unknown>>(q, 'nestFullReports')).entries()])); break;
          case 'backupOn': ret = backupOn(s.deviceId); break;
          case 'setBackup': ret = ops.setBackup(s.deviceId, s.on); break;
          case 'folder': ret = ops.folder(s.deviceId); break;
          case 'setFolder': ret = ops.setFolder(s.deviceId, s.id); break;
          case 'park': ret = ops.park(s.list, s.deviceId, JSON.parse(s.items)); break;
          case 'noteFailed': ret = ops.noteFailed(s.deviceId, JSON.parse(s.item)); break;
          case 'clear': ret = ops.clear(s.list, s.deviceId); break;
          case 'take': {
            const t = ops.take(s.list, s.deviceId) as { items: unknown[]; off: boolean };
            ret = { items: JSON.stringify(t.items), off: t.off };
            break;
          }
          case 'nestSwitch': ret = (s.areas as string[]).map((a) => settings.isNestAutoCapture(s.deviceId, a as never) ?? null); break;
          case 'setNestSwitch': ret = settings.setNestAutoCapture(s.deviceId, s.area, s.on); break;
          case 'needsObserver': ret = settings.nestCaptureNeedsObserver(s.deviceId); break;
          case 'full-store': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`cloud-queue vectors: no op ${step.op}`);
        }
        out.push({ ...step, ret: ret === undefined ? null : ret, events: [...events], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: "the Nest upload queue, the photo backup's state and the Nest auto-capture's state (3835c, card 10)",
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-queue: a scenario is missing');
  const backup = doc.scenarios.find((s) => s.name === 'photo-backup');
  if (!backup?.steps.some((s) => s.op === 'noteFailed' && s.ret === false)) problems.push('cloud-queue: a failed upload was noted while the backup was off');
  const targets = doc.scenarios.find((s) => s.name === 'queue-targets');
  if (!targets?.steps.some((s) => s.op === 'full' && s.ret !== '[]')) problems.push('cloud-queue: no Nest ever said full');
  return problems;
}
