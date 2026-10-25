/**
 * Backup scope and status vectors (N2, 3835ai, card 10): what this device
 * backs up and loads per tile, and how its backup runs went — written by the
 * web app's own functions:
 *
 *   * `cloud-backup-scope.ts`: the stored choice read in every shape (none,
 *     broken, the old per-category shape migrated, unknown and partial
 *     members, the Kreis photo switch that counts only once chosen), a tile
 *     set, and the questions the engine asks (back up / load a category, sync
 *     a media kind, the tile of a category);
 *   * `cloud-backup-status.ts`: the status read in every shape, runs recorded
 *     (complete, partial, failed, thrown, not started, waiting for Wi-Fi), the
 *     cause of collected errors, and when the person is told (and told again).
 *
 * Each step records its answer and the stored value after it. Since 3835ai
 * these rules are the core's (`core/src/cards/cloud/backup_rules.rs`); the
 * committed file is the web app's behaviour from before
 * (`core/tests/vectors_cloud_backup_scope.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const SCOPE_KEY = 'aregoland_cloud_backup_scope';
const STATUS_KEY = 'aregoland_cloud_backup_status';
const H = 60 * 60 * 1000;

const SCOPE_RAWS: Array<string | null> = [
  null, '', 'kaputt', 'null', '[]', '{}',
  JSON.stringify({ menschen: { backup: false }, kreis: { photos: false }, diary: { voice: false, photos: 'ja' } }),
  JSON.stringify({ kreis: { photos: false, photosChosen: true }, money: { load: false }, unknownTile: { backup: false } }),
  JSON.stringify({ kreis: { photos: true, photosChosen: 'yes' }, account: 5, world: null }),
  // The old per-category shape.
  JSON.stringify({ people: { backup: false, load: true }, chats: { backup: true, load: false }, chatMedia: { backup: false }, diary: { backup: false }, profile: { backup: true } }),
  JSON.stringify({ chats: { backup: false }, chatMedia: { backup: true }, spaces: { load: false } }),
  JSON.stringify({ profile: {} }),
];

const CATEGORIES = ['profile', 'people', 'calendar', 'tasks', 'spaces', 'world', 'settings', 'cloudFiles', 'chats', 'chatMedia', 'spaceChats', 'spaceChatMedia', 'kreis', 'diary', 'pocketMoney', 'passwords', 'identity', ''];
const KINDS = ['photo', 'voice', 'file', undefined];

const STATUS_RAWS: Array<string | null> = [
  null, 'kaputt', '{}', '5',
  JSON.stringify({ lastCompleteAt: 10, trouble: { since: 1, lastAt: 2, runs: 3, failedCount: 4, outcome: 'failed', cause: 'clock' }, toldAt: 'x' }),
  JSON.stringify({ lastCompleteAt: 'gestern', trouble: { since: 1, lastAt: 2, runs: 3, outcome: 'partial', cause: 'denied' }, toldAt: 9 }),
  JSON.stringify({ trouble: { since: 1, lastAt: 2, runs: 3, failedCount: 0, outcome: 'weird', cause: 'weird' } }),
];

const ERROR_LISTS: string[][] = [
  [], ['x'], ['backup_transfer_network: TypeError'], ['backup_transfer_s3_put_403: AccessDenied'],
  ['backup_transfer_s3_get_403: <Code>RequestTimeTooSkewed</Code>'], ['backup_transfer_s3_put_401: x', 'backup_transfer_network'],
  ['backup_transfer_s3_put_4031: x'], ['backup_transfer_s3_list_401'], ['backup_transfer_s3_PUT_403: x'],
];

type Run = { ran: boolean; uploaded: string[]; failed: { category: string; error: string }[]; deferred: number; binary: { uploaded: number } };
const run = (over: Partial<Run>): Run => ({ ran: true, uploaded: [], failed: [], deferred: 0, binary: { uploaded: 0 }, ...over });

export async function build() {
  const env = installEnv('cloud-backup-scope-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const scope = await import('../../../src/app/lib/cloud-backup-scope');
    const status = await import('../../../src/app/lib/cloud-backup-status');
    const setRaw = (key: string, raw: string | null) => { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw); };

    const scopes = [];
    for (const raw of SCOPE_RAWS) {
      setRaw(SCOPE_KEY, raw);
      const got = JSON.stringify(scope.getCloudBackupScope());
      const asks = CATEGORIES.map((c) => ({
        c, backup: scope.shouldBackupCategory(c as never), load: scope.shouldLoadCategory(c as never),
        kinds: KINDS.map((k) => scope.shouldSyncMediaKind(c as never, k as never)),
        tile: scope.tileOfCategory(c)?.id ?? null,
      }));
      scopes.push({ raw, scope: got, stored: localStorage.getItem(SCOPE_KEY), asks });
    }
    // Setting tiles, one after the other, from a clean start.
    setRaw(SCOPE_KEY, null);
    const tileSets = [];
    for (const [id, patch] of [
      ['kreis', { photos: false }], ['menschen', { photos: true, voice: true }], ['diary', { backup: false }],
      ['kreis', { backup: false }], ['account', { load: false, photos: true }], ['cloud', {}],
    ] as Array<[string, Record<string, boolean>]>) {
      const got = JSON.stringify(scope.setCloudBackupTile(id as never, patch as never));
      tileSets.push({ id, patch: JSON.stringify(patch), ret: got, stored: localStorage.getItem(SCOPE_KEY) });
    }
    const tiles = JSON.stringify(scope.CLOUD_BACKUP_TILES.map((t) => ({ id: t.id, categories: t.categories, default: t.default, hasPhotos: t.hasPhotos ?? false, hasVoice: t.hasVoice ?? false, photosNeedChoice: t.photosNeedChoice ?? false })));
    const categoryIds = [...scope.CLOUD_BACKUP_CATEGORY_IDS];

    const statusReads = STATUS_RAWS.map((raw) => { setRaw(STATUS_KEY, raw); return { raw, ret: JSON.stringify(status.loadCloudBackupStatus()) }; });
    const causes = ERROR_LISTS.map((errors) => ({ errors, ret: status.classifyBackupErrors(errors) }));
    // A timeline of runs from a clean start.
    setRaw(STATUS_KEY, null);
    const T = FIXED_NOW;
    const timeline: Array<[string, unknown, number]> = [
      ['run', run({ ran: false, failed: [{ category: 'x', error: 'y' }] }), T],
      ['run', run({ failed: [{ category: 'chats', error: 'backup_transfer_network' }] }), T + 1],
      ['tell', null, T + 2],
      ['run', run({ uploaded: ['a'], failed: [{ category: 'b', error: 'backup_transfer_s3_put_403: x' }] }), T + H],
      ['tell', null, T + H + 1],
      ['run', { thrown: new Error('boom') }, T + 2 * H],
      ['tell', null, T + 2 * H],
      ['told', null, T + 2 * H],
      ['tell', null, T + 3 * H],
      ['run', { thrown: 'string thrown' }, T + 4 * H],
      ['tell', null, T + 26 * H],
      ['run', run({ deferred: 2 }), T + 27 * H],
      ['run', run({ deferred: 2, failed: [{ category: 'c', error: 'x' }], binary: { uploaded: 3 } }), T + 28 * H],
      ['run', run({ uploaded: ['a'] }), T + 29 * H],
      ['tell', null, T + 30 * H],
      ['run', run({ deferred: 1 }), T + 31 * H],
    ];
    const timelineOut = [];
    for (const [op, arg, now] of timeline) {
      events.length = 0;
      let ret: unknown = null;
      if (op === 'run') ret = JSON.stringify(status.recordCloudBackupRun(arg as never, now));
      if (op === 'tell') ret = status.shouldTellCloudBackupTrouble(status.loadCloudBackupStatus(), now);
      if (op === 'told') status.markCloudBackupTroubleTold(now);
      const a = arg as Record<string, unknown> | null;
      timelineOut.push({ op, arg: a === null ? null : 'thrown' in a ? JSON.stringify({ thrown: a.thrown instanceof Error ? (a.thrown as Error).message : a.thrown, isError: a.thrown instanceof Error }) : JSON.stringify(a), now, ret, events: [...events], stored: localStorage.getItem(STATUS_KEY) });
    }
    return { about: 'the backup scope per tile and the backup run status (3835ai, card 10)', tiles, categoryIds, scopes, tileSets, statusReads, causes, timeline: timelineOut };
  } finally {
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.causes.some((c) => c.ret === 'clock')) bad.push('cloud-backup-scope: a skewed clock was not named');
  return bad;
}
