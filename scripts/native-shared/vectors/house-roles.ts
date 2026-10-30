/**
 * House role signature vectors (N2, 4010c; card 6 part 3c „signed roles"):
 * written by the web app's own functions in `space-role-signature.ts` and
 * `space-role-matrix-signature.ts` — the founder's delegation to a role
 * manager, the role grant of one member, the founder hand-over with its
 * chain, the signed role matrix with the admin switches and the founder-only
 * rights, and the receive gates built on them (the best grants, the roster
 * roles, the incoming founder, the incoming matrix, who may sign the matrix).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`) and its answer (`ret`, JSON
 * text, or `throws <name>`; a `Map` answer as its entries). A record-making
 * case also carries what the function read of this device (`device`: the
 * house identity, its account key, the founder this device knows, the sibling
 * persona, the account key certificate) and the strings it signed with their
 * signatures (`signed`). The signature checks are the core's own (card 2:
 * `cert` chain, `founder` approval) — the replay asks them of the core's
 * account card; `retired` lists the account keys this device holds as retired
 * (none here: the replay answers „not retired" for each).
 *
 * Since 4010c these functions are adapters over the core
 * (`core/src/cards/house/roles.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_roles.rs`). The ECDSA signatures come from the
 * writer's deterministic nonce (`env.ts`): verify them, do not expect to
 * reproduce them.
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** A `Map` (or anything) as JSON can carry it. */
function plain(v: unknown): unknown {
  if (v instanceof Map) return { $map: [...v.entries()].map(([k, x]) => [k, plain(x)]) };
  if (v instanceof Set) return { $set: [...v] };
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

export async function build() {
  const env = installEnv('house-roles-4010c');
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
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const roles = await import('../../../src/app/lib/space-role-signature');
    const matrix = await import('../../../src/app/lib/space-role-matrix-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { localFounderId, founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const { signedWithRetiredKey } = await import('../../../src/app/lib/founder-record-currency');
    const { approvalCanonical } = await import('../../../src/app/lib/founder-transfer-approval');
    const ls = globalThis.localStorage;

    // ── the people ───────────────────────────────────────────────────────────
    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person) => {
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.removeItem('aregoland_account_key_cert');
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-roles vectors: no cert');
    };
    const F = await person();   // the founder
    const D = await person();   // a role manager (delegate)
    const M = await person();   // a member
    const N = await person();   // the next founder
    const X = await person();   // a stranger
    const S = 'space-4010-roles';
    const S2 = 'space-4010-andere';
    const NOW = FIXED_NOW;
    const DAY = 24 * 60 * 60 * 1000;

    // A test approval key (our server's own stays out of a test).
    const appr = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const apprPub = await subtle.exportKey('jwk', appr.publicKey);
    const KEYS = [{ kty: 'EC', crv: 'P-256', x: apprPub.x, y: apprPub.y }];
    const approve = async <T extends { space_id: string; old_founder_id: string; new_founder_id: string }>(t: T) => {
      const data = { request_id: 7, space_id: t.space_id, old_founder_id: t.old_founder_id, new_founder_id: t.new_founder_id, approved_at: '2026-10-20T10:00:00.000Z' };
      const sig = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, { name: 'ECDSA', hash: 'SHA-256' }, appr.privateKey, new TextEncoder().encode(approvalCanonical(data)));
      return { ...t, approval: { v: 1, ...data, signature: Buffer.from(new Uint8Array(sig)).toString('base64') } };
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(plain(v))]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(plain(await run()));
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };

    /** A pure rule or a check: its arguments, the moment, the answer. */
    const rule = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      cases.push({ name, fn, args: argText(args), now, ret: await answer(run) });
    };

    /** A record-making function, as `p` on its device. */
    const made = async (name: string, fn: string, as: Person | null, spaceId: string, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      if (as) await actAs(as); else { ls.removeItem('aregoland_identity'); ls.removeItem('aregoland_account_key'); ls.removeItem('aregoland_account_key_cert'); }
      const identity = hausIdentity(spaceId);
      const founder = localFounderId(spaceId);
      // The house identity and the sibling persona cross as JSON text (their keys keep their member order).
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        founder,
        sibling: J(identity && founder && founder !== identity.deviceId ? founderSiblingPersona(spaceId, founder) : null),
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
      // The create functions take one argument object.
      cases.push({ name, fn, args: argText(fn.startsWith('create') ? { args } : args), now, device, signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── delegations ──────────────────────────────────────────────────────────
    const del = await made('delegation: the founder to a role manager', 'createRoleDelegation', F, S, { spaceId: S, delegateDeviceId: D.deviceId, now: NOW - 5 * DAY },
      () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, now: NOW - 5 * DAY }));
    const delBoth = await made('delegation: both rights, ten days', 'createRoleDelegation', F, S, { spaceId: S, delegateDeviceId: M.deviceId, capabilities: [roles.CAP_ASSIGN_ROOM_RIGHTS, roles.CAP_ASSIGN_ROLES], ttlDays: 10, now: NOW - DAY },
      () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: M.deviceId, capabilities: [roles.CAP_ASSIGN_ROOM_RIGHTS, roles.CAP_ASSIGN_ROLES], ttlDays: 10, now: NOW - DAY }));
    const revoke = await made('delegation: a withdrawal', 'createRoleDelegation', F, S, { spaceId: S, delegateDeviceId: D.deviceId, capabilities: [], now: NOW - DAY },
      () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [], now: NOW - DAY }));
    await made('delegation: not to myself', 'createRoleDelegation', F, S, { spaceId: S, delegateDeviceId: F.deviceId }, () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: F.deviceId }));
    await made('delegation: nobody', 'createRoleDelegation', F, S, { spaceId: S, delegateDeviceId: '' }, () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: '' }));
    await made('delegation: no identity', 'createRoleDelegation', null, S, { spaceId: S, delegateDeviceId: D.deviceId }, () => roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId }));
    await made('delegation: ttl 0 and stamp from the clock', 'createRoleDelegation', F, S2, { spaceId: S2, delegateDeviceId: X.deviceId, ttlDays: 0 }, () => roles.createRoleDelegation({ spaceId: S2, delegateDeviceId: X.deviceId, ttlDays: 0 }));

    // ── role grants ──────────────────────────────────────────────────────────
    const grantM = await made('grant: the founder makes a member admin', 'createRoleGrant', F, S, { spaceId: S, targetDeviceId: M.deviceId, roles: ['admin', 'Lehrer', 'admin', '', 'founder'], now: NOW - 2 * DAY },
      () => roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: ['admin', 'Lehrer', 'admin', '', 'founder'], now: NOW - 2 * DAY }));
    const grantX = await made('grant: the delegate gives a role', 'createRoleGrant', D, S, { spaceId: S, targetDeviceId: X.deviceId, roles: ['Lehrer'], delegation: del, now: NOW - 3 * DAY },
      () => roles.createRoleGrant({ spaceId: S, targetDeviceId: X.deviceId, roles: ['Lehrer'], delegation: del, now: NOW - 3 * DAY }));
    const grantLate = await made('grant: the delegate after the withdrawal', 'createRoleGrant', D, S, { spaceId: S, targetDeviceId: X.deviceId, roles: ['Mod'], delegation: del, now: NOW - 1000 },
      () => roles.createRoleGrant({ spaceId: S, targetDeviceId: X.deviceId, roles: ['Mod'], delegation: del, now: NOW - 1000 }));
    await made('grant: a delegation that names someone else', 'createRoleGrant', M, S, { spaceId: S, targetDeviceId: X.deviceId, roles: ['Lehrer'], delegation: del }, () => roles.createRoleGrant({ spaceId: S, targetDeviceId: X.deviceId, roles: ['Lehrer'], delegation: del }));
    await made('grant: no roles, stamp from the clock', 'createRoleGrant', F, S, { spaceId: S, targetDeviceId: M.deviceId, roles: [] }, () => roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: [] }));
    await made('grant: no identity', 'createRoleGrant', null, S, { spaceId: S, targetDeviceId: M.deviceId, roles: ['admin'] }, () => roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: ['admin'] }));

    // ── founder hand-overs ───────────────────────────────────────────────────
    const tFN0 = await made('hand-over: founder to the next', 'createFounderTransfer', F, S, { spaceId: S, newFounderId: N.deviceId, now: NOW - 4 * DAY },
      () => roles.createFounderTransfer({ spaceId: S, newFounderId: N.deviceId, now: NOW - 4 * DAY }));
    const tNM0 = await made('hand-over: the next to the member', 'createFounderTransfer', N, S, { spaceId: S, newFounderId: M.deviceId, now: NOW - 3 * DAY },
      () => roles.createFounderTransfer({ spaceId: S, newFounderId: M.deviceId, now: NOW - 3 * DAY }));
    const tXM0 = await made('hand-over: a stranger hands over a house not his', 'createFounderTransfer', X, S, { spaceId: S, newFounderId: M.deviceId, now: NOW - 2 * DAY },
      () => roles.createFounderTransfer({ spaceId: S, newFounderId: M.deviceId, now: NOW - 2 * DAY }));
    await made('hand-over: no identity', 'createFounderTransfer', null, S, { spaceId: S, newFounderId: M.deviceId }, () => roles.createFounderTransfer({ spaceId: S, newFounderId: M.deviceId }));
    const tFN = await approve(tFN0);
    const tNM = await approve(tNM0);
    const tXM = await approve(tXM0);

    // ── the role matrix ──────────────────────────────────────────────────────
    const custom = [
      { id: 'r2', name: 'Mod', color: '#f00', permissions: { removeMembers: true, moderateBlocks: true, visibleSettingsSections: ['b', 'a', 'b', 3] } },
      { id: 'r1', name: 'Lehrer', color: '#0f0', permissions: { manageRoles: true, inviteMembers: 1, moderateWishes: false } },
    ];
    const plainRoles = [{ id: 'r1', name: 'Lehrer', color: '#0f0', permissions: { manageRoles: true } }];
    const mF = await made('matrix: the founder signs, admin switch on', 'createRoleMatrixGrant', F, S, { spaceId: S, customRoles: custom, founderId: F.deviceId, updatedAt: NOW - 2 * DAY, admin: ['moderateBlocks', 'x'] },
      () => matrix.createRoleMatrixGrant({ spaceId: S, customRoles: custom, founderId: F.deviceId, updatedAt: NOW - 2 * DAY, admin: ['moderateBlocks', 'x'] }));
    const mD = await made('matrix: the delegate signs', 'createRoleMatrixGrant', D, S, { spaceId: S, customRoles: plainRoles, founderId: F.deviceId, updatedAt: NOW - 4 * DAY, delegation: del },
      () => matrix.createRoleMatrixGrant({ spaceId: S, customRoles: plainRoles, founderId: F.deviceId, updatedAt: NOW - 4 * DAY, delegation: del }));
    const mDAdds = await made('matrix: the delegate signs a founder-only right', 'createRoleMatrixGrant', D, S, { spaceId: S, customRoles: custom, founderId: F.deviceId, updatedAt: NOW - 4 * DAY + 1, delegation: del },
      () => matrix.createRoleMatrixGrant({ spaceId: S, customRoles: custom, founderId: F.deviceId, updatedAt: NOW - 4 * DAY + 1, delegation: del }));
    await made('matrix: not the founder, no delegation', 'createRoleMatrixGrant', M, S, { spaceId: S, customRoles: plainRoles, founderId: F.deviceId }, () => matrix.createRoleMatrixGrant({ spaceId: S, customRoles: plainRoles, founderId: F.deviceId }));
    await made('matrix: not a matrix', 'createRoleMatrixGrant', F, S, { spaceId: S, customRoles: { a: 1 }, founderId: F.deviceId }, () => matrix.createRoleMatrixGrant({ spaceId: S, customRoles: { a: 1 }, founderId: F.deviceId }));
    await made('matrix: no house', 'createRoleMatrixGrant', F, S, { spaceId: '', customRoles: [], founderId: F.deviceId }, () => matrix.createRoleMatrixGrant({ spaceId: '', customRoles: [], founderId: F.deviceId }));
    const space = { id: S, founderId: F.deviceId, customRoles: plainRoles, roleDelegations: [del], roleMatrix: mF };
    await made('sign matrix: the founder keeps the stored admin switch', 'signSpaceRoleMatrix', F, S, { space, opts: { now: NOW - 1000 } }, () => matrix.signSpaceRoleMatrix(space as never, { now: NOW - 1000 }));
    await made('sign matrix: the delegate signs with his delegation', 'signSpaceRoleMatrix', D, S, { space: { ...space, roleMatrix: undefined }, opts: { now: NOW - 4 * DAY + 5, admin: [] } },
      () => matrix.signSpaceRoleMatrix({ ...space, roleMatrix: undefined } as never, { now: NOW - 4 * DAY + 5, admin: [] }));
    await made('sign matrix: a member may not', 'signSpaceRoleMatrix', M, S, { space }, () => matrix.signSpaceRoleMatrix(space as never));
    await made('sign matrix: no house', 'signSpaceRoleMatrix', F, S, { space: { ...space, id: '' } }, () => matrix.signSpaceRoleMatrix({ ...space, id: '' } as never));

    // Every record above was made with a live account key: none is signed with a retired one.
    for (const r of [del, delBoth, revoke, grantM, grantX, grantLate, tFN0, mF, mD]) {
      if (await signedWithRetiredKey(r as never)) throw new Error('house-roles vectors: a record counts as retired');
    }
    ls.removeItem('aregoland_identity'); ls.removeItem('aregoland_account_key'); ls.removeItem('aregoland_account_key_cert');

    // ── canonical forms and pure rules ───────────────────────────────────────
    await rule('delegation canonical: caps sorted', 'roleDelegationCanonical', { d: delBoth }, () => roles.roleDelegationCanonical(delBoth));
    await rule('delegation canonical: odd values', 'roleDelegationCanonical', { d: { space_id: 5, delegate_device_id: null, capabilities: ['b', 'a', 'a'], issued_at: 1.5, expires_at: 'x', founder_id: 'f|g' } },
      () => roles.roleDelegationCanonical({ space_id: 5, delegate_device_id: null, capabilities: ['b', 'a', 'a'], issued_at: 1.5, expires_at: 'x', founder_id: 'f|g' } as never));
    await rule('delegation canonical: caps not a list', 'roleDelegationCanonical', { d: { ...del, capabilities: 'x' } }, () => roles.roleDelegationCanonical({ ...del, capabilities: 'x' } as never));
    await rule('grant canonical: founder', 'roleGrantCanonical', { g: grantM }, () => roles.roleGrantCanonical(grantM));
    await rule('grant canonical: delegate', 'roleGrantCanonical', { g: grantX }, () => roles.roleGrantCanonical(grantX));
    await rule('grant canonical: empty issuer is the founder form', 'roleGrantCanonical', { g: { ...grantM, issuer_id: '', roles: ['b', 'a'] } }, () => roles.roleGrantCanonical({ ...grantM, issuer_id: '', roles: ['b', 'a'] }));
    await rule('transfer canonical', 'founderTransferCanonical', { t: tFN }, () => roles.founderTransferCanonical(tFN));
    await rule('matrix canonical: founder', 'roleMatrixCanonical', { g: mF }, () => matrix.roleMatrixCanonical(mF));
    await rule('matrix canonical: delegate', 'roleMatrixCanonical', { g: mD }, () => matrix.roleMatrixCanonical(mD));
    for (const [label, cr, admin] of [
      ['two roles', custom, undefined], ['none', undefined, undefined], ['null', null, undefined], ['empty', [], ['moderateBlocks']],
      ['not a list', 'x', undefined], ['a null row', [null], undefined], ['a string row', ['x'], undefined], ['admin unknown', custom, ['y']],
      ['201 rows', Array.from({ length: 201 }, (_, i) => ({ id: `r${i}` })), undefined], ['200 rows', Array.from({ length: 200 }, (_, i) => ({ id: `r${200 - i}`, name: 'n' })), undefined],
      ['odd fields', [{ id: 5, name: ['x'], color: null, permissions: { moderateWishes: true, postNews: 'true', visibleSettingsSections: 'ab' } }, { name: 'ä', id: 'Z' }, { id: 'Z', name: 'a' }], ['moderateBlocks', 'moderateBlocks']],
      ['newer flags only up to the last set', [{ id: 'a', permissions: { moderateBlocks: true } }, { id: 'b', permissions: { moderateWishes: true } }], undefined],
    ] as Array<[string, unknown, unknown[] | undefined]>) {
      await rule(`canonical matrix: ${label}`, 'canonicalRoleMatrix', { customRoles: cr, opts: admin ? { admin } : undefined }, () => matrix.canonicalRoleMatrix(cr, admin ? { admin } : undefined));
    }
    for (const [label, m] of [['signed', mF.matrix], ['old form', mD.matrix], ['not a string', 5], ['broken', '{x'], ['admin not a list', '{"admin":"moderateBlocks"}'], ['admin twice', '{"admin":["moderateBlocks","moderateBlocks","q"]}'], ['null', 'null']] as Array<[string, unknown]>) {
      await rule(`admin flags: ${label}`, 'roleMatrixAdminFlags', { matrix: m }, () => matrix.roleMatrixAdminFlags(m));
    }
    for (const [label, sp] of [
      ['the founder\'s matrix', { founderId: F.deviceId, roleMatrix: mF }], ['another founder', { founderId: N.deviceId, roleMatrix: mF }],
      ['no matrix', { founderId: F.deviceId }], ['no founder', { roleMatrix: mF }], ['no switch', { founderId: F.deviceId, roleMatrix: mD }],
    ] as Array<[string, unknown]>) {
      await rule(`admin allows: ${label}`, 'roleMatrixAdminAllows', { space: sp, flag: 'moderateBlocks' }, () => matrix.roleMatrixAdminAllows(sp as never, 'moderateBlocks'));
    }
    await rule('admin allows: null space', 'roleMatrixAdminAllows', { space: null, flag: 'moderateBlocks' }, () => matrix.roleMatrixAdminAllows(null as never, 'moderateBlocks'));
    for (const [label, inc, base] of [
      ['no base', { customRoles: custom, matrix: mF.matrix }, undefined], ['same base', { customRoles: custom, matrix: mF.matrix }, { customRoles: custom, matrix: mF.matrix }],
      ['base without admin', { customRoles: custom, matrix: mF.matrix }, { customRoles: custom }], ['renamed role', { customRoles: [{ name: 'Mod2', permissions: { moderateBlocks: true } }], matrix: '[]' }, { customRoles: custom }],
      ['plain', { customRoles: plainRoles, matrix: mD.matrix }, null], ['rows not a list', { customRoles: 'x', matrix: 5 }, undefined],
    ] as Array<[string, unknown, unknown]>) {
      await rule(`adds founder-only: ${label}`, 'roleMatrixAddsFounderOnly', { incoming: inc, base }, () => matrix.roleMatrixAddsFounderOnly(inc as never, base as never));
    }
    for (const [label, sp] of [
      ['with admin switch', { founderId: F.deviceId, customRoles: [...custom, { name: 'guest', permissions: { moderateBlocks: true } }, { name: '', permissions: { moderateWishes: true } }, null], roleMatrix: mF }],
      ['without', { founderId: F.deviceId, customRoles: plainRoles }], ['null', null], ['roles not a list', { customRoles: {} }],
    ] as Array<[string, unknown]>) {
      await rule(`founder-only names: ${label}`, 'founderOnlyRoleNames', { space: sp }, () => matrix.founderOnlyRoleNames(sp as never));
    }
    for (const [label, sp] of [
      ['current', { founderId: F.deviceId, customRoles: custom, roleMatrix: mF }], ['changed since', { founderId: F.deviceId, customRoles: plainRoles, roleMatrix: mF }],
      ['another founder', { founderId: N.deviceId, customRoles: custom, roleMatrix: mF }], ['none', { founderId: F.deviceId, customRoles: custom }],
      ['delegate adding founder-only', { founderId: F.deviceId, customRoles: custom, roleMatrix: mDAdds }], ['delegate plain', { founderId: F.deviceId, customRoles: plainRoles, roleMatrix: mD }],
    ] as Array<[string, unknown]>) {
      await rule(`matrix current: ${label}`, 'roleMatrixIsCurrent', { space: sp }, () => matrix.roleMatrixIsCurrent(sp as never));
    }
    for (const [label, r, f] of [['carries', ['Lehrer', 'Mod'], ['Mod']], ['none', ['Lehrer'], ['Mod']], ['no list', undefined, ['Mod']], ['no founder-only', ['Mod'], []], ['numbers', [5, 'Mod'], ['Mod']]] as Array<[string, unknown, unknown]>) {
      await rule(`grant carries founder-only: ${label}`, 'roleGrantCarriesFounderOnly', { roles: r, founderOnlyRoles: f }, () => roles.roleGrantCarriesFounderOnly(r as never, f as never));
    }
    const rmembers = [
      { deviceId: F.deviceId, role: 'founder' }, { deviceId: 'a', role: 'admin' }, { deviceId: 'b', roles: ['Lehrer'] }, { deviceId: 'c', role: 'guest', roles: ['guest'] },
      { deviceId: 'd', role: 'Mod' }, { deviceId: '', role: 'admin' }, null, { deviceId: 'a', roles: ['admin'] }, { deviceId: 'e', role: 'member', roles: ['founder'] },
    ];
    const rcustom = [{ name: 'Lehrer', permissions: { manageRoles: true } }, { name: 'guest', permissions: { manageRoles: true } }, { name: 'Mod', permissions: { manageRoles: 'yes' } }, { name: 5 }, null];
    await rule('entitled managers', 'entitledRoleManagers', { args: { members: rmembers, customRoles: rcustom, founderId: F.deviceId } }, () => roles.entitledRoleManagers({ members: rmembers as never, customRoles: rcustom as never, founderId: F.deviceId }));
    await rule('entitled managers: none given', 'entitledRoleManagers', { args: { founderId: F.deviceId } }, () => roles.entitledRoleManagers({ founderId: F.deviceId } as never));
    const dels = [del, revoke, delBoth, { ...delBoth, issued_at: NOW + DAY }];
    for (const [label, who, at, cap] of [
      ['before the withdrawal', D.deviceId, NOW - 3 * DAY, undefined], ['after the withdrawal', D.deviceId, NOW, undefined], ['before any', D.deviceId, NOW - 6 * DAY, undefined],
      ['room rights', M.deviceId, NOW, roles.CAP_ASSIGN_ROOM_RIGHTS], ['expired', M.deviceId, NOW + 9 * DAY, undefined], ['from the future', M.deviceId, NOW + DAY, undefined], ['a stranger', X.deviceId, NOW, undefined],
    ] as Array<[string, string, number, string | undefined]>) {
      await rule(`delegation allows: ${label}`, 'delegationAllowsAt', { delegations: dels, delegateDeviceId: who, at, capability: cap }, () => roles.delegationAllowsAt(dels, who, at, cap));
      await rule(`delegation caps: ${label}`, 'delegationCapsAt', { delegations: dels, delegateDeviceId: who, at }, () => roles.delegationCapsAt(dels, who, at));
    }
    await rule('delegation caps: caps not a list', 'delegationCapsAt', { delegations: [{ ...del, capabilities: 'x' }], delegateDeviceId: D.deviceId, at: NOW - 4 * DAY }, () => roles.delegationCapsAt([{ ...del, capabilities: 'x' }] as never, D.deviceId, NOW - 4 * DAY));
    for (const [label, a] of [
      ['issue, renew, revoke', { delegations: [del, delBoth], entitledDeviceIds: [M.deviceId, 'new', ''], roomRightsDeviceIds: ['new', M.deviceId], now: NOW }],
      ['renew before the end', { delegations: [delBoth], entitledDeviceIds: [M.deviceId], roomRightsDeviceIds: [M.deviceId], now: NOW + 3 * DAY }],
      ['nothing to do', { delegations: [delBoth], entitledDeviceIds: [M.deviceId], roomRightsDeviceIds: [M.deviceId], now: NOW }],
      ['a withdrawn one is not revoked again', { delegations: [del, revoke], entitledDeviceIds: [], now: NOW }],
      ['shrink', { delegations: [delBoth], entitledDeviceIds: [M.deviceId], now: NOW }],
    ] as Array<[string, Record<string, unknown>]>) {
      await rule(`plan delegations: ${label}`, 'planDelegationChanges', { args: a }, () => roles.planDelegationChanges(a as never));
    }
    for (const [label, inc, loc] of [
      ['no local', tNM, null], ['newer', tNM, tFN], ['older', tFN, tNM], ['same', tFN, tFN], ['other house', tFN, { ...tNM, space_id: S2 }],
      ['local stamp broken', tFN, { ...tNM, transferred_at: 'x' }], ['incoming stamp broken', { ...tNM, transferred_at: '9' }, tFN], ['none incoming', null, tFN],
    ] as Array<[string, unknown, unknown]>) {
      await rule(`transfer newer: ${label}`, 'transferIsNewer', { incoming: inc, localTransfer: loc, spaceId: S }, () => roles.transferIsNewer(inc as never, loc as never, S));
    }
    const many = Array.from({ length: 40 }, (_, i) => ({ ...tFN, transferred_at: NOW - 100 * DAY + i, account_signature: `s${i}` }));
    for (const [label, chain, links] of [
      ['ordered and deduplicated', [tNM, tFN, tNM], [tFN, null, undefined]], ['other house and broken links dropped', [{ ...tFN, space_id: S2 }, { ...tFN, v: 2 }, { ...tFN, account_signature: '' }, 'x'], [tNM]],
      ['capped to the newest', many, []], ['chain not a list', { a: tFN }, [tNM]],
    ] as Array<[string, unknown, unknown[]]>) {
      await rule(`append chain: ${label}`, 'appendFounderTransferChain', { chain, links, spaceId: S }, () => roles.appendFounderTransferChain(chain, links as never, S));
    }
    for (const [label, l, i] of [['later wins', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z'], ['earlier loses', '2026-10-02T00:00:00.000Z', '2026-10-01T00:00:00.000Z'], ['no incoming', 'x', undefined], ['no local', undefined, 'y'], ['incoming unreadable', '2026-10-01T00:00:00.000Z', 'gestern'], ['local unreadable', 'gestern', '2026-10-01T00:00:00.000Z'], ['same', '2026-10-01', '2026-10-01']] as Array<[string, string | undefined, string | undefined]>) {
      await rule(`founder last seen: ${label}`, 'monotonicFounderLastSeen', { local: l, incoming: i }, () => roles.monotonicFounderLastSeen(l, i));
    }

    // ── checks ───────────────────────────────────────────────────────────────
    const forged = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const expD = { spaceId: S, founderId: F.deviceId };
    for (const [label, d, ex] of [
      ['valid', del, expD], ['the withdrawal is valid too', revoke, expD], ['for that delegate', del, { ...expD, delegateDeviceId: D.deviceId }], ['for another delegate', del, { ...expD, delegateDeviceId: M.deviceId }],
      ['another founder', del, { ...expD, founderId: N.deviceId }], ['another house', del, { ...expD, spaceId: S2 }], ['forged caps', forged(del, 'capabilities', ['assign-roles', 'x']), expD],
      ['forged expiry', forged(del, 'expires_at', del.expires_at + DAY), expD], ['caps not a list', forged(del, 'capabilities', 'assign-roles'), expD], ['v 2', forged(del, 'v', 2), expD],
      ['to the founder himself', forged(del, 'delegate_device_id', F.deviceId), expD], ['stamp a string', forged(del, 'issued_at', String(del.issued_at)), expD], ['null', null, expD],
      ['signature of another record', forged(del, 'account_signature', grantM.account_signature), expD], ['cert of another device', forged(del, 'founder_account_key_cert', grantX.founder_account_key_cert), expD],
    ] as Array<[string, unknown, Record<string, unknown>]>) {
      await rule(`verify delegation: ${label}`, 'verifyRoleDelegation', { delegation: d, expected: ex }, () => roles.verifyRoleDelegation(d as never, ex as never));
    }
    const expG = { spaceId: S, founderId: F.deviceId, now: NOW };
    for (const [label, gr, ex] of [
      ['founder grant', grantM, { ...expG, targetDeviceId: M.deviceId }], ['for another member', grantM, { ...expG, targetDeviceId: X.deviceId }], ['forged roles', forged(grantM, 'roles', ['admin', 'founder']), expG],
      ['delegate grant, new', grantX, expG], ['delegate grant, withdrawal known, new', grantX, { ...expG, knownDelegations: [revoke] }], ['delegate grant, withdrawal known, kept', grantX, { ...expG, knownDelegations: [revoke], grandfathered: true }],
      ['delegate grant after the withdrawal, kept', grantLate, { ...expG, knownDelegations: [revoke], grandfathered: true }], ['delegate grant into a founder-only role', grantX, { ...expG, founderOnlyRoles: ['Lehrer'] }],
      ['delegate grant into a founder-only role, kept', grantX, { ...expG, founderOnlyRoles: ['Lehrer'], grandfathered: true }], ['delegate grant without its delegation', forged(grantX, 'delegation', undefined), expG],
      ['issuer is the founder', forged(grantX, 'issuer_id', F.deviceId), expG], ['from the future', forged(grantM, 'granted_at', NOW + 6 * 60_000), expG], ['just within the tolerance', forged(grantM, 'granted_at', NOW + 5 * 60_000), expG],
      ['another house', grantM, { ...expG, spaceId: S2 }], ['another founder', grantM, { ...expG, founderId: N.deviceId }], ['roles not a list', forged(grantM, 'roles', 'admin'), expG],
      ['no target', forged(grantM, 'target_device_id', ''), expG], ['null', null, expG],
    ] as Array<[string, unknown, Record<string, unknown>]>) {
      await rule(`verify grant: ${label}`, 'verifyRoleGrant', { grant: gr, expected: ex }, () => roles.verifyRoleGrant(gr as never, ex as never));
    }
    const expT = { spaceId: S, currentFounderId: F.deviceId, newFounderId: N.deviceId };
    for (const [label, t, ex, keys] of [
      ['valid', tFN, expT, KEYS], ['no approval', tFN0, expT, KEYS], ['approval for another hand-over', { ...tFN, approval: tNM.approval }, expT, KEYS],
      ['another approval key', tFN, expT, [{ kty: 'EC', crv: 'P-256', x: F.acctPub.x, y: F.acctPub.y }]], ['not from the current founder', tXM, { ...expT, currentFounderId: F.deviceId, newFounderId: M.deviceId }, KEYS],
      ['to another', tFN, { ...expT, newFounderId: M.deviceId }, KEYS], ['stamp forged', forged(tFN, 'transferred_at', tFN.transferred_at + 1), expT, KEYS], ['null', null, expT, KEYS],
    ] as Array<[string, unknown, Record<string, unknown>, unknown]>) {
      await rule(`verify transfer: ${label}`, 'verifyFounderTransfer', { transfer: t, expected: ex, approvalKeys: keys }, () => roles.verifyFounderTransfer(t as never, ex as never, keys as never));
    }
    const expM = { spaceId: S, founderId: F.deviceId, now: NOW };
    for (const [label, gr, ex] of [
      ['founder matrix', mF, { ...expM, customRoles: custom }], ['matrix changed around it', mF, { ...expM, customRoles: plainRoles }], ['delegate matrix', mD, { ...expM, customRoles: plainRoles }],
      ['delegate matrix after the withdrawal', mD, { ...expM, customRoles: plainRoles, knownDelegations: [revoke] }], ['delegate matrix after the withdrawal, kept', mD, { ...expM, customRoles: plainRoles, knownDelegations: [revoke], grandfathered: true }],
      ['delegate adds founder-only', mDAdds, { ...expM, customRoles: custom }], ['delegate carries founder-only forward', mDAdds, { ...expM, customRoles: custom, founderOnlyBase: { customRoles: custom } }],
      ['from the future', forged(mF, 'updated_at', NOW + DAY), { ...expM, customRoles: custom }], ['no founder expected', mF, { ...expM, founderId: '', customRoles: custom }],
      ['matrix empty', forged(mF, 'matrix', ''), { ...expM, customRoles: custom }], ['null', null, { ...expM, customRoles: custom }],
    ] as Array<[string, unknown, Record<string, unknown>]>) {
      await rule(`verify matrix: ${label}`, 'verifyRoleMatrixGrant', { grant: gr, expected: ex }, () => matrix.verifyRoleMatrixGrant(gr as never, ex as never));
    }
    for (const [label, loc, inc] of [
      ['keeps the newest per delegate', [del], [revoke, delBoth]], ['drops forged', [], [forged(del, 'capabilities', ['x']), 'x', null, { delegate_device_id: 'q', issued_at: 'x' }]],
      ['a withdrawal kept when capped', Array.from({ length: 205 }, (_, i) => ({ ...del, delegate_device_id: `z${i}`, issued_at: NOW - i })), [revoke]], ['nothing', undefined, 'x'],
    ] as Array<[string, unknown, unknown]>) {
      await rule(`merge delegations: ${label}`, 'mergeRoleDelegations', { spaceId: S, founderId: F.deviceId, local: loc, incoming: inc }, () => roles.mergeRoleDelegations(S, F.deviceId, loc, inc));
    }
    for (const [label, lm, im, kd, fo] of [
      ['the newest valid per member', [{ deviceId: M.deviceId, roleGrant: grantM }], [{ deviceId: M.deviceId, roleGrant: forged(grantM, 'granted_at', grantM.granted_at + 1) }, { deviceId: X.deviceId, roleGrant: grantX }], [del], undefined],
      ['withdrawal: kept stays, new is refused', [{ deviceId: X.deviceId, roleGrant: grantX }], [{ deviceId: X.deviceId, roleGrant: grantLate }], [revoke], undefined],
      ['founder-only role from a delegate', [], [{ deviceId: X.deviceId, roleGrant: grantX }], [del], ['Lehrer']],
      ['nothing', undefined, undefined, undefined, undefined], ['a grant on the wrong member', [], [{ deviceId: X.deviceId, roleGrant: grantM }], [], undefined],
    ] as Array<[string, unknown, unknown, unknown, unknown]>) {
      await rule(`best grants: ${label}`, 'computeBestGrants', { spaceId: S, founderId: F.deviceId, localMembers: lm, incomingMembers: im, knownDelegations: kd, now: NOW, founderOnlyRoles: fo },
        () => roles.computeBestGrants(S, F.deviceId, lm as never, im as never, kd as never, NOW, fo as never));
    }
    const merged = [
      { deviceId: F.deviceId, role: 'admin', roleGrant: grantM }, { deviceId: N.deviceId, role: 'founder' }, { deviceId: M.deviceId, role: 'founder', roles: ['founder', 'admin'] },
      { deviceId: X.deviceId, role: 'guest' }, { deviceId: 'old', role: 'member' }, { deviceId: 'between', role: 'founder' }, { deviceId: 'nobody', role: 'admin' },
    ];
    const local = new Map<string, unknown>([['old', { deviceId: 'old', roles: ['Lehrer', 'founder'] }], [X.deviceId, { deviceId: X.deviceId, role: 'founder' }]]);
    for (const [label, a] of [
      ['a hand-over', { founderId: N.deviceId, oldFounderId: F.deviceId, formerFounderIds: ['between'], bestGrants: new Map([[M.deviceId, grantM], [X.deviceId, { ...grantX, roles: [] }]]), localById: local }],
      ['no change', { founderId: F.deviceId, bestGrants: new Map(), localById: new Map() }],
      ['a passed founder with a grant since', { founderId: N.deviceId, formerFounderIds: [M.deviceId], bestGrants: new Map([[M.deviceId, grantM]]), localById: local }],
    ] as Array<[string, Record<string, unknown>]>) {
      await rule(`roster roles: ${label}`, 'applyRosterRoles', { members: merged, args: a }, () => roles.applyRosterRoles(merged as never, a as never));
    }
    const R = (extra: Record<string, unknown>) => ({ spaceId: S, now: NOW, approvalKeys: KEYS, ...extra });
    for (const [label, a] of [
      ['first sync, no chain', R({ localFounderId: undefined, incomingFounderId: N.deviceId })],
      ['first sync, a chain up to the incoming one', R({ localFounderId: undefined, incomingFounderId: M.deviceId, incomingTransfer: tNM, incomingChain: [tFN, tNM] })],
      ['first sync, a chain to someone else', R({ localFounderId: undefined, incomingFounderId: X.deviceId, incomingChain: [tFN] })],
      ['unchanged', R({ localFounderId: F.deviceId, incomingFounderId: F.deviceId })], ['no incoming founder', R({ localFounderId: F.deviceId, incomingFounderId: undefined })],
      ['a single hand-over', R({ localFounderId: F.deviceId, incomingFounderId: N.deviceId, incomingTransfer: tFN })],
      ['a missed hand-over through the chain', R({ localFounderId: F.deviceId, incomingFounderId: M.deviceId, incomingTransfer: tNM, incomingChain: [tNM, tFN] })],
      ['a hand-over without approval', R({ localFounderId: F.deviceId, incomingFounderId: N.deviceId, incomingTransfer: tFN0 })],
      ['a stranger\'s hand-over', R({ localFounderId: F.deviceId, incomingFounderId: M.deviceId, incomingTransfer: tXM })],
      ['a replay at the floor', R({ localFounderId: N.deviceId, incomingFounderId: F.deviceId, incomingTransfer: tFN, localTransfer: tNM })],
      ['a chain behind the local floor', R({ localFounderId: F.deviceId, incomingFounderId: M.deviceId, incomingChain: [tFN, tNM], localChain: [tNM] })],
      ['a claim without anything', R({ localFounderId: F.deviceId, incomingFounderId: X.deviceId })],
    ] as Array<[string, Record<string, unknown>]>) {
      await rule(`incoming founder: ${label}`, 'resolveIncomingFounderId', { args: a }, () => roles.resolveIncomingFounderId(a as never));
    }
    const RM = (extra: Record<string, unknown>) => ({ spaceId: S, founderId: F.deviceId, now: NOW, knownDelegations: [del], ...extra });
    for (const [label, a] of [
      ['a newer signed matrix comes in', RM({ localCustomRoles: plainRoles, localGrant: mD, incomingCustomRoles: custom, incomingGrant: mF })],
      ['an older one stays out', RM({ localCustomRoles: custom, localGrant: mF, incomingCustomRoles: plainRoles, incomingGrant: mD })],
      ['an unsigned one stays out', RM({ localCustomRoles: plainRoles, localGrant: undefined, incomingCustomRoles: custom, incomingGrant: undefined })],
      ['a forged one stays out', RM({ localCustomRoles: plainRoles, incomingCustomRoles: custom, incomingGrant: forged(mF, 'updated_at', mF.updated_at + 1) })],
      ['a delegate adding founder-only stays out', RM({ localCustomRoles: plainRoles, incomingCustomRoles: custom, incomingGrant: mDAdds })],
      ['the local floor holds after a local change', RM({ localCustomRoles: plainRoles, localGrant: mF, incomingCustomRoles: plainRoles, incomingGrant: mD })],
      ['first matrix on a fresh device', RM({ localCustomRoles: undefined, incomingCustomRoles: custom, incomingGrant: mF })],
      ['local list not a list', RM({ localCustomRoles: 'x', incomingCustomRoles: 'y', incomingGrant: { updated_at: 'x' } })],
    ] as Array<[string, Record<string, unknown>]>) {
      await rule(`incoming matrix: ${label}`, 'resolveIncomingRoleMatrix', { args: a }, () => matrix.resolveIncomingRoleMatrix(a as never));
    }
    for (const [label, a] of [
      ['the founder', { spaceId: S, founderId: F.deviceId, roleDelegations: [del], myDeviceId: F.deviceId, now: NOW }],
      ['the delegate before the withdrawal', { spaceId: S, founderId: F.deviceId, roleDelegations: [del], myDeviceId: D.deviceId, now: NOW - 3 * DAY }],
      ['the delegate after the withdrawal', { spaceId: S, founderId: F.deviceId, roleDelegations: [del, revoke], myDeviceId: D.deviceId, now: NOW }],
      ['a member', { spaceId: S, founderId: F.deviceId, roleDelegations: [del], myDeviceId: M.deviceId, now: NOW }],
      ['nobody', { spaceId: S, founderId: F.deviceId, roleDelegations: [del], myDeviceId: '', now: NOW }],
    ] as Array<[string, Record<string, unknown>]>) {
      await rule(`matrix signer: ${label}`, 'resolveRoleMatrixSigner', { args: a }, () => matrix.resolveRoleMatrixSigner(a as never));
    }

    return {
      note: 'Card 6 signed roles (4010c): every case is one web function of space-role-signature.ts / space-role-matrix-signature.ts with its arguments (args, each JSON text; a Map as {$map:[[k,v]…]}), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). Record-making cases add what the function read of this device (device: signer = house identity with its account key as JSON text, founder = the founder this device knows, sibling = the founder-sibling persona as JSON text, cert = the account key certificate) and the strings signed with their signatures (signed). The signature checks are card 2\'s (cert chain, founder approval); no record here is signed with a retired key.',
      approvalKeys: KEYS,
      people: Object.fromEntries(Object.entries({ F, D, M, N, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 200) problems.push('house-roles: fewer cases than written');
  for (const c of doc.cases) {
    if (typeof c.ret === 'string' && c.ret.startsWith('throws') && !String(c.name).includes('null')) problems.push(`house-roles: ${c.name} throws`);
  }
  return problems;
}
