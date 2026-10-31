/**
 * House room-rights vectors (N2, 4010d; card 6 part 3d „room rights"):
 * written by the web app's own functions in `space-room-rights-signature.ts`,
 * `space-room-rights-sync.ts` and `space-member-gate.ts` — the signed rights of
 * one member in one room (see, upload, delete; a withdrawal is a signed record
 * too), who may sign them, the records and the archive of signed withdrawals
 * on this device, the snapshot a house sends, the receive gate of every
 * incoming change, and the one door „is this device still a member of this
 * house?".
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`), the stores before (`seed`)
 * and after (`stores`, text or `null`) and its answer (`ret`, JSON text, or
 * `throws <name>`). A record-making case also carries what it read of this
 * device (`device`: the house identity with its account key as JSON text, the
 * sibling persona, the certificate) and the strings it signed (`signed`). The
 * signature checks are the core's own (card 2); the deletion notes are card
 * 2's sync part, so the replay keeps them in the same store.
 *
 * Since 4010d these functions are adapters over the core
 * (`core/src/cards/house/{roles,room_rights,gate}.rs`), so writing this file
 * runs the core — the committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_house_room_rights.rs`). The ECDSA signatures
 * come from the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** The stores a case reads and writes. */
const STORES = ['aregoland_spaces', 'aregoland_space_room_rights', 'aregoland_space_room_rights_revoked', 'aregoland_sync_tombstones'];

