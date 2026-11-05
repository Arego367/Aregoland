/**
 * House cloud, slice a (N2, 4015a; card 6 part 8a): the room-cloud gate of a
 * house, written by the web app's own functions —
 *
 * * `space-room-cloud.ts`: which room a cloud folder belongs to (the parent
 *   chain, a cycle or a missing folder fail closed), the bridge's gate before
 *   it sees, uploads or deletes a file for a member (`evaluateRoomCloudAccess`,
 *   `evaluateRoomAccess`), the room of an index record, and every receiver's
 *   two gates on an incoming index record — may this signer delete it
 *   (`mayDeviceDeleteIndexRecord`) and may this signer write it
 *   (`mayDeviceWriteIndexRecord`: the download record's build rules, the
 *   founder-only public switch, a delegation at both moments, the room's
 *   tick, the room-less role grid, the member's own open delete request);
 *   setting a room's folder (`setRoomCloudFolder`, the stored house after);
 * * `house-cloud-rights.ts`: the rights of the house cloud from a role.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the stores it read (`seed`, text by key), this device's id in
 * the house (`me`; the bridges per world stand in `bridges`) and its answer (`ret`, JSON text, `null` for `undefined`, or
 * `throws <name>`). `setRoomCloudFolder` also carries the stored houses after
 * (`after`). The cloud index records are card 10's: the core asks the web for
 * them, and the replay answers from the seeded index stores.
 *
 * Since 4015a these functions are adapters over the core
 * (`core/src/cards/house/room_cloud.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_room_cloud.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

type Case = {
  fn: string;
  args: Record<string, string>;
  ret: string | null;
  world: string;
  me: string;
  after?: string | null;
};

const DAY = 86_400_000;
const NOW = FIXED_NOW;
const iso = (ms: number) => new Date(ms).toISOString();

// ── the people ──────────────────────────────────────────────────────────────
const F = 'f0f0f0f0f0f0f0f0f0f0f0f0';   // founder
const F2 = 'f2f2f2f2f2f2f2f2f2f2f2f2';  // founder's other device
const ADM = 'adadadadadadadadadadadad'; // admin
const W = 'a1a1a1a1a1a1a1a1a1a1a1a1';   // writer (a custom role; the legacy `member` loads as `guest`)
const W2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';  // writer's other device
const W3 = 'a3a3a3a3a3a3a3a3a3a3a3a3';  // another writer
const G = 'b1b1b1b1b1b1b1b1b1b1b1b1';   // guest
const D = 'd1d1d1d1d1d1d1d1d1d1d1d1';   // delegate with the room-rights power
const DX = 'd2d2d2d2d2d2d2d2d2d2d2d2';  // delegate whose delegation expired
const DR = 'd3d3d3d3d3d3d3d3d3d3d3d3';  // delegate with the role power only
const B = 'e1e1e1e1e1e1e1e1e1e1e1e1';   // bridge (cloud delegation policy)
const ME = 'c1c1c1c1c1c1c1c1c1c1c1c1';  // this device, a plain member
const X = '999999999999999999999999';   // stranger
const RM = '888888888888888888888888';  // removed member (only in removedMembers)
const NOROLE = '777777777777777777777777'; // member with an empty role list

const S = 'space-4015-cloud';
const S2 = 'space-4015-nebenan';
const R1 = 'room-4015-a';
const R2 = 'room-4015-b';
const R3 = 'room-4015-c'; // no folder
const FR1 = 'fold-room-a';
const FR2 = 'fold-room-b';
const FSUB = 'fold-a-sub';
const FSUB2 = 'fold-a-sub-sub';
const FROOT = 'fold-free';
const FROOTSUB = 'fold-free-sub';
const FCYC1 = 'fold-cycle-1';
const FCYC2 = 'fold-cycle-2';
const FORPH = 'fold-orphan';
const FATT = 'fold-attachments'; // the attachment storage, not in the index
const FFOREIGN = 'fold-foreign';
const FROOMX = 'fold-room-x'; // a room's folder whose record is not here
const FOLDER_IDS: unknown[] = [FR1, FR2, FSUB, FSUB2, FROOT, FROOTSUB, FCYC1, FCYC2, FORPH, FATT, FFOREIGN, FROOMX, 'fold-unknown', null, ''];

const delegation = (who: string, caps: string[], issued: number, expires: number) => ({
  v: 1, space_id: S, founder_id: F, delegate_device_id: who, capabilities: caps, issued_at: issued, expires_at: expires,
  founder_identity_public_key_jwk: null, founder_account_key_jwk: null, founder_account_key_cert: null, account_signature: 'sig',
});

function house(extra: Record<string, unknown> = {}) {
  return {
    id: S, name: 'Wolkenhaus', description: '', template: 'custom', color: '#000', icon: '', identityRule: 'none',
    founderId: F, createdAt: iso(NOW - 100 * DAY),
    members: [
      { userId: F, name: 'F', role: 'founder', joinedAt: iso(NOW - 100 * DAY), deviceId: F, memberDevices: { devices: [{ deviceId: F }, { deviceId: F2 }] } },
      { userId: ADM, name: 'A', role: 'admin', joinedAt: iso(NOW - 90 * DAY), deviceId: ADM },
      { userId: W, name: 'W', role: 'schreiber', joinedAt: iso(NOW - 80 * DAY), deviceId: W, memberDevices: { devices: [{ deviceId: W }, { deviceId: W2 }] } },
      { userId: W3, name: 'W3', role: 'member', roles: ['member', 'custom-x'], joinedAt: iso(NOW - 80 * DAY), deviceId: W3 },
      { userId: G, name: 'G', role: 'guest', joinedAt: iso(NOW - 70 * DAY), deviceId: G },
      { userId: D, name: 'D', role: 'schreiber', joinedAt: iso(NOW - 60 * DAY), deviceId: D },
      { userId: DX, name: 'DX', role: 'member', joinedAt: iso(NOW - 60 * DAY), deviceId: DX },
      { userId: DR, name: 'DR', role: 'member', joinedAt: iso(NOW - 60 * DAY), deviceId: DR },
      { userId: B, name: 'B', role: 'member', roles: ['member', 'verwalter'], joinedAt: iso(NOW - 50 * DAY), deviceId: B },
      { userId: ME, name: 'ME', role: 'member', joinedAt: iso(NOW - 40 * DAY), deviceId: ME },
      { userId: NOROLE, name: 'N', role: '', roles: [], joinedAt: iso(NOW - 40 * DAY), deviceId: NOROLE },
    ],
    removedMembers: [{ deviceId: RM, removedAt: iso(NOW - 10 * DAY) }],
    rooms: [
      { id: R1, name: 'A', cloudFolderId: FR1 },
      { id: R2, name: 'B', cloudFolderId: FR2 },
      { id: R3, name: 'C' },
      { id: 'room-4015-x', name: 'X', cloudFolderId: FROOMX },
    ],
    attachmentCloudFolder: { folderId: FATT, setAt: iso(NOW - 30 * DAY) },
    roleDelegations: [
      delegation(D, ['assign-roles', 'assign-room-rights'], NOW - 5 * DAY, NOW + 25 * DAY),
      delegation(DX, ['assign-room-rights'], NOW - 40 * DAY, NOW - 10 * DAY),
      delegation(DR, ['assign-roles'], NOW - 5 * DAY, NOW + 25 * DAY),
    ],
    ...extra,
  };
}

const folder = (id: string, parentFolderId: string | null, spaceId = S, createdByDeviceId = F) => ({
  id, spaceId, name: id, parentFolderId, createdByDeviceId, createdAt: iso(NOW - 20 * DAY), updatedAt: iso(NOW - 20 * DAY),
});
const file = (id: string, folderId: string | null, createdByDeviceId: string, extra: Record<string, unknown> = {}, spaceId = S) => ({
  id, spaceId, folderId, name: `${id}.txt`, mimeType: 'text/plain', sizeBytes: 3, storageProvider: 's3', storageKey: `k/${id}`,
  createdByDeviceId, createdAt: iso(NOW - 10 * DAY), updatedAt: iso(NOW - 10 * DAY), deletedAt: null, ...extra,
});
const HASH = 'ab'.repeat(32);
const download = (id: string, roomId: string, extra: Record<string, unknown> = {}, spaceId = S) => ({
  id, spaceId, roomId, title: id, description: '', version: '1', fileName: `${id}.bin`, mimeType: 'application/octet-stream',
  sizeBytes: 10, contentHash: HASH, storageProvider: 's3', storageKey: `d/${id}`, access: 'open', entryKeyId: null,
  publicListed: false, createdByDeviceId: W, createdAt: iso(NOW - 5 * DAY), updatedAt: iso(NOW - 5 * DAY), ...extra,
});
const seal = (rec: { id: string; spaceId: string; contentHash: string; access: string }, extra: Record<string, unknown> = {}) => ({
  v: 1, space_id: rec.spaceId, entry_id: rec.id, content_hash: rec.contentHash, access: rec.access, size_bytes: 10, file_name: 'x', version: '1',
  signer_device_id: F, signed_at: NOW - DAY, account_signature: 'sig', ...extra,
});

const FOLDERS = [
  folder(FR1, null), folder(FR2, null), folder(FSUB, FR1, S, W), folder(FSUB2, FSUB, S, W), folder(FROOT, null, S, W),
  folder(FROOTSUB, FROOT, S, ADM), folder(FCYC1, FCYC2), folder(FCYC2, FCYC1), folder(FORPH, 'fold-missing'), folder(FFOREIGN, null, S2),
];
const FILES = [
  file('file-room', FSUB, W), file('file-free-w', FROOT, W), file('file-free-w2', FROOT, W2), file('file-free-adm', FROOTSUB, ADM),
  file('file-free-g', FROOT, G), file('file-orphan', FORPH, W), file('file-foreign', FFOREIGN, W, {}, S2), file('file-root', null, W),
  file('file-trashed', FROOT, W, { deletedAt: iso(NOW - DAY) }), file('file-room-b', FR2, W3), file('file-cycle', FCYC1, W),
];
const VERSIONS = [
  { id: 'ver-room', spaceId: S, fileId: 'file-room', createdByDeviceId: W, createdAt: iso(NOW - 9 * DAY), updatedAt: iso(NOW - 9 * DAY) },
  { id: 'ver-free', spaceId: S, fileId: 'file-free-w', createdByDeviceId: W, createdAt: iso(NOW - 9 * DAY), updatedAt: iso(NOW - 9 * DAY) },
  { id: 'ver-lost', spaceId: S, fileId: 'file-gone', createdByDeviceId: W, createdAt: iso(NOW - 9 * DAY), updatedAt: iso(NOW - 9 * DAY) },
];
const TAGS = [
  { id: 'file-room:rot', spaceId: S, fileId: 'file-room', tag: 'rot', createdByDeviceId: W, updatedAt: iso(NOW - 8 * DAY) },
  { id: 'file-free-w:a:b', spaceId: S, fileId: 'file-free-w', tag: 'a:b', createdByDeviceId: W, updatedAt: iso(NOW - 8 * DAY) },
];
const REQUESTS = [
  { id: 'req-open', spaceId: S, spaceFileId: 'file-free-w', requestedByDeviceId: W, status: 'pending', createdAt: iso(NOW - 3 * DAY), updatedAt: iso(NOW - 3 * DAY) },
  { id: 'req-done', spaceId: S, spaceFileId: 'file-room', requestedByDeviceId: W, status: 'accepted', decidedByDeviceId: F, createdAt: iso(NOW - 3 * DAY), updatedAt: iso(NOW - 2 * DAY) },
  { id: 'req-other', spaceId: S, spaceFileId: 'file-free-w', requestedByDeviceId: W3, status: 'pending', createdAt: iso(NOW - 3 * DAY), updatedAt: iso(NOW - 3 * DAY) },
];
const DL_OPEN = download('dl-open', R1);
const DL_PUBLIC = { ...download('dl-public', R1, { publicListed: true }) };
(DL_PUBLIC as Record<string, unknown>).seal = seal(DL_PUBLIC);
const DOWNLOADS = [DL_OPEN, DL_PUBLIC, download('dl-bound', R2, { access: 'bound', entryKeyId: 'key-1' }), download('dl-noroom', ''), download('dl-foreign', R1, {}, S2)];
const SETTINGS = [{ id: S, spaceId: S, retentionDays: 30, updatedAt: iso(NOW - DAY) }];

const RIGHTS = [
  { id: `${R1}:${W}`, spaceId: S, roomId: R1, memberDeviceId: W, canSee: true, canUpload: true, canDelete: false, updatedAt: iso(NOW - 7 * DAY) },
  { id: `${R1}:${G}`, spaceId: S, roomId: R1, memberDeviceId: G, canSee: true, canUpload: false, canDelete: false, updatedAt: iso(NOW - 7 * DAY) },
  { id: `${R2}:${W}`, spaceId: S, roomId: R2, memberDeviceId: W, canSee: true, canUpload: true, canDelete: true, updatedAt: iso(NOW - 7 * DAY) },
  { id: `${R2}:${W3}`, spaceId: S, roomId: R2, memberDeviceId: W3, canSee: false, canUpload: true, canDelete: true, updatedAt: iso(NOW - 7 * DAY) },
  { id: `${R1}:${RM}`, spaceId: S, roomId: R1, memberDeviceId: RM, canSee: true, canUpload: true, canDelete: true, updatedAt: iso(NOW - 7 * DAY) },
  { id: `${R1}:${W2}`, spaceId: S2, roomId: R1, memberDeviceId: W2, canSee: true, canUpload: true, canDelete: true, updatedAt: iso(NOW - 7 * DAY) },
];
const POLICY = { roles: ['verwalter'], issuedDeviceIds: [B, X], lastIssuedAt: iso(NOW - DAY), expiresAt: NOW + DAY };

const INDEX_KEYS: Record<string, string> = {
  folder: 'aregoland_space_index_folders',
  file: 'aregoland_space_index_files',
  fileVersion: 'aregoland_space_index_versions',
  fileTag: 'aregoland_space_index_tags',
  settings: 'aregoland_space_index_settings',
  fileDeleteRequest: 'aregoland_space_index_delete_requests',
  download: 'aregoland_space_index_downloads',
};

/** The worlds a case runs in: the stores as text. */
function worlds(): Record<string, Record<string, string>> {
  const index = {
    [INDEX_KEYS.folder]: JSON.stringify(FOLDERS),
    [INDEX_KEYS.file]: JSON.stringify(FILES),
    [INDEX_KEYS.fileVersion]: JSON.stringify(VERSIONS),
    [INDEX_KEYS.fileTag]: JSON.stringify(TAGS),
    [INDEX_KEYS.settings]: JSON.stringify(SETTINGS),
    [INDEX_KEYS.fileDeleteRequest]: JSON.stringify(REQUESTS),
    [INDEX_KEYS.download]: JSON.stringify(DOWNLOADS),
  };
  const policy = { [`aregoland_space_delegation:${S}`]: JSON.stringify(POLICY) };
  const rights = { aregoland_space_room_rights: JSON.stringify(RIGHTS) };
  const other = { ...house(), id: S2, founderId: X, members: [{ userId: X, name: 'X', role: 'founder', joinedAt: iso(NOW), deviceId: X }], rooms: [{ id: R1, name: 'A', cloudFolderId: FFOREIGN }] };
  return {
    full: { aregoland_spaces: JSON.stringify([house(), other]), ...index, ...policy, ...rights },
    'no policy': { aregoland_spaces: JSON.stringify([house(), other]), ...index, ...rights },
    'no index': { aregoland_spaces: JSON.stringify([house(), other]), ...policy, ...rights },
    'odd house': {
      aregoland_spaces: JSON.stringify([house({ roleDelegations: 'none', attachmentCloudFolder: undefined, rooms: undefined, founderId: undefined }), other]),
      ...index, ...policy, ...rights,
    },
    'no houses': { ...index, ...policy, ...rights },
  };
}

