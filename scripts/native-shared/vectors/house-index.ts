/**
 * House cloud index vectors (N2, 3835cq, card 10): the house cloud's metadata
 * index as one device keeps it, written by the web app's own
 * `space-cloud-index-sync.ts`:
 *
 *   * the eight stores and the deletion notes after every step — saving
 *     (last write wins, the house boundary, a note that covers the record),
 *     removing, the chain folder, stamping, the record's fit to its house,
 *     the known kinds, attaching proofs, the own records still to be signed,
 *     the deletion archive, pruning, the snapshot messages;
 *   * the receive path with real rights: a house with founder, member, guest
 *     and a stranger, each signing as itself — writes, a file before its
 *     folder (deferred, then taken), the creator rule, deletions with and
 *     without proof and right, a snapshot, a request.
 *
 * Since 3835cq the store and the rules are the core's
 * (`core/src/cards/cloud/house_index.rs`); the committed file is the web app's
 * behaviour from before (`core/tests/vectors_house_index.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const ME_KEYS = { device: p256FromScalar(pattern(32, 80)), account: p256FromScalar(pattern(32, 81)) };
const F_KEYS = { device: p256FromScalar(pattern(32, 82)), account: p256FromScalar(pattern(32, 83)) };
const G_KEYS = { device: p256FromScalar(pattern(32, 84)), account: p256FromScalar(pattern(32, 85)) };
const X_KEYS = { device: p256FromScalar(pattern(32, 86)), account: p256FromScalar(pattern(32, 87)) };
const SPACE = 'sp-haus-1';
const OTHER_SPACE = 'sp-haus-2';
const KEYS = [
  'aregoland_space_index_folders', 'aregoland_space_index_files', 'aregoland_space_index_versions', 'aregoland_space_index_tags',
  'aregoland_space_index_settings', 'aregoland_space_index_delete_requests', 'aregoland_space_index_downloads', 'aregoland_space_index_deletions',
  'aregoland_sync_tombstones',
];
const iso = (ms: number) => new Date(ms).toISOString();
const H = 60 * 60 * 1000;
const DAY = 24 * H;

export async function build() {
  const env = installEnv('house-index-vectors-3835');
  // The env fixes `Date.now`; `new Date()` without arguments (the index's
  // `nowIso`) reads the real clock — pinned to the env's here.
  const RealDate = Date;
  class PinnedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  globalThis.Date = PinnedDate as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
    const ls = globalThis.localStorage;
    const people = {
      me: { ...ME_KEYS, id: await deriveDeviceIdFromJwk(ME_KEYS.device.publicJwk) },
      f: { ...F_KEYS, id: await deriveDeviceIdFromJwk(F_KEYS.device.publicJwk) },
      g: { ...G_KEYS, id: await deriveDeviceIdFromJwk(G_KEYS.device.publicJwk) },
      x: { ...X_KEYS, id: await deriveDeviceIdFromJwk(X_KEYS.device.publicJwk) },
    };
    type Who = keyof typeof people;
    /** Sign as `who` from now on (its identity and account key; its own certificate). */
    const be = (who: Who) => {
      const p = people[who];
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.id, publicKeyJwk: p.device.publicJwk, privateKeyJwk: p.device.privateJwk, keyType: 'jwk' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.account.publicJwk, privateKeyJwk: p.account.privateJwk, createdAt: iso(FIXED_NOW - DAY) }));
      ls.removeItem('aregoland_account_key_cert');
    };
    be('me');
    const ME = people.me.id; const F = people.f.id; const G = people.g.id; const X = people.x.id;
    ls.setItem('aregoland_spaces', JSON.stringify([
      { id: SPACE, name: 'Haus', founderId: F, members: [
        { deviceId: F, role: 'founder', name: 'F' }, { deviceId: ME, role: 'member', name: 'Ich' }, { deviceId: G, role: 'guest', name: 'Gast' },
      ] },
      { id: OTHER_SPACE, name: 'Anderes', founderId: X, members: [{ deviceId: X, role: 'founder', name: 'X' }, { deviceId: ME, role: 'member', name: 'Ich' }] },
    ]));

    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const w = await import('../../../src/app/lib/space-cloud-index-write-signature');
    const d = await import('../../../src/app/lib/space-cloud-index-delete-signature');
    const tomb = await import('../../../src/app/lib/device-sync-tombstones');
    const r = idx.spaceIndexRules;
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    // The page's events (the env's window has none): the index's own each step
    // fired (other modules' events, some of them late, are not this file's).
    let events: string[] = [];
    const win = globalThis as unknown as { dispatchEvent: (e: Event) => boolean };
    const realDispatch = win.dispatchEvent;
    win.dispatchEvent = (e: Event) => {
      if (!e.type.startsWith('aregoland-space-index-') && e.type !== 'aregoland-space-cloud-index-unsigned') return true;
      const detail = (e as CustomEvent).detail;
      events.push(detail === undefined ? e.type : `${e.type} ${JSON.stringify(detail)}`);
      return true;
    };
    try {
    const steps: Array<Record<string, unknown>> = [];
    const stores = () => Object.fromEntries(KEYS.map((k) => [k, ls.getItem(k)]));
    /** A step: `call` is what the core replays (none for the web's orchestration). */
    const step = async (name: string, f: () => unknown, call: Record<string, unknown> | null = null) => {
      let ret: unknown;
      events = [];
      try { ret = await f(); } catch (e) { ret = { throws: String(e) }; }
      steps.push({ name, call, ret: J(ret), events, stores: stores() });
    };
    // The rules' calls, each with what the core replays.
    const save = (name: string, kind: string, rec: Record<string, unknown>) =>
      step(name, () => r.save(kind as never, rec as never), { op: 'save', kind, record: J(rec) });
    const remove = (name: string, kind: string, space: string, id: string, at: number) =>
      step(name, () => r.remove(kind as never, space, id, at), { op: 'remove', kind, spaceId: space, id, at });
    const _set = (k: string, v: string | null) => (v === null ? ls.removeItem(k) : ls.setItem(k, v));

    const folder = (id: string, extra: Record<string, unknown> = {}) => ({
      spaceId: SPACE, id, parentFolderId: null, name: `Ordner ${id}`, createdByDeviceId: ME, createdAt: iso(FIXED_NOW - 3 * DAY), updatedAt: iso(FIXED_NOW - 2 * DAY), ...extra,
    });
    const file = (id: string, extra: Record<string, unknown> = {}) => ({
      spaceId: SPACE, id, folderId: 'fo-1', name: `Datei ${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 1234, storageProvider: 's3', storageKey: `k/${id}`,
      createdByDeviceId: ME, createdAt: iso(FIXED_NOW - 3 * DAY), mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null,
      recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null, updatedAt: iso(FIXED_NOW - 2 * DAY), ...extra,
    });

    // ── A. the stores ──
    await save('save a folder', 'folder', folder('fo-1'));
    await save('save it again, older', 'folder', folder('fo-1', { name: 'älter', updatedAt: iso(FIXED_NOW - 4 * DAY) }));
    await save('save it again, same stamp', 'folder', folder('fo-1', { name: 'gleich' }));
    await save('save it newer', 'folder', folder('fo-1', { name: 'neuer', updatedAt: iso(FIXED_NOW - DAY) }));
    await save('the same id from another house', 'folder', folder('fo-1', { spaceId: OTHER_SPACE, updatedAt: iso(FIXED_NOW) }));
    await save('a folder of the other house', 'folder', folder('fo-9', { spaceId: OTHER_SPACE }));
    await remove('remove it as this house', 'folder', SPACE, 'fo-9', FIXED_NOW - H);
    await remove('remove an unknown id (the note stays)', 'file', SPACE, 'f-unknown', FIXED_NOW - H);
    await save('a record the note covers', 'file', file('f-unknown', { updatedAt: iso(FIXED_NOW - 2 * H) }));
    await save('a record at the note', 'file', file('f-unknown', { updatedAt: iso(FIXED_NOW - H) }));
    await save('a record after the note', 'file', file('f-unknown', { updatedAt: iso(FIXED_NOW - H + 1) }));
    await step('an old-form note (bare id)', () => tomb.markTombstone('spaceidx_file', 'f-old', FIXED_NOW - H));
    await save('a record under the old-form note', 'file', file('f-old', { updatedAt: iso(FIXED_NOW - 2 * H) }));
    await save('no stamp loses to any', 'folder', folder('fo-1', { updatedAt: undefined }));
    await save('a broken stamp', 'folder', folder('fo-2', { updatedAt: 'gestern' }));
    await save('a stamp in another zone', 'folder', folder('fo-3', { updatedAt: '2026-10-20T13:00:00+02:00' }));
    await save('subfolder fo-4', 'folder', folder('fo-4', { parentFolderId: 'fo-1' }));
    await save('subfolder fo-5', 'folder', folder('fo-5', { parentFolderId: 'fo-4' }));
    await save('circle fo-a', 'folder', folder('fo-a', { parentFolderId: 'fo-b' }));
    await save('circle fo-b', 'folder', folder('fo-b', { parentFolderId: 'fo-a' }));
    // Read at the state after the last step (`after`).
    const after = () => steps[steps.length - 1].name;
    const chainsAfter = after();
    const chains = [['fo-5'], ['fo-4'], ['fo-1'], ['fo-a'], ['fo-b'], ['fo-unknown'], ['']].map(([f]) => ({ folder: f, ret: r.chainFolder(SPACE, f) }));
    const chainOther = r.chainFolder(OTHER_SPACE, 'fo-5');
    const reads = {
      folders: J(r.read('folder', SPACE)), otherFolders: J(r.read('folder', OTHER_SPACE)), one: J(r.readOne('folder', 'fo-4') ?? null),
      none: J(r.readOne('folder', 'fo-none') ?? null), files: J(r.read('file', SPACE)),
    };
    // Stamps.
    const stamps = [
      ['no stamp', { id: 's' }],
      ['an old stamp', { id: 's', updatedAt: iso(FIXED_NOW - DAY) }],
      ['a stamp 1 ms behind', { id: 's', updatedAt: iso(FIXED_NOW - 1) }],
      ['a stamp now', { id: 's', updatedAt: iso(FIXED_NOW) }],
      ['a stamp 2 min ahead', { id: 's', updatedAt: iso(FIXED_NOW + 2 * 60 * 1000) }],
      ['a stamp 10 min ahead (to the limit)', { id: 's', updatedAt: iso(FIXED_NOW + 10 * 60 * 1000) }],
      ['a broken stamp', { id: 's', updatedAt: 'x' }],
      ['with a write proof', { id: 's', updatedAt: iso(FIXED_NOW - DAY), writeProof: { v: 1 }, createProof: { v: 1 } }],
    ].map(([name, rec]) => ({ name, record: J(rec), ret: J(r.stamp(rec as never)) }));
    const fits = ([
      ['a file of the house', 'file', file('f-1')], ['another house', 'file', file('f-1', { spaceId: OTHER_SPACE })],
      ['no id', 'file', file('')], ['id a number', 'file', file('f-1', { id: 7 })], ['null', 'file', null], ['text', 'file', 'x'],
      ['settings of the house', 'settings', { spaceId: SPACE, id: SPACE }], ['settings under another id', 'settings', { spaceId: SPACE, id: OTHER_SPACE }],
    ] as Array<[string, string, unknown]>).map(([name, kind, rec]) => ({ name, kind, record: J(rec), ret: r.fits(kind as never, rec, SPACE) }));
    const kinds = ['folder', 'file', 'fileVersion', 'fileTag', 'settings', 'fileDeleteRequest', 'download', '__proto__', 'constructor', 'toString', 'replica', 5, null]
      .map((k) => ({ kind: J(k), ret: r.knownKind(k) }));

    // Proofs on stored records.
    const fo1 = r.readOne('folder', 'fo-1')!;
    const wp = await w.createSpaceIndexWriteProof({ kind: 'folder', record: fo1 as never });
    const cp = await w.createSpaceIndexCreateProof({ kind: 'folder', record: fo1 as never });
    const attachC = (name: string, rec: unknown) =>
      step(name, () => r.attachCreateProof('folder', rec as never, cp!), { op: 'attachCreateProof', kind: 'folder', record: J(rec), proof: J(cp) });
    const attachW = (name: string, rec: unknown) =>
      step(name, () => r.attachWriteProof('folder', rec as never, wp!), { op: 'attachWriteProof', kind: 'folder', record: J(rec), proof: J(wp) });
    await attachC('attach a creation proof', fo1);
    await attachC('attach it again (one there)', fo1);
    await attachW('attach a write proof', { ...fo1, createProof: cp });
    await attachW('attach to a changed record', { ...fo1, updatedAt: iso(FIXED_NOW) });
    await attachC('attach a creation proof once a write proof is there', { ...fo1 });
    // The own records still to sign.
    const req = (id: string, by: string, status: string) => ({ spaceId: SPACE, id, spaceFileId: 'f-1', requestedByDeviceId: by, reason: 'DSGVO', status,
      decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - DAY) });
    await save('my open request', 'fileDeleteRequest', req('dr-1', ME, 'pending'));
    await save('my decided request', 'fileDeleteRequest', req('dr-2', ME, 'accepted'));
    await save('the founder\'s open request', 'fileDeleteRequest', req('dr-3', F, 'pending'));
    await save('the founder\'s file', 'file', file('f-by-f', { createdByDeviceId: F }));
    await save('my version', 'fileVersion', { spaceId: SPACE, id: 'fv-1', fileId: 'f-unknown', storageProvider: 's3', storageKey: 'k/v', mimeType: 'application/pdf',
      sizeBytes: 5, mlsEpoch: null, folderKeyId: null, createdByDeviceId: ME, createdAt: iso(FIXED_NOW - DAY), archivedAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - DAY) });
    const todoAfter = after();
    const todo = (['folder', 'file', 'fileVersion', 'fileDeleteRequest', 'fileTag'] as const).map((kind) => ({ kind, ret: J(r.backfillTodo(kind, SPACE, ME)) }));
    await step('backfill the own records', () => idx.backfillOwnWriteProofs(SPACE));

    // The deletion archive.
    const fakeProof = (kind: string, id: string, at: number, space = SPACE) => ({ v: 1, space_id: space, record_kind: kind, record_id: id, room_id: null, deleted_at: iso(at), signer_id: ME });
    const archive = (name: string, p: unknown) => step(name, () => r.storeDeletion(p as never), { op: 'storeDeletion', proof: J(p) });
    await archive('archive a deletion', fakeProof('file', 'a-1', FIXED_NOW - H));
    await archive('an older one of the same record', fakeProof('file', 'a-1', FIXED_NOW - 2 * H));
    await archive('a newer one of the same record', fakeProof('file', 'a-1', FIXED_NOW - H + 5));
    await archive('another house\'s', fakeProof('file', 'a-2', FIXED_NOW - H, OTHER_SPACE));
    await archive('one older than 180 days', fakeProof('file', 'a-3', FIXED_NOW - 181 * DAY));
    await archive('a broken time', { ...fakeProof('folder', 'a-4', 0), deleted_at: 'x' });
    const archivedAfter = after();
    const archived = J(r.deletions(SPACE));
    // Pruning: notes now cover two records.
    await step('notes over two held records', () => {
      tomb.markTombstone('spaceidx_folder', `${SPACE}:fo-a`, FIXED_NOW - H);
      tomb.markTombstone('spaceidx_folder', 'fo-b', FIXED_NOW - H);
    });
    await step('pruned', () => r.prune(), { op: 'prune' });
    // Snapshots of this house (with the notes in their old form) and of the other.
    const snapshotsAfter = after();
    const snapshots = { house: J(r.snapshots(SPACE)), other: J(r.snapshots(OTHER_SPACE)), empty: J(r.snapshots('sp-leer')) };

    // ── B. the own writes and removals ──
    await step('save and send a file of mine', async () => {
      const ok = idx.saveAndBroadcastSpaceRecord('file', file('f-mine', { updatedAt: undefined }) as never, 'add');
      await new Promise((res) => setTimeout(res, 30));
      return ok;
    });
    await step('save and send an older copy (refused, nothing sent)', () => idx.saveAndBroadcastSpaceRecord('folder', folder('fo-1', { updatedAt: iso(FIXED_NOW - 10 * DAY) }) as never));
    await step('remove and send', async () => { await idx.removeAndBroadcastSpaceRecord('file', SPACE, 'f-mine'); });

    // ── C. the receive path ──
    const signed = async (who: Who, kind: string, rec: Record<string, unknown>, withCreate = false) => {
      be(who);
      let out = { ...rec };
      if (withCreate) {
        const c = await w.createSpaceIndexCreateProof({ kind: kind as never, record: out as never });
        if (c) out = { ...out, createProof: c };
      }
      const p = await w.createSpaceIndexWriteProof({ kind: kind as never, record: out as never });
      be('me');
      return p ? { ...out, writeProof: p } : out;
    };
    const deletion = async (who: Who, kind: string, id: string, room: string | null, at: number, space = SPACE) => {
      be(who);
      const p = await d.createSpaceIndexDeleteProof({ spaceId: space, kind: kind as never, recordId: id, roomId: room, deletedAt: iso(at) });
      be('me');
      return p;
    };
    const msg = (op: string, extra: Record<string, unknown>, space = SPACE) => ({ kind: 'space-cloud-index', op, space_id: space, ts: iso(FIXED_NOW), ...extra });
    const receive = (name: string, m: unknown, sender: string, space = SPACE) =>
      step(name, () => idx.applyIncomingSpaceCloudIndex(m as never, { spaceId: space, senderDeviceId: sender }));

    const fF = await signed('f', 'file', file('f-from-f', { createdByDeviceId: F, updatedAt: iso(FIXED_NOW - H) }), true);
    await receive('a file from the founder', msg('add', { record_kind: 'file', record: fF }), F);
    await receive('the same from a stranger', msg('add', { record_kind: 'file', record: { ...fF, name: 'fremd' } }), X);
    await receive('envelope of another house', msg('add', { record_kind: 'file', record: fF }), F, OTHER_SPACE);
    await receive('message names another house', msg('add', { record_kind: 'file', record: fF }, OTHER_SPACE), F);
    await receive('an unknown kind', msg('add', { record_kind: '__proto__', record: fF }), F);
    await receive('no proof', msg('update', { record_kind: 'file', record: file('f-noproof', { createdByDeviceId: F }) }), F);
    const fG = await signed('g', 'file', file('f-from-g', { createdByDeviceId: G, updatedAt: iso(FIXED_NOW - H) }), true);
    await receive('a guest writes roomless', msg('add', { record_kind: 'file', record: fG }), G);
    const sG = await signed('g', 'settings', { spaceId: SPACE, id: SPACE, defaultRetentionMode: 'all', defaultRetentionValue: null, updatedAt: iso(FIXED_NOW - H) });
    await receive('a guest writes the settings', msg('update', { record_kind: 'settings', record: sG }), G);
    const sF = await signed('f', 'settings', { spaceId: SPACE, id: SPACE, defaultRetentionMode: 'count', defaultRetentionValue: 3, updatedAt: iso(FIXED_NOW - H) });
    await receive('the founder writes the settings', msg('update', { record_kind: 'settings', record: sF }), F);
    const sOther = await signed('f', 'settings', { spaceId: SPACE, id: OTHER_SPACE, defaultRetentionMode: 'all', defaultRetentionValue: null, updatedAt: iso(FIXED_NOW - H) });
    await receive('settings under another house\'s id', msg('update', { record_kind: 'settings', record: sOther }), F);
    // A file before its folder: put back, then taken when the folder comes.
    const late = await signed('f', 'file', file('f-late', { folderId: 'fo-late', createdByDeviceId: F, updatedAt: iso(FIXED_NOW - H) }), true);
    await receive('a file before its folder', msg('add', { record_kind: 'file', record: late }), F);
    const lateFolder = await signed('f', 'folder', folder('fo-late', { parentFolderId: 'fo-gone', createdByDeviceId: F, updatedAt: iso(FIXED_NOW - H) }), true);
    await receive('its folder, itself before its parent', msg('add', { record_kind: 'folder', record: lateFolder }), F);
    const parent = await signed('f', 'folder', folder('fo-gone', { createdByDeviceId: F, updatedAt: iso(FIXED_NOW - H) }), true);
    await receive('the parent: all three taken', msg('add', { record_kind: 'folder', record: parent }), F);
    // The creator rule.
    const claimMe = await signed('f', 'file', file('f-claims-me', { createdByDeviceId: ME, createdAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - H) }));
    await receive('the founder names me creator without my proof: credited to the founder', msg('add', { record_kind: 'file', record: claimMe }), F);
    const oldClaim = await signed('f', 'file', file('f-old-claim', { createdByDeviceId: ME, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: iso(FIXED_NOW - H) }));
    await receive('the same, created before the cutoff: kept', msg('add', { record_kind: 'file', record: oldClaim }), F);
    be('me');
    const mine = file('f-proved', { createdByDeviceId: ME, createdAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - 2 * H) });
    const myCreate = await w.createSpaceIndexCreateProof({ kind: 'file', record: mine as never });
    const proved = await signed('f', 'file', { ...mine, createProof: myCreate, updatedAt: iso(FIXED_NOW - H) });
    await receive('my creation proof in it: kept', msg('update', { record_kind: 'file', record: proved }), F);
    const versionClaim = await signed('f', 'fileVersion', { spaceId: SPACE, id: 'fv-2', fileId: 'f-from-f', storageProvider: 's3', storageKey: 'k/v2', mimeType: 'application/pdf',
      sizeBytes: 5, mlsEpoch: null, folderKeyId: null, createdByDeviceId: F, createdAt: iso(FIXED_NOW - DAY), archivedAt: iso(FIXED_NOW - DAY), updatedAt: iso(FIXED_NOW - H) });
    await receive('a version whose file names the same creator', msg('add', { record_kind: 'fileVersion', record: versionClaim }), F);
    // Deletions.
    await receive('a removal without proof', msg('remove', { record_kind: 'file', record_id: 'f-from-f' }), F);
    const delG = await deletion('g', 'file', 'f-from-f', null, FIXED_NOW - 30 * 60 * 1000);
    await receive('a guest removes', msg('remove', { record_kind: 'file', record_id: 'f-from-f', deletion: delG }), G);
    const delOld = await deletion('f', 'file', 'f-from-f', null, FIXED_NOW - 2 * H);
    await receive('the founder removes, older than the held record', msg('remove', { record_kind: 'file', record_id: 'f-from-f', deletion: delOld }), F);
    const delF = await deletion('f', 'file', 'f-from-f', null, FIXED_NOW - 30 * 60 * 1000);
    await receive('the founder removes', msg('remove', { record_kind: 'file', record_id: 'f-from-f', deletion: delF }), F);
    const delOtherHouse = await deletion('f', 'folder', 'fo-9', null, FIXED_NOW - 30 * 60 * 1000);
    await receive('a removal of an id another house holds', msg('remove', { record_kind: 'folder', record_id: 'fo-9', deletion: delOtherHouse }), F);
    await save('the other house holds fo-9 again', 'folder', folder('fo-9', { spaceId: OTHER_SPACE, updatedAt: iso(FIXED_NOW - 3 * H) }));
    await receive('now a removal of that id', msg('remove', { record_kind: 'folder', record_id: 'fo-9', deletion: delOtherHouse }), F);
    const delAhead = await deletion('f', 'file', 'f-from-g', null, FIXED_NOW + 4 * 60 * 1000);
    await receive('a removal stamped ahead: the note at the receive time', msg('remove', { record_kind: 'file', record_id: 'f-from-g', deletion: delAhead }), F);
    // A snapshot: deletions, records of every kind, the unsigned notes not taken.
    const snapFile = await signed('f', 'file', file('f-snap', { createdByDeviceId: F, updatedAt: iso(FIXED_NOW - H) }), true);
    const snapTag = await signed('f', 'fileTag', { spaceId: SPACE, id: 'f-snap:rot', fileId: 'f-snap', tag: 'rot', updatedAt: iso(FIXED_NOW - H) });
    const delSnap = await deletion('f', 'folder', 'fo-2', null, FIXED_NOW - 20 * 60 * 1000);
    await receive('a snapshot', msg('snapshot', {
      records: { file: [snapFile, { ...fF, name: 'alt' }, 'kaputt', null], fileTag: [snapTag], folder: 'nichts', bogus: [snapFile] },
      tombstones: { spaceidx_file: { 'f-snap': FIXED_NOW } },
      deletions: [delSnap, { v: 1 }, null],
    }), F);
    await receive('a snapshot from a stranger', msg('snapshot', { records: { file: [snapFile] }, tombstones: {}, deletions: [delSnap] }), X);
    await receive('a request from the founder', msg('request', { requester_id: X }), F);
    await receive('a request from myself', msg('request', { requester_id: ME }), ME);
    await step('backfill again, the broken record gone', () => idx.backfillOwnWriteProofs(SPACE));
    events = [];

    // The chunks of a big house's snapshot (300 000 characters a message).
    const bigSpace = 'sp-gross';
    const bigNames = [0, 1, 2].map((i) => `${'n'.repeat(120_000)}-${i}`);
    for (const [i, name] of bigNames.entries()) r.save('folder', folder(`big-${i}`, { spaceId: bigSpace, name }) as never);
    const bigSnap = r.snapshots(bigSpace).map((m) => ({ kinds: Object.keys(m.records), ids: Object.values(m.records).flat().map((x) => (x as { id: string }).id), deletions: m.deletions?.length ?? 0, tombstones: J(m.tombstones) }));
    for (const i of [0, 1, 2]) r.remove('folder', bigSpace, `big-${i}`, FIXED_NOW - H);

    // The archive's cap (500, newest first).
    for (let i = 0; i < 502; i++) r.storeDeletion(fakeProof('fileTag', `cap-${i}`, FIXED_NOW - H - i * 1000) as never);
    const capped = r.deletions(SPACE);
    const cap = { count: capped.length, first: capped[0]?.record_id, last: capped[capped.length - 1]?.record_id };

    return {
      about: 'the house cloud index of one device (3835cq, card 10)',
      sources: ['src/app/lib/space-cloud-index-sync.ts'],
      note: 'Stores are the texts after each step (null = no key). Proofs are made by the app with fixed keys and the writer\'s deterministic ECDSA nonce: verify them, do not expect to reproduce them. `ret` is JSON text.',
      now: FIXED_NOW, me: ME, founder: F, guest: G, stranger: X, space: SPACE, otherSpace: OTHER_SPACE,
      steps, chainsAfter, chains, chainOther, reads, stamps, fits, kinds, todoAfter, todo, archivedAfter, archived, snapshotsAfter, snapshots, bigSnap, cap,
    };
    } finally {
      win.dispatchEvent = realDispatch;
    }
  } finally {
    globalThis.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((s) => s.name === name)?.stores as Record<string, string | null> | undefined;
  const has = (name: string, key: string, id: string) => (st(name)?.[key] ?? '').includes(`"id":"${id}"`);
  if (!has('a file from the founder', 'aregoland_space_index_files', 'f-from-f')) bad.push('house-index: the founder\'s file was not taken');
  if (has('a guest writes roomless', 'aregoland_space_index_files', 'f-from-g')) bad.push('house-index: a guest\'s roomless file was taken');
  if (!has('the parent: all three taken', 'aregoland_space_index_files', 'f-late')) bad.push('house-index: the deferred file was not taken');
  if (has('the founder removes', 'aregoland_space_index_files', 'f-from-f')) bad.push('house-index: the founder\'s removal did not remove');
  return bad;
}