export async function build() {
  const env = installEnv('house-room-rights-4010d');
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
  // The retries of a change a member did not receive wait 30 s and more: not here.
  const realTimeout = g.setTimeout;
  g.setTimeout = ((fn: () => void, ms?: number) => ((ms ?? 0) >= 30_000 ? 0 : (realTimeout as typeof setTimeout)(fn, ms))) as typeof setTimeout;
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const roles = await import('../../../src/app/lib/space-role-signature');
    const sig = await import('../../../src/app/lib/space-room-rights-signature');
    const sync = await import('../../../src/app/lib/space-room-rights-sync');
    const gate = await import('../../../src/app/lib/space-member-gate');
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
      if (!p) { for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k); return; }
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.removeItem('aregoland_account_key_cert');
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-room-rights vectors: no cert');
    };
    const F = await person();
    const D = await person();
    const M = await person();
    const X = await person();
    const S = 'space-4010-rooms';
    const S2 = 'space-4010-nebenan';
    const ROOM = 'room-4010-a';
    const ROOM2 = 'room-4010-b';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();

    // The founder's delegations: the room-rights power, and one with the role power only.
    await actAs(F);
    const delRooms = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [roles.CAP_ASSIGN_ROLES, roles.CAP_ASSIGN_ROOM_RIGHTS], now: NOW - 5 * DAY });
    const delRolesOnly = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: M.deviceId, now: NOW - 5 * DAY });
    const revokeD = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [], now: NOW - DAY });
    if (!delRooms || !delRolesOnly || !revokeD) throw new Error('house-room-rights vectors: no delegation');

    const house = (extra: Record<string, unknown> = {}) => ({
      id: S, name: 'Haus', founderId: F.deviceId,
      members: [
        { deviceId: F.deviceId, role: 'founder', roles: ['founder'] },
        { deviceId: D.deviceId, role: 'admin', roles: ['admin'] },
        { deviceId: M.deviceId, role: 'member', roles: ['member'], memberDevices: { devices: [{ deviceId: M.deviceId }, { deviceId: 'm-tablet' }, { deviceId: '' }, null] } },
      ],
      removedMembers: [{ deviceId: 'gone-1', removedAt: iso(NOW - DAY) }, { deviceId: 5 }],
      channels: [{ id: `${S}-global` }, { id: 'ch-1' }, { id: '' }],
      rooms: [{ id: ROOM, channels: [{ id: 'ch-room-1' }, null] }, { id: ROOM2 }],
      roleDelegations: [delRooms, delRolesOnly],
      ...extra,
    });
    const other = { id: S2, founderId: X.deviceId, members: [{ deviceId: X.deviceId }], channels: [{ id: 'ch-1' }] };
    const spacesText = (list: unknown[]) => JSON.stringify(list);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };

    /** One web function: as `p`, on `seed`, at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown,
      o: { seed?: Record<string, string | null>; now?: number; space?: string } = {}) => {
      clock = o.now ?? NOW;
      await actAs(as);
      for (const k of STORES) ls.removeItem(k);
      const seed = { aregoland_spaces: spacesText([house(), other]), ...(o.seed ?? {}) };
      for (const [k, v] of Object.entries(seed)) if (v !== null) ls.setItem(k, v);
      gate.resetSpaceMemberGateCache();
      const spaceId = o.space ?? S;
      const identity = as ? hausIdentity(spaceId) : null;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && identity.deviceId !== F.deviceId ? founderSiblingPersona(spaceId, F.deviceId) : null),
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
      for (const k of STORES) stores[k] = ls.getItem(k);
      cases.push({ name, fn, args: argText(args), now: clock, seed, device, signed, ret, stores });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the signed record ────────────────────────────────────────────────────
    const R = { canSee: true, canUpload: true, canDelete: false };
    const t1 = iso(NOW - 2 * DAY);
    const gF = await add('grant: the founder', 'createRoomRightsGrant', F, { args: { spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId } },
      () => sig.createRoomRightsGrant({ spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId }));
    const gD = await add('grant: the delegate with the room power', 'createRoomRightsGrant', D, { args: { spaceId: S, roomId: ROOM2, targetDeviceId: M.deviceId, rights: { canSee: 1, canUpload: 0, canDelete: 'x' }, updatedAt: iso(NOW - 3 * DAY), founderId: F.deviceId, delegation: delRooms } },
      () => sig.createRoomRightsGrant({ spaceId: S, roomId: ROOM2, targetDeviceId: M.deviceId, rights: { canSee: 1, canUpload: 0, canDelete: 'x' } as never, updatedAt: iso(NOW - 3 * DAY), founderId: F.deviceId, delegation: delRooms }));
    const gRolesOnly = await add('grant: a delegate with the role power only signs (and is refused later)', 'createRoomRightsGrant', M, { args: { spaceId: S, roomId: ROOM, targetDeviceId: D.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId, delegation: delRolesOnly } },
      () => sig.createRoomRightsGrant({ spaceId: S, roomId: ROOM, targetDeviceId: D.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId, delegation: delRolesOnly }));
    const gRev = await add('grant: the founder withdraws', 'createRoomRightsGrant', F, { args: { spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: { canSee: false, canUpload: false, canDelete: false }, revoked: true, updatedAt: iso(NOW - DAY), founderId: F.deviceId } },
      () => sig.createRoomRightsGrant({ spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: { canSee: false, canUpload: false, canDelete: false }, revoked: true, updatedAt: iso(NOW - DAY), founderId: F.deviceId }));
    for (const [label, as, a] of [
      ['an unreadable stamp', F, { spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: R, updatedAt: 'gestern', founderId: F.deviceId }],
      ['no room', F, { spaceId: S, roomId: '', targetDeviceId: M.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId }],
      ['not the founder, no delegation', M, { spaceId: S, roomId: ROOM, targetDeviceId: D.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId }],
      ['a delegation that names someone else', D, { spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId, delegation: delRolesOnly }],
      ['no identity', null, { spaceId: S, roomId: ROOM, targetDeviceId: M.deviceId, rights: R, updatedAt: t1, founderId: F.deviceId }],
    ] as Array<[string, Person | null, Record<string, unknown>]>) {
      await add(`grant: ${label}`, 'createRoomRightsGrant', as, { args: a }, () => sig.createRoomRightsGrant(a as never));
    }
    await add('canonical: founder', 'roomRightsGrantCanonical', null, { g: gF }, () => sig.roomRightsGrantCanonical(gF));
    await add('canonical: delegate', 'roomRightsGrantCanonical', null, { g: gD }, () => sig.roomRightsGrantCanonical(gD));
    await add('canonical: withdrawal', 'roomRightsGrantCanonical', null, { g: gRev }, () => sig.roomRightsGrantCanonical(gRev));
    const exp = { spaceId: S, founderId: F.deviceId, now: NOW };
    const forged = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    for (const [label, gr, ex] of [
      ['founder grant', gF, { ...exp, roomId: ROOM, targetDeviceId: M.deviceId, updatedAt: t1 }], ['another room expected', gF, { ...exp, roomId: ROOM2 }], ['another stamp expected', gF, { ...exp, updatedAt: iso(NOW) }],
      ['forged flags', forged(gF, 'can_delete', true), exp], ['flags not booleans', forged(gF, 'can_see', 1), exp], ['a withdrawal expected', gF, { ...exp, revoked: true }], ['the withdrawal', gRev, { ...exp, revoked: true }],
      ['the withdrawal read as a grant', gRev, exp], ['delegate grant', gD, exp], ['delegate grant, withdrawal of his delegation known', gD, { ...exp, knownDelegations: [revokeD] }],
      ['delegate grant, withdrawal known, kept', gD, { ...exp, knownDelegations: [revokeD], grandfathered: true }], ['delegate with the role power only', gRolesOnly, exp],
      ['from the future', gF, { ...exp, now: NOW - 2 * DAY - 6 * 60_000 }], ['just inside the tolerance', gF, { ...exp, now: NOW - 2 * DAY - 5 * 60_000 }], ['stamp unreadable', forged(gF, 'updated_at', 'x'), exp],
      ['another house', gF, { ...exp, spaceId: S2 }], ['another founder', gF, { ...exp, founderId: X.deviceId }], ['null', null, exp],
    ] as Array<[string, unknown, Record<string, unknown>]>) {
      await add(`verify: ${label}`, 'verifyRoomRightsGrant', null, { grant: gr, expected: ex }, () => sig.verifyRoomRightsGrant(gr as never, ex as never));
    }
    for (const [label, a] of [
      ['the founder', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRooms], myDeviceId: F.deviceId, now: NOW }],
      ['the delegate with the room power', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRooms, delRolesOnly], myDeviceId: D.deviceId, now: NOW }],
      ['the delegate after the withdrawal', { spaceId: S, founderId: F.deviceId, roleDelegations: [revokeD], myDeviceId: D.deviceId, now: NOW }],
      ['a delegate with the role power only', { spaceId: S, founderId: F.deviceId, roleDelegations: [delRolesOnly], myDeviceId: M.deviceId, now: NOW }],
      ['nobody', { spaceId: S, founderId: F.deviceId, roleDelegations: [], myDeviceId: '', now: NOW }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`signer: ${label}`, 'resolveRoomRightsSigner', null, { args: a }, () => sig.resolveRoomRightsSigner(a as never));
    }

    // ── the member gate ──────────────────────────────────────────────────────
    const gateSeeds: Array<[string, string | null]> = [['two houses', null], ['no houses', null], ['broken', '{x'], ['not a list', '{"a":1}'], ['a list with junk', JSON.stringify([null, 5, { id: '' }, { id: S, founderId: F.deviceId, members: 'x' }])]];
    for (const [label, raw] of gateSeeds) {
      const seed = label === 'two houses' ? {} : { aregoland_spaces: raw };
      const q = async (fn: string, args: Record<string, unknown>, run: () => unknown) => add(`gate ${label}: ${fn} ${JSON.stringify(Object.values(args))}`, fn, null, args, run, { seed: seed as Record<string, string | null> });
      for (const [sp, dev] of [[S, F.deviceId], [S, M.deviceId], [S, 'm-tablet'], [S, 'gone-1'], [S, X.deviceId], [S2, X.deviceId], ['unknown', F.deviceId], [S, ''], ['', F.deviceId]]) {
        await q('isSpaceMemberDevice', { spaceId: sp, deviceId: dev }, () => gate.isSpaceMemberDevice(sp, dev));
        await q('isRemovedFromSpace', { spaceId: sp, deviceId: dev }, () => gate.isRemovedFromSpace(sp, dev));
      }
      for (const ch of [`${S}-global`, 'ch-1', 'ch-room-1', 'call:group:x', '', 'nope']) {
        await q('spaceIdOfChannel', { channelId: ch }, () => gate.spaceIdOfChannel(ch));
        for (const dev of [M.deviceId, 'gone-1', 'stranger']) await q('judgeChannelSender', { channelId: ch, senderDeviceId: dev }, () => gate.judgeChannelSender(ch, dev));
      }
    }
    for (const v of ['member', 'removed', 'unknown', 'no-space', 'x']) await add(`outsider: ${v}`, 'channelSenderIsOutsider', null, { verdict: v }, () => gate.channelSenderIsOutsider(v as never));

    // ── the records on this device ───────────────────────────────────────────
    const rec = (g0: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      spaceId: g0.space_id, id: `${g0.room_id}:${g0.target_device_id}`, updatedAt: g0.updated_at, roomId: g0.room_id, memberDeviceId: g0.target_device_id,
      canSee: g0.can_see, canUpload: g0.can_upload, canDelete: g0.can_delete, grant: g0, ...extra,
    });
    const recF = rec(gF);
    const recD = rec(gD);
    const legacy = { spaceId: S, id: `${ROOM2}:${D.deviceId}`, updatedAt: iso(NOW - 10 * DAY), roomId: ROOM2, memberDeviceId: D.deviceId, canSee: true, canUpload: false, canDelete: false };
    const stored = (list: unknown[]) => JSON.stringify(list);
    const withRecs = { aregoland_space_room_rights: stored([recF, recD, legacy, { spaceId: S2, id: 'r:x', updatedAt: t1, roomId: 'r', memberDeviceId: 'x' }, { broken: true }]) };
    await add('read: a house', 'readRoomRights', null, { spaceId: S }, () => sync.readRoomRights(S), { seed: withRecs });
    await add('read: nothing stored', 'readRoomRights', null, { spaceId: S }, () => sync.readRoomRights(S));
    await add('read: broken store', 'readRoomRights', null, { spaceId: S }, () => sync.readRoomRights(S), { seed: { aregoland_space_room_rights: '{x' } });
    for (const [label, room, dev, seed] of [
      ['a member', ROOM, M.deviceId, withRecs], ['a removed member keeps nothing', ROOM, 'gone-1', { aregoland_space_room_rights: stored([{ ...recF, id: `${ROOM}:gone-1`, memberDeviceId: 'gone-1' }]) }],
      ['none given', ROOM2, F.deviceId, withRecs], ['another house\'s record', 'r', 'x', withRecs],
    ] as Array<[string, string, string, Record<string, string>]>) {
      await add(`member rights: ${label}`, 'getMemberRoomRights', null, { spaceId: S, roomId: room, memberDeviceId: dev }, () => sync.getMemberRoomRights(S, room, dev), { seed });
    }
    for (const [label, as] of [['the founder', F], ['the delegate', D], ['a member', M], ['no identity', null]] as Array<[string, Person | null]>) {
      await add(`may assign: ${label}`, 'mayAssignRoomRights', as, { spaceId: S }, () => sync.mayAssignRoomRights(S));
    }
    await add('may assign: an unknown house', 'mayAssignRoomRights', F, { spaceId: 'unknown' }, () => sync.mayAssignRoomRights('unknown'), { space: 'unknown' });
    await add('set: the founder gives rights', 'setMemberRoomRights', F, { spaceId: S, roomId: ROOM, memberDeviceId: M.deviceId, rights: R }, () => sync.setMemberRoomRights(S, ROOM, M.deviceId, R));
    await add('set: the founder changes them', 'setMemberRoomRights', F, { spaceId: S, roomId: ROOM, memberDeviceId: M.deviceId, rights: { canSee: 1, canUpload: 0, canDelete: 'yes' } },
      () => sync.setMemberRoomRights(S, ROOM, M.deviceId, { canSee: 1, canUpload: 0, canDelete: 'yes' } as never), { seed: withRecs });
    await add('set: the delegate', 'setMemberRoomRights', D, { spaceId: S, roomId: ROOM2, memberDeviceId: M.deviceId, rights: R }, () => sync.setMemberRoomRights(S, ROOM2, M.deviceId, R));
    await add('set: a member may not', 'setMemberRoomRights', M, { spaceId: S, roomId: ROOM, memberDeviceId: D.deviceId, rights: R }, () => sync.setMemberRoomRights(S, ROOM, D.deviceId, R), { seed: withRecs });
    await add('set: after an archived withdrawal', 'setMemberRoomRights', F, { spaceId: S, roomId: ROOM, memberDeviceId: M.deviceId, rights: R }, () => sync.setMemberRoomRights(S, ROOM, M.deviceId, R),
      { seed: { aregoland_space_room_rights_revoked: stored([gRev]) } });
    await add('remove: the founder withdraws', 'removeMemberRoomRights', F, { spaceId: S, roomId: ROOM, memberDeviceId: M.deviceId }, () => sync.removeMemberRoomRights(S, ROOM, M.deviceId), { seed: withRecs });
    await add('remove: a member may not', 'removeMemberRoomRights', M, { spaceId: S, roomId: ROOM, memberDeviceId: M.deviceId }, () => sync.removeMemberRoomRights(S, ROOM, M.deviceId), { seed: withRecs });
    await add('backfill: the founder signs the legacy record and the delegate\'s', 'backfillRoomRightsGrants', F, { spaceId: S }, () => sync.backfillRoomRightsGrants(S), { seed: withRecs });
    await add('backfill: not the founder', 'backfillRoomRightsGrants', D, { spaceId: S }, () => sync.backfillRoomRightsGrants(S), { seed: withRecs });
    await add('backfill: nothing to do', 'backfillRoomRightsGrants', F, { spaceId: S }, () => sync.backfillRoomRightsGrants(S), { seed: { aregoland_space_room_rights: stored([recF]) } });
    const tombs = JSON.stringify({ space_room_rights: { [`${ROOM2}:${M.deviceId}`]: NOW - 4 * DAY } });
    await add('snapshot: records, withdrawals and notes', 'buildSnapshots', null, { spaceId: S }, () => sync.buildSnapshots(S),
      { seed: { ...withRecs, aregoland_space_room_rights_revoked: stored([gRev, { ...gRev, space_id: S2 }]), aregoland_sync_tombstones: tombs } });
    await add('snapshot: nothing', 'buildSnapshots', null, { spaceId: S }, () => sync.buildSnapshots(S));
    const big = Array.from({ length: 260 }, (_, i) => ({ ...recF, id: `${ROOM}:x${i}`, memberDeviceId: `x${i}` }));
    await add('snapshot: cut by size', 'buildSnapshots', null, { spaceId: S }, () => sync.buildSnapshots(S).map((m) => ({ n: m.records.length, r: m.revocations?.length ?? 0, first: m.records[0]?.id ?? null })),
      { seed: { aregoland_space_room_rights: stored(big) } });

    // ── what comes in ────────────────────────────────────────────────────────
    const env0 = { spaceId: S, senderDeviceId: D.deviceId };
    const inc = (label: string, message: unknown, envelope: unknown, seed: Record<string, string> = {}, as: Person | null = M) =>
      add(`incoming: ${label}`, 'applyIncomingRoomRights', as, { message, envelope }, () => sync.applyIncomingRoomRights(message as never, envelope as never), { seed });
    const op = (o: string, extra: Record<string, unknown>) => ({ kind: 'space-room-rights', op: o, space_id: S, ts: iso(NOW), ...extra });
    await inc('a signed record', op('add', { record: recF }), env0);
    await inc('a delegate\'s record', op('update', { record: recD }), env0);
    await inc('flags changed around the grant', op('add', { record: { ...recF, canDelete: true } }), env0);
    await inc('an unsigned record', op('add', { record: legacy }), env0);
    await inc('extra fields stay out', op('add', { record: { ...recF, evil: 1 } }), env0);
    await inc('an older one than stored', op('add', { record: recF }), env0, { aregoland_space_room_rights: stored([{ ...recF, updatedAt: iso(NOW) }]) });
    await inc('from a stranger', op('add', { record: recF }), { spaceId: S, senderDeviceId: 'stranger' });
    await inc('another house in the message', { ...op('add', { record: recF }), space_id: S2 }, env0);
    await inc('a withdrawal', op('remove', { record_id: recF.id, revocation: gRev }), env0, withRecsMap());
    await inc('a withdrawal older than the stored record', op('remove', { record_id: recF.id, revocation: gRev }), env0, { aregoland_space_room_rights: stored([{ ...recF, updatedAt: iso(NOW) }]) });
    await inc('a bare removal', op('remove', { record_id: recF.id }), env0, withRecsMap());
    await inc('a record after its withdrawal', op('add', { record: recF }), env0, { aregoland_space_room_rights_revoked: stored([gRev]) });
    await inc('a snapshot', op('snapshot', { records: [recF, recD, legacy, null], tombstones: { space_room_rights: { [recD.id]: NOW } }, revocations: [gRev] }), env0);
    await inc('a request from a member', op('request', { requester_id: 'elsewhere' }), env0, withRecsMap(), F);
    await inc('no founder known', op('add', { record: recF }), env0, { aregoland_spaces: spacesText([house({ founderId: undefined, members: [{ deviceId: D.deviceId }] })]) });
    await inc('nothing', null, env0);

    function withRecsMap(): Record<string, string> {
      return { aregoland_space_room_rights: stored([recF, recD, legacy]) };
    }

    for (const k of STORES) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 room rights (4010d): every case is one web function of space-room-rights-signature.ts / space-room-rights-sync.ts / space-member-gate.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed) and after (stores), and its answer (ret, JSON text or "throws <name>"). Record-making cases add what the function read of this device (device: signer as JSON text, sibling as JSON text, cert) and the strings it signed (signed). The signature checks are card 2\'s; the deletion notes are card 2\'s sync part (aregoland_sync_tombstones).',
      people: Object.fromEntries(Object.entries({ F, D, M, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.setTimeout = realTimeout;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 250) problems.push('house-room-rights: fewer cases than written');
  return problems;
}