export async function build() {
  const env = installEnv('house-room-cloud-4015a');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(NOW);
      else super(...(args as [number]));
    }
    static now() { return NOW; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    if (!g.window) g.window = globalThis;
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const RC = await import('../../../src/app/lib/space-room-cloud');
    const Rights = await import('../../../src/app/lib/house-cloud-rights');
    const { listBridgeDeviceIds } = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const ls = globalThis.localStorage;
    const W_ALL = worlds();
    const KEYS = [...new Set(Object.values(W_ALL).flatMap((w) => Object.keys(w)))];

    const cases: Case[] = [];
    const BRIDGES: Record<string, string> = {};
    let current = '';
    let me = ME;
    const enter = (world: string, device: string) => {
      ls.clear();
      for (const [k, v] of Object.entries(W_ALL[world])) ls.setItem(k, v);
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: device, publicKeyJwk: {}, privateKeyJwk: {}, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      current = world;
      me = device;
      if (hausIdentity(S)?.deviceId !== device) throw new Error('house-room-cloud vectors: the identity did not take');
    };
    const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown, after = false) => {
      const argText: Record<string, string> = {};
      for (const [k, v] of Object.entries(args)) {
        const t = J(v);
        if (t !== undefined) argText[k] = t;
      }
      const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
      const bridges = JSON.stringify(Object.fromEntries([S, S2, 'space-unknown'].map((sp) => [sp, listBridgeDeviceIds(sp)])));
      if (BRIDGES[current] === undefined) BRIDGES[current] = bridges;
      else if (BRIDGES[current] !== bridges) throw new Error(`house-room-cloud vectors: the bridges of ${current} moved`);
      let ret: string | null;
      try {
        const v = run(fresh);
        ret = v === undefined ? null : JSON.stringify(v);
      } catch (err) {
        ret = `throws ${(err as Error)?.name ?? 'Error'}`;
      }
      const c: Case = { fn, args: argText, ret, world: current, me };
      if (after) c.after = ls.getItem('aregoland_spaces');
      cases.push(c);
    };

    const OPS = ['see', 'upload', 'delete'];
    const PEOPLE: unknown[] = [ME, F, F2, ADM, W, W2, W3, G, D, DX, DR, B, X, RM, NOROLE, '', ' ', ` ${W} `, undefined, null];
    const KINDS = ['folder', 'file', 'fileVersion', 'fileTag', 'fileDeleteRequest', 'download', 'settings'];
    const IDS: Record<string, unknown[]> = {
      folder: [FR1, FSUB, FSUB2, FROOT, FROOTSUB, FCYC1, FORPH, FFOREIGN, FROOMX, 'fold-unknown'],
      file: ['file-room', 'file-free-w', 'file-free-w2', 'file-free-adm', 'file-free-g', 'file-orphan', 'file-foreign', 'file-root', 'file-room-b', 'file-cycle', 'file-gone'],
      fileVersion: ['ver-room', 'ver-free', 'ver-lost', 'ver-unknown'],
      fileTag: ['file-room:rot', 'file-free-w:a:b', 'file-room:neu', 'file-free-w:x:y', 'kein-doppelpunkt', ':leer'],
      fileDeleteRequest: ['req-open', 'req-done', 'req-other', 'req-unknown'],
      download: ['dl-open', 'dl-public', 'dl-bound', 'dl-noroom', 'dl-foreign', 'dl-unknown'],
      settings: [S, 'anything'],
    };

    for (const world of Object.keys(W_ALL)) {
      for (const device of world === 'full' ? [ME, F, B] : [ME]) {
        enter(world, device);
        // ── the room of a folder ──
        for (const sp of world === 'full' ? [S, S2, 'space-unknown'] : [S]) {
          for (const f of FOLDER_IDS) {
            add('resolveRoomForFolderStrict', { spaceId: sp, folderId: f }, (a) => RC.resolveRoomForFolderStrict(a.spaceId as string, a.folderId as string));
            add('resolveRoomForFolder', { spaceId: sp, folderId: f }, (a) => RC.resolveRoomForFolder(a.spaceId as string, a.folderId as string));
          }
        }
        // ── the bridge's gate ──
        const people = device === ME ? PEOPLE : [device, W, G, X, B, ''];
        for (const f of FOLDER_IDS) {
          for (const op of OPS) {
            for (const who of people) {
              add('evaluateRoomCloudAccess', { spaceId: S, folderId: f, op, requesterDeviceId: who },
                (a) => RC.evaluateRoomCloudAccess(a.spaceId as string, a.folderId as string, a.op as never, a.requesterDeviceId as string));
            }
          }
        }
        for (const room of [R1, R2, R3, 'room-none', '']) {
          for (const op of OPS) {
            for (const who of people) {
              add('evaluateRoomAccess', { spaceId: S, roomId: room, op, requesterDeviceId: who },
                (a) => RC.evaluateRoomAccess(a.spaceId as string, a.roomId as string, a.op as never, a.requesterDeviceId as string));
            }
          }
        }
        if (world === 'full' && device !== ME) continue;
        // ── the room of an index record ──
        for (const sp of world === 'full' ? [S, S2] : [S]) {
          for (const kind of [...KINDS, 'bogus']) {
            for (const id of IDS[kind] ?? ['x']) {
              add('resolveRoomForIndexRecord', { spaceId: sp, kind, recordId: id }, (a) => RC.resolveRoomForIndexRecord(a.spaceId as string, a.kind as never, a.recordId as string));
            }
          }
        }
        // ── may this signer delete it ──
        const signers: unknown[] = world === 'full' ? [F, F2, ADM, W, W2, W3, G, D, DX, DR, B, X, RM, NOROLE, '', ' '] : [F, ADM, W, G, D, X];
        for (const kind of [...KINDS, ...(world === 'full' ? ['bogus'] : [])]) {
          for (const id of IDS[kind] ?? ['x']) {
            for (const signer of signers) {
              for (const claimed of world === 'full' ? [null, R1, ''] : [null]) {
                for (const at of world === 'full' ? [NOW, NOW - 20 * DAY] : [NOW]) {
                  add('mayDeviceDeleteIndexRecord', { args: { spaceId: S, kind, recordId: id, claimedRoomId: claimed, signerDeviceId: signer, at, now: NOW } },
                    (a) => RC.mayDeviceDeleteIndexRecord(a.args as never));
                }
              }
            }
          }
        }
        for (const now of [undefined, NOW + 40 * DAY, NOW - 6 * DAY]) {
          for (const signer of [D, DX, W]) {
            add('mayDeviceDeleteIndexRecord', { args: { spaceId: S, kind: 'file', recordId: 'file-room', claimedRoomId: null, signerDeviceId: signer, at: NOW - 4 * DAY, now } },
              (a) => RC.mayDeviceDeleteIndexRecord(a.args as never));
          }
        }
        for (const sp of ['space-unknown', S2]) {
          add('mayDeviceDeleteIndexRecord', { args: { spaceId: sp, kind: 'file', recordId: 'file-foreign', claimedRoomId: null, signerDeviceId: X, at: NOW, now: NOW } },
            (a) => RC.mayDeviceDeleteIndexRecord(a.args as never));
        }

        // ── may this signer write it ──
        const records: [string, unknown][] = [
          ...FOLDERS.map((r) => ['folder', r] as [string, unknown]),
          ['folder', folder('fold-new-in-room', FSUB)], ['folder', folder('fold-new-free', FROOT, S, W)], ['folder', folder('fold-new-root', null, S, W)],
          ['folder', folder('fold-new-unknown-parent', 'fold-unknown')], ['folder', { ...folder(FR1, FROOT), name: 'moved' }],
          ['folder', { ...folder(FROOMX, null) }], ['folder', { ...folder(FROOT, FR1, S, W) }], ['folder', { ...folder(FROOT, null, S, ADM) }],
          ...FILES.map((r) => ['file', r] as [string, unknown]),
          ['file', file('file-new-room', FSUB, W)], ['file', file('file-new-free', FROOT, W)], ['file', file('file-new-unknown', 'fold-unknown', W)],
          ['file', { ...file('file-free-w', FSUB, W) }], ['file', { ...file('file-free-adm', FROOTSUB, W) }], ['file', { ...file('file-free-w', FROOT, W, { deletedAt: iso(NOW) }) }],
          ['file', { ...file('file-free-adm', FROOTSUB, ADM, { deletedAt: iso(NOW) }) }], ['file', { ...file('file-trashed', FROOT, W, { deletedAt: null }) }],
          ['file', { ...file('file-free-w2', FROOT, W2, { name: 'neu' }) }],
          ...VERSIONS.map((r) => ['fileVersion', r] as [string, unknown]),
          ...TAGS.map((r) => ['fileTag', r] as [string, unknown]),
          ['fileTag', { id: 'file-free-adm:neu', spaceId: S, fileId: 'file-free-adm', tag: 'neu', createdByDeviceId: W, updatedAt: iso(NOW) }],
          ...REQUESTS.map((r) => ['fileDeleteRequest', r] as [string, unknown]),
          ['fileDeleteRequest', { ...REQUESTS[0], status: 'accepted' }], ['fileDeleteRequest', { ...REQUESTS[1], status: 'pending', updatedAt: iso(NOW) }],
          ['fileDeleteRequest', { id: 'req-new', spaceId: S, spaceFileId: 'file-room', requestedByDeviceId: W, status: 'pending', updatedAt: iso(NOW) }],
          ['fileDeleteRequest', { id: 'req-new-g', spaceId: S, spaceFileId: 'file-room', requestedByDeviceId: G, status: 'pending', updatedAt: iso(NOW) }],
          ...DOWNLOADS.map((r) => ['download', r] as [string, unknown]),
          ['download', download('dl-new', R1)], ['download', download('dl-new-r3', R3)], ['download', download('dl-new-unknown-room', 'room-later')],
          ['download', { ...DL_OPEN, publicListed: true }], ['download', { ...DL_OPEN, access: 'bound', entryKeyId: null }],
          ['download', { ...DL_OPEN, access: 'secret' }], ['download', { ...DL_OPEN, contentHash: 'AB'.repeat(32) }], ['download', { ...DL_OPEN, contentHash: 'ab' }],
          ['download', { ...DL_OPEN, sizeBytes: -1 }], ['download', { ...DL_OPEN, sizeBytes: 'zehn' }], ['download', { ...DL_OPEN, sizeBytes: Infinity }],
          ['download', { ...DL_OPEN, publicListed: 'ja' }], ['download', { ...DL_OPEN, chunkBytes: 8 }], ['download', { ...DL_OPEN, chunkBytes: 0 }],
          ['download', { ...DL_OPEN, chunkBytes: 1.5 }], ['download', { ...DL_OPEN, entryKeyId: 'k' }], ['download', { ...DL_OPEN, entryKeyId: undefined }],
          ['download', { ...DL_PUBLIC, access: 'bound', entryKeyId: 'k' }], ['download', { ...DL_PUBLIC, seal: undefined }],
          ['download', { ...DL_PUBLIC, seal: seal(DL_PUBLIC, { entry_id: 'dl-other' }) }], ['download', { ...DL_PUBLIC, seal: seal(DL_PUBLIC, { space_id: S2 }) }],
          ['download', { ...DL_PUBLIC, seal: seal(DL_PUBLIC, { content_hash: 'cd'.repeat(32) }) }], ['download', { ...DL_PUBLIC, seal: 'sealed' }],
          ['download', { ...DL_OPEN, roomId: 5 }], ['download', null], ['download', 'record'],
          ...SETTINGS.map((r) => ['settings', r] as [string, unknown]),
        ];
        const writers: unknown[] = world === 'full' ? [F, ADM, W, W2, W3, G, D, DX, DR, B, X, RM, NOROLE, ''] : [F, W, G, D, X];
        for (const [kind, record] of records) {
          for (const signer of writers) {
            for (const at of world === 'full' ? [NOW, NOW - 20 * DAY] : [NOW]) {
              add('mayDeviceWriteIndexRecord', { args: { spaceId: S, kind, record, signerDeviceId: signer, at, now: NOW } },
                (a) => RC.mayDeviceWriteIndexRecord(a.args as never));
            }
          }
        }
        add('mayDeviceWriteIndexRecord', { args: { spaceId: 'space-unknown', kind: 'file', record: FILES[0], signerDeviceId: F, at: NOW } },
          (a) => RC.mayDeviceWriteIndexRecord(a.args as never));
        add('mayDeviceWriteIndexRecord', { args: { spaceId: S, kind: 'bogus', record: FILES[0], signerDeviceId: W, at: NOW } },
          (a) => RC.mayDeviceWriteIndexRecord(a.args as never));
        for (const now of [undefined, NOW + 40 * DAY]) {
          add('mayDeviceWriteIndexRecord', { args: { spaceId: S, kind: 'settings', record: SETTINGS[0], signerDeviceId: D, at: NOW - 4 * DAY, now } },
            (a) => RC.mayDeviceWriteIndexRecord(a.args as never));
        }
      }
    }

    // ── the rights of the house cloud from a role ──
    for (const role of ['founder', 'admin', 'member', 'guest', 'custom-1', '', 'Founder', 'GUEST', 5, null, undefined]) {
      add('houseCloudRights', { role }, (a) => Rights.houseCloudRights(a.role as string));
    }

    // ── setting a room's folder ──
    const SETS: [string, unknown, unknown, unknown][] = [
      ['full', R3, 'fold-new'], ['full', R1, FR1], ['full', R1, null], ['full', R1, FR2], ['full', 'room-none', FR1],
      ['full', R3, null], ['full', R3, ''], ['no houses', R1, FR1], ['full', R2, undefined],
    ].map(([w, r, f]) => [w as string, S, r, f]);
    SETS.push(['full', 'space-unknown', R1, FR1], ['full', S2, R1, 'fold-x']);
    for (const [world, sp, room, folderId] of SETS) {
      for (const device of [ME, X]) {
        enter(world, device);
        add('setRoomCloudFolder', { spaceId: sp, roomId: room, folderId }, (a) => RC.setRoomCloudFolder(a.spaceId as string, a.roomId as string, a.folderId as string), true);
      }
    }
    for (const k of KEYS) ls.removeItem(k);

    return {
      note: 'Card 6 house cloud, slice a (4015a): every case is one web function (fn) with its arguments as JSON text (absent = undefined) in a world (world: the stores seeded, by name in `worlds`), this device in the house (me; the bridges per world and house in `bridges`) and its answer ret (JSON text, null = undefined, or throws <name>); setRoomCloudFolder carries the stored houses after (after).',
      sources: ['src/app/lib/space-room-cloud.ts', 'src/app/lib/house-cloud-rights.ts'],
      worlds: W_ALL,
      bridges: Object.fromEntries(Object.entries(BRIDGES).map(([w, b]) => [w, JSON.parse(b)])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-room-cloud: no case where ${what}`);
  };
  for (const reason of ['bridge', 'self', 'no-room', 'granted', 'not-member', 'unknown-folder', 'denied']) {
    any(`the bridge's gate said ${reason}`, (c) => c.fn === 'evaluateRoomCloudAccess' && (c.ret ?? '').includes(`"reason":"${reason}"`));
  }
  any('a folder resolved to a room', (c) => c.fn === 'resolveRoomForFolderStrict' && (c.ret ?? '').includes('"roomId":"room-'));
  any('a folder chain did not resolve', (c) => c.fn === 'resolveRoomForFolderStrict' && (c.ret ?? '').includes('"known":false'));
  for (const v of ['allow', 'deny', 'unresolved']) {
    any(`a write was ${v}`, (c) => c.fn === 'mayDeviceWriteIndexRecord' && c.ret === `"${v}"`);
  }
  any('a delete passed', (c) => c.fn === 'mayDeviceDeleteIndexRecord' && c.ret === 'true');
  any('a delete was refused', (c) => c.fn === 'mayDeviceDeleteIndexRecord' && c.ret === 'false');
  any('a room folder was set', (c) => c.fn === 'setRoomCloudFolder' && c.ret === 'true');
  any('something threw', (c) => String(c.ret).startsWith('throws'));
  if (doc.cases.length < 3000) problems.push(`house-room-cloud: only ${doc.cases.length} cases`);
  return problems;
}
