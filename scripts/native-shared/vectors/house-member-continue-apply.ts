/**
 * House member continue — the founder's apply and the member's answer (N2,
 * 4010z; card 6 part 3, slice 5d, 3301 U1b): written by the web app's own
 * functions in `space-member-continue.ts` — the founder's device applying a
 * member's statement (or refusing it with its reason, or leaving it for later
 * when the soft-block list or the server's same-person check gives no
 * answer), and the member's device taking the founder's confirmation or
 * refusal.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment it ran (`now`), the stores before (`seed`) and after
 * (`stores`), what the web knew around it (`me`: the house identity's device
 * id; `acts` / `founderDevice`: whether this device acts for the founder and
 * is a founder device, read on the house as it stood; `alId`: the statement's
 * AL-ID normalized; `blocks` and `verify`: the server's answers), the strings
 * signed in order (`signed`) and its answer (`ret`). The answers to the
 * member, the reader list, the sender keys and MLS go out through lines this
 * rig does not have and leave no trace here.
 *
 * Since 4010z these functions are adapters over the core
 * (`core/src/cards/house/member_continue.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_member_continue_apply.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const STORES = ['aregoland_spaces', 'aregoland_space_continue_pending', 'aregoland_space_continue_applied'];

export async function build() {
  const env = installEnv('house-member-continue-apply-4010z');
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
  const win = g as { dispatchEvent?: (e: Event) => boolean; CustomEvent?: unknown };
  const realDispatch = win.dispatchEvent;
  const realCustomEvent = win.CustomEvent;
  win.dispatchEvent = () => true;
  if (!realCustomEvent) win.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
  const realLocation = g.location;
  g.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
  let blocks: unknown = { ok: true, blocks: [] };
  let verify: unknown = { status: 200, json: { ok: true } };
  const realFetch = g.fetch;
  g.fetch = async (url: unknown) => {
    const u = String(url);
    if (u.includes('/soft-blocks')) {
      const b = blocks as { ok: boolean; blocks?: unknown[] };
      if (!b.ok) return { ok: false, status: 503, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ blocks: b.blocks, suggestion: {} }) } as Response;
    }
    if (u.endsWith('/space-member-continue/verify')) {
      if (!verify) throw new Error('offline');
      const a = verify as { status: number; json: unknown };
      return { ok: a.status === 200, status: a.status, json: async () => a.json } as Response;
    }
    return { ok: false, status: 500, json: async () => ({}) } as Response;
  };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const cont = await import('../../../src/app/lib/space-member-continue');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const accountKey = await import('../../../src/app/lib/account-key');
    const cert = await import('../../../src/app/lib/account-key-cert');
    const keysStore = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const haus = await import('../../../src/app/lib/identities/haus-identity');
    const acting = await import('../../../src/app/lib/founder-acting');
    const { loadIdentity, normalizeAlId } = await import('../../../src/app/auth/identity');
    const ls = globalThis.localStorage;

    const T0 = '2026-01-01T00:00:00.000Z';
    interface Keys { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }
    const makeKeys = async (): Promise<Keys> => {
      const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(kp.publicKeyJwk), publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk! };
    };
    const M = await makeKeys(); // the member's main profile
    const P = await makeKeys(); // the member's profile
    const F = await makeKeys(); // the founder
    const X = await makeKeys(); // a stranger
    const SP = 'space-4010z';
    const SO = 'space-4010z-other';
    const asPage = (k: Keys, name: string) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true });

    const founderRow = { deviceId: F.deviceId, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0 };
    const memberRow = (id: string, extra: Record<string, unknown> = {}) => ({
      deviceId: id, displayName: 'Anna Muster', role: 'admin', roles: ['admin', 'Kassenwart'], joinedAt: T0, updatedAt: T0,
      points: 42, rewardAwards: [{ id: 'aw-1', points: 42, at: T0 }], alId: 'AL-ANNA-0001', alIdAt: T0, roleGrant: { fake: true }, ...extra,
    });
    const house = (memberId: string, extra: Record<string, unknown> = {}) => ({
      id: SP, name: 'Sonnenweg', founderId: F.deviceId, members: [founderRow, memberRow(memberId)], removedMembers: [],
      channels: [{ id: 'ch-1', name: 'Allgemein', isGlobal: true, excludedMemberIds: [memberId] }],
      rooms: [{ id: 'room-1', spaceId: SP, name: 'Garten', creatorId: memberId, memberIds: [F.deviceId, memberId], createdAt: T0 }],
      createdAt: T0, ...extra,
    });
    const houses = (...list: unknown[]) => JSON.stringify(list);

    // ── the member's device signs two statements (there and back) ─────────────
    ls.setItem('aregoland_identity', asPage(M, 'Anna Muster'));
    ls.setItem('aregoland_eudi_hash', 'hash-anna');
    ls.setItem('aregoland_al_id', 'AL-ANNA-0001');
    await accountKey.ensureAccountKey();
    await cert.ensureAccountKeyCert({ allowTouch: true });
    keysStore.writeIdentityKeys({ identityId: 'profile-P', deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: 'hash-anna', profileRoot: P.deviceId, accountSecret: null } as never);
    registry.putIdentity({ id: 'profile-P', deviceIds: [P.deviceId], alId: 'AL-PIA-0007', nickname: 'Pia', avatar: null, createdAt: T0, hidden: false } as never);
    const toP = haus.ownIdentityForDevice(P.deviceId)!;
    const stmt = (await cont.buildContinueStatement({ spaceId: SP, from: loadIdentity()!, to: toP }))!;
    const back = (await cont.buildContinueStatement({ spaceId: SP, from: toP, to: loadIdentity()! }))!;
    const otherStmt = (await cont.buildContinueStatement({ spaceId: SO, from: loadIdentity()!, to: toP }))!;
    const memberDevice = new Map<string, string>();
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i)!; memberDevice.set(k, ls.getItem(k)!); }

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { seed?: string; pending?: string | null; applied?: string | null; now?: number; blocks?: unknown; verify?: unknown; msg?: { space_id?: string; next_al_id?: unknown } } = {}) => {
      clock = o.now ?? FIXED_NOW;
      blocks = o.blocks ?? { ok: true, blocks: [] };
      verify = o.verify === undefined ? { status: 200, json: { ok: true } } : o.verify;
      if (o.seed !== undefined) ls.setItem('aregoland_spaces', o.seed);
      for (const [k, v] of [['aregoland_space_continue_pending', o.pending], ['aregoland_space_continue_applied', o.applied]] as const) {
        if (v === undefined) continue;
        if (v === null) ls.removeItem(k);
        else ls.setItem(k, v);
      }
      const seed = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      const sid = o.msg?.space_id ?? SP;
      const space = (JSON.parse(ls.getItem('aregoland_spaces') ?? '[]') as Array<{ id?: string }>).find((s) => s?.id === sid) ?? null;
      const meId = haus.hausIdentity(sid);
      const acts = !!space && !!meId && acting.actsForFounder(space as never, meId);
      const founderDevice = !!space && !!meId && acting.isFounderDevice(space as never, meId);
      const alId = normalizeAlId(o.msg?.next_al_id ?? null);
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
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const stores = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      cases.push({ name, fn, args: argText(args), now: clock, seed, me: meId?.deviceId ?? null, acts, founderDevice, alId, blocks: J(o.blocks ?? { ok: true, blocks: [] }), verify: J(o.verify === undefined ? { status: 200, json: { ok: true } } : o.verify), signed, ret, stores });
      return ret;
    };

    // ── the founder's device ──────────────────────────────────────────────────
    ls.clear();
    ls.setItem('aregoland_identity', asPage(F, 'Fritz'));
    ls.setItem('aregoland_eudi_hash', 'hash-fritz');
    await accountKey.ensureAccountKey();
    await cert.ensureAccountKeyCert({ allowTouch: true });
    const seedHouses = houses(house(M.deviceId), { ...house(M.deviceId), id: SO, name: 'Lauftreff' });
    const apply = (label: string, msg: unknown, sender: string, o: Parameters<typeof add>[4] = {}) =>
      add(`apply: ${label}`, 'applyIncomingSpaceContinuation', { msg, senderDeviceId: sender }, () => cont.applyIncomingSpaceContinuation(msg as never, sender), { msg: msg as never, applied: null, ...o });
    const active = { ok: true, blocks: [{ id: 'b1', scope: 'space-post', scope_target: SP, status: 'active', expires_at: '2099-01-01T00:00:00Z' }] };
    await apply('from anyone but the old id: ignored', stmt, X.deviceId, { seed: seedHouses });
    await apply('not a statement: ignored', { ...stmt, kind: 'space-member-continued' }, M.deviceId, { seed: seedHouses });
    await apply('a broken signature: refused', { ...stmt, at: stmt.at + 1 }, M.deviceId, { seed: seedHouses });
    await apply('the block list does not answer: later', stmt, M.deviceId, { seed: seedHouses, blocks: { ok: false } });
    await apply('an active soft block: refused', stmt, M.deviceId, { seed: seedHouses, blocks: active });
    await apply('the new id was removed there: refused', stmt, M.deviceId, { seed: houses(house(M.deviceId, { removedMembers: [{ deviceId: P.deviceId, removedAt: T0 }] })) });
    await apply('the new id is a member already: refused', stmt, M.deviceId, { seed: houses(house(M.deviceId, { members: [founderRow, memberRow(M.deviceId), { deviceId: P.deviceId, displayName: 'Pia', role: 'member', joinedAt: T0 }] })) });
    await apply('the old id is no member: refused', stmt, M.deviceId, { seed: houses(house(X.deviceId)) });
    await apply('the old id is the founder, this device is none: ignored', stmt, M.deviceId, { seed: houses(house(M.deviceId, { founderId: M.deviceId, members: [memberRow(M.deviceId, { role: 'founder', roles: ['founder'] })] })) });
    await apply('an unknown house: ignored', otherStmt, M.deviceId, { seed: houses(house(M.deviceId)), msg: otherStmt });
    await apply('not the founder device: ignored', stmt, M.deviceId, { seed: houses(house(M.deviceId, { founderId: X.deviceId })) });
    for (const [label, ans] of [['not one person', { status: 403, json: { error: 'not_same_person' } }], ['not allowed', { status: 403, json: { error: 'not_allowed' } }], ['statement expired', { status: 400, json: { error: 'statement_expired' } }]] as const) {
      await apply(`the server says ${label}: refused`, stmt, M.deviceId, { seed: seedHouses, verify: ans });
    }
    await apply('the server unreachable: later', stmt, M.deviceId, { seed: seedHouses, verify: null });
    await apply('a server error: later', stmt, M.deviceId, { seed: seedHouses, verify: { status: 503, json: {} } });
    await apply('a server limit: later', stmt, M.deviceId, { seed: seedHouses, verify: { status: 429, json: { error: 'rate_limited' } } });
    await apply('applied: an admin keeps the role, a fresh grant', stmt, M.deviceId, { seed: seedHouses });
    const applied = ls.getItem('aregoland_space_continue_applied');
    const afterApply = ls.getItem('aregoland_spaces')!;
    await apply('sent again: only confirmed', stmt, M.deviceId, { applied });
    await apply('applied: a plain member, no grant', stmt, M.deviceId, { seed: houses(house(M.deviceId, { members: [founderRow, memberRow(M.deviceId, { role: 'member', roles: ['member'] })] })) });
    await apply('applied: a full-name house keeps the name', stmt, M.deviceId, { seed: houses(house(M.deviceId, { joinIdentityRequirement: 'fullName' })) });
    await apply('applied: a name with spaces, an AL-ID of the wrong shape', { ...stmt, next_name: '  Pia  ', next_al_id: 'AL Пиа' }, M.deviceId, { seed: seedHouses, msg: { next_al_id: 'AL Пиа' } });
    await apply('the way back: the main id is tombstoned now, refused', back, P.deviceId, { seed: afterApply, msg: back });
    await apply('applied: the cap of 200 marks', stmt, M.deviceId, { seed: seedHouses, applied: JSON.stringify(Array.from({ length: 200 }, (_, i) => `x|${i}`)) });

    // ── the member's device: the founder's answer ────────────────────────────
    ls.clear();
    for (const [k, v] of memberDevice) ls.setItem(k, v);
    const pendingOf = (m: typeof stmt, to: string | null, refused?: string) => JSON.stringify([{ spaceId: SP, toIdentityId: to, message: m, ...(refused ? { refused } : {}) }]);
    const reply = { kind: 'space-member-continued', space_id: SP, old_id: M.deviceId, new_id: P.deviceId, at: stmt.at, status: 'done' };
    const answered = (label: string, msg: unknown, sender: string, o: Parameters<typeof add>[4] = {}, of: typeof stmt = stmt) =>
      add(`answer: ${label}`, 'applyIncomingSpaceContinued', { msg, senderDeviceId: sender }, () => cont.applyIncomingSpaceContinued(msg as never, sender), { ...o, msg: { next_al_id: of.next_al_id } });
    await answered('not from the founder', reply, X.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('not an answer', { ...reply, kind: 'space-member-continue' }, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('to another statement', { ...reply, at: reply.at + 1 }, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('nothing pending', reply, F.deviceId, { seed: seedHouses, pending: null });
    await answered('the pending one was refused already', reply, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P', 'blocked') });
    await answered('a house without founder', reply, F.deviceId, { seed: houses(house(M.deviceId, { founderId: '' })), pending: pendingOf(stmt, 'profile-P') });
    await answered('refused with its reason', { ...reply, status: 'refused', reason: 'blocked' }, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('refused without a reason', { ...reply, status: 'refused' }, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('an unknown status', { ...reply, status: 'maybe' }, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('done: the house knows the profile', reply, F.deviceId, { seed: seedHouses, pending: pendingOf(stmt, 'profile-P') });
    await answered('done: the way back to the main profile', { ...reply, old_id: P.deviceId, new_id: M.deviceId, at: back.at }, F.deviceId, { seed: ls.getItem('aregoland_spaces')!, pending: pendingOf(back, null) }, back);
    registry.leaveBinding('haus', SP, 'Sonnenweg');

    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Card 6 member continue, the founder\'s apply and the member\'s answer (4010z): every case is one web function of space-member-continue.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed) and after (stores), the house identity (me), whether this device acts for the founder and is a founder device (acts, founderDevice), the statement\'s AL-ID normalized (alId), the server\'s soft-block and same-person answers (blocks, verify), the strings signed in order (signed) and its answer (ret). The answers to the member, the reader list, the sender keys and MLS leave no trace here.',
      people: Object.fromEntries(Object.entries({ M, P, F, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    g.location = realLocation;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    win.CustomEvent = realCustomEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 30) problems.push('house-member-continue-apply: fewer cases than written');
  return problems;
}
