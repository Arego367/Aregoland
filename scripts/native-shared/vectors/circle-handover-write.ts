/**
 * Circle owner handover write vectors (N2, 4011r; card 6 part 4, slice b3 —
 * the rules belong to card 11.41): written by the web app's own functions in
 * `group-ownership.ts` — building the handover to a successor
 * (`buildOwnerHandover`: the owner entry it starts at and the chain before it,
 * the route — the anchor with the lineage for a bound group's first link, the
 * certificate of the owner entry's device for every other —, the stamp never
 * before the last link, the signature) and adopting one that came in
 * (`adoptOwnerHandover`: a bound group's chain only longer and extending the
 * one here, against the checked founder proof; an old group's suffix from the
 * owner my mirror names, a link already held refused; the tip as owner, a
 * missing successor entry added).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment (`now`), what the adapter reads (`facts`: this group's
 * own device `me`, the stored `meta` and `members`, JSON text each), the
 * web's answers (`proven`: `isSenderProvenByActorProof` per pair;
 * `accountKey`, `lineage`; `routeCert`: `ownerRouteCert` per owner entry), the
 * strings the account key signed (`signed`), the writes handed to the circle
 * mirror (`writes`: `saveMeta` / `saveMembers` with their record as JSON text)
 * and its answer (`ret`, JSON text, or `throws <name>`). Keys, certificates and
 * signatures are real (card 2, `env.ts`' deterministic nonce).
 *
 * Since 4011r these functions are adapters over the core
 * (`core/src/cards/house/group_ownership.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_handover_write.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-handover-write-4011r');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  // The writes the circle mirror gets: observed where every core action passes.
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { act: (card: unknown, action: string) => string } } }).AppCore.prototype;
  const realAct = proto.act;
  let writes: Array<[string, string]> | null = null;
  proto.act = function (card: unknown, action: string) {
    if (writes) {
      try {
        const a = JSON.parse(action) as { groups?: { op?: string; meta?: string; members?: string } };
        if (a.groups?.op === 'saveMeta') writes.push(['saveMeta', a.groups.meta!]);
        if (a.groups?.op === 'saveMembers') writes.push(['saveMembers', a.groups.members!]);
      } catch { /* not ours */ }
    }
    return realAct.call(this, card, action);
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const own = await import('../../../src/app/lib/group-ownership');
    const fb = await import('../../../src/app/lib/group-founder-binding');
    const h = await import('../../../src/app/lib/group-owner-handover');
    const gm = await import('../../../src/app/lib/menschen-group-members');
    const ti = await import('../../../src/app/lib/task-invitations');
    const ak = await import('../../../src/app/lib/account-key');
    const ki = await import('../../../src/app/lib/identities/kreis-identity');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey; anchor: string }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const a = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: a.publicKeyJwk, acctPriv: a.privateKeyJwk!, anchor: await deriveDeviceIdFromJwk(a.publicKeyJwk) };
    };
    const CERT = 'aregoland-account-key-cert:v1:';
    const pub = (j: JsonWebKey) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
    const certOf = (d: Person) => signData({ privateKeyJwk: d.idPriv } as never, CERT + pub(d.acctPub));
    const actAs = async (p: Person | null, o: { noAccountKey?: boolean } = {}) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (o.noAccountKey) return;
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: pub(p.acctPub), sig: await certOf(p) }));
    };
    const F = await person();
    const M = await person();
    const N = await person();
    const X = await person();
    const G = `group-g${F.anchor}${'a1'.repeat(12)}`;
    const GX = `group-g${X.anchor}${'b2'.repeat(12)}`;
    const OLD = 'group-1700000000000';
    const T0 = '2026-09-01T10:00:00.000Z';
    const row = (p: Person | string, role: 'owner' | 'member') => ({ deviceId: typeof p === 'string' ? p : p.deviceId, displayName: typeof p === 'string' ? p.slice(0, 3) : `N${p.deviceId.slice(0, 2)}`, role });
    const seed = (id: string, meta: Record<string, unknown> | null, members: unknown[]) => {
      ls.setItem('aregoland_group_meta', JSON.stringify(meta ? { [id]: meta } : {}));
      ls.setItem('aregoland_group_members', JSON.stringify({ [id]: members }));
    };
    const link = async (group: string, from: Person, to: Person | string, at: number, route: 'anchor' | 'cert', over: Record<string, unknown> = {}) => {
      const toId = typeof to === 'string' ? to : to.deviceId;
      const c = { group_id: group, from_member_id: from.deviceId, to_member_id: toId, issued_at: at };
      const sig = await signData({ privateKeyJwk: from.acctPriv } as never, h.ownerHandoverCanonical(c));
      const r = route === 'cert' ? { from_identity_public_key_jwk: from.idPub, from_account_key_cert: await certOf(from) } : {};
      return { v: 1, ...c, account_key_jwk: from.acctPub, ...r, sig, ...over };
    };

    await actAs(F);
    const proof = await fb.buildGroupFounderProof({ groupId: G, founderMemberId: F.deviceId, members: [row(F, 'owner'), row(M, 'member'), row(N, 'member')] as never, issuedAt: FIXED_NOW - 86_400_000 });
    await actAs(X);
    const proofX = await fb.buildGroupFounderProof({ groupId: GX, founderMemberId: X.deviceId, members: [row(X, 'owner'), row(F, 'member')] as never, issuedAt: FIXED_NOW - 86_400_000 });
    if (!proof || !proofX) throw new Error('circle-handover-write vectors: no founder proof');
    const bFM = await link(G, F, M, FIXED_NOW - 7_200_000, 'anchor');
    const bMN = await link(G, M, N, FIXED_NOW - 3_600_000, 'cert');
    const bMX = await link(G, M, X, FIXED_NOW - 3_600_000, 'cert');
    const oFM = await link(OLD, F, M, FIXED_NOW - 7_200_000, 'cert');
    const oMF = await link(OLD, M, F, FIXED_NOW - 3_600_000, 'cert');
    const oMN = await link(OLD, M, N, FIXED_NOW - 3_600_000, 'cert');
    const oFN = await link(OLD, F, N, FIXED_NOW + 60_000, 'cert');

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const ids = [F, M, N, X].map((p) => p.deviceId);
    const add = async (name: string, fn: string, args: Record<string, unknown>, groupId: string, run: () => Promise<unknown>) => {
      const me = groupId ? ki.kreisDeviceId(groupId) : null;
      const meta = gm.loadGroupMeta(groupId);
      const members = gm.loadGroupMembers(groupId);
      const claimed = [...new Set([...ids, ...members.map((m) => m.deviceId), 'zz'])];
      const proven = me ? claimed.map((c) => [c, me, ti.isSenderProvenByActorProof(c, me)]) : [];
      const routeCert: Array<[string, string | null]> = [];
      if (fn === 'buildOwnerHandover') {
        for (const c of claimed) routeCert.push([c, J(await own.ownerRouteCert(groupId, c))]);
      }
      const facts = { me: J(me), meta: J(meta), members: J(members) };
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
      const accountKey = J(ak.getAccountPublicKeyJwk(me ?? undefined) ?? null);
      const lineage = J(ak.getAccountKeyLineage(me ?? undefined));
      writes = [];
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      const w = writes;
      writes = null;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, facts, proven, accountKey, lineage, routeCert, signed, writes: w, ret });
    };
    const buildCase = (label: string, groupId: string, successorId: string) =>
      add(`build: ${label}`, 'buildOwnerHandover', { groupId, successorId }, groupId, () => own.buildOwnerHandover(groupId, 'page-id', successorId));
    const adopt = (label: string, groupId: string, raw: unknown) =>
      add(`adopt: ${label}`, 'adoptOwnerHandover', { groupId, raw }, groupId, () => own.adoptOwnerHandover(groupId, raw));
    const bound = (extra: Record<string, unknown> = {}) => ({ id: G, name: 'Gebunden', createdAt: T0, founderProof: { ...proof, ...extra } });
    const m3 = [row(F, 'owner'), row(M, 'member'), row(N, 'member')];

    // ── building ────────────────────────────────────────────────────────────
    await actAs(F);
    seed(G, bound(), m3);
    await buildCase('the founder hands a bound group on (anchor route)', G, M.deviceId);
    await buildCase('to myself', G, F.deviceId);
    await buildCase('to someone not in the list', G, X.deviceId);
    await buildCase('to nobody', G, '');
    seed(G, bound({ owner_handover: [bFM] }), [row(F, 'member'), row(M, 'owner'), row(N, 'member')]);
    await buildCase('handed over already: no longer mine', G, N.deviceId);
    await actAs(M);
    await buildCase('the successor hands on (certificate route, the chain before it)', G, N.deviceId);
    await actAs(F);
    seed(G, { id: G, name: 'Gebunden', createdAt: T0 }, m3);
    await buildCase('a bound group without a founder proof', G, M.deviceId);
    seed(G, null, m3);
    await buildCase('no meta', G, M.deviceId);
    seed(GX, { id: GX, name: 'Fremd', createdAt: T0, founderProof: proofX }, [row(X, 'owner'), row(F, 'member')]);
    await buildCase('another founder\'s bound group', GX, X.deviceId);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, m3);
    await buildCase('an old group: the owner entry, certificate route', OLD, M.deviceId);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0, ownerHandover: [oMF] }, [row(F, 'owner'), row(M, 'member'), row(N, 'member')]);
    await buildCase('an old group: the chain that ends at me is carried', OLD, N.deviceId);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0, ownerHandover: [oFM] }, [row(F, 'owner'), row(M, 'member'), row(N, 'member')]);
    await buildCase('an old group: a chain that ends elsewhere is not carried', OLD, N.deviceId);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0, ownerHandover: [oFN] }, [row(F, 'owner'), row(M, 'member'), row(N, 'member')]);
    await buildCase('the stamp never before the last link', OLD, M.deviceId);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, [row(M, 'owner'), row(F, 'member'), row(N, 'member')]);
    await buildCase('an old group I do not own', OLD, N.deviceId);
    await actAs(F, { noAccountKey: true });
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, m3);
    await buildCase('no account key', OLD, M.deviceId);
    await actAs(null);
    await buildCase('no identity', OLD, M.deviceId);

    // ── adopting ────────────────────────────────────────────────────────────
    await actAs(N);
    seed(G, bound(), m3);
    await adopt('a bound chain from the founder', G, [bFM]);
    await adopt('the same chain again is not longer', G, [bFM]);
    await adopt('the chain one link longer', G, [bFM, bMN]);
    seed(G, bound({ owner_handover: [bFM, bMN] }), [row(F, 'member'), row(M, 'member'), row(N, 'owner')]);
    await adopt('a fork is refused', G, [bFM, bMX]);
    await adopt('a shorter chain is refused', G, [bFM]);
    seed(G, bound(), m3);
    await adopt('a forged chain is refused', G, [{ ...bFM, to_member_id: X.deviceId }]);
    await adopt('no list', G, { 0: bFM });
    await adopt('a successor missing from the roster is added', G, [{ ...bFM }, await link(G, M, 'neu-1234', FIXED_NOW - 3_600_000, 'cert')]);
    seed(G, bound({ account_signature: bFM.sig }), m3);
    await adopt('a broken founder proof adopts nothing', G, [bFM]);
    seed(G, null, m3);
    await adopt('no meta', G, [bFM]);
    seed(G, { id: G, name: 'Gebunden', createdAt: T0 }, m3);
    await adopt('a bound group without a founder proof', G, [bFM]);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, m3);
    await adopt('an old group: from the owner my mirror names', OLD, [oFM]);
    await adopt('an old group: the next link', OLD, [oFM, oMN]);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0, ownerHandover: [oFM, oMF] }, [row(F, 'owner'), row(M, 'member'), row(N, 'member')]);
    await adopt('A→B→A: the old link again cannot roll the owner back', OLD, [oFM]);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, [row(M, 'member'), row(N, 'member')]);
    await adopt('an old group: nobody I name as owner', OLD, [oFM]);
    seed(OLD, { id: OLD, name: 'Alt', createdAt: T0 }, m3);
    await adopt('an old group: a forged link', OLD, [{ ...oFM, sig: oMN.sig }]);

    for (const k of ['aregoland_group_meta', 'aregoland_group_members']) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 11.41 owner handover, write side (4011r): every case is one web function of group-ownership.ts with its arguments (args, each JSON text), the moment (now), what the adapter reads (facts: me, meta, members — JSON text), the web\'s answers (proven; accountKey, lineage; routeCert per owner entry, JSON text), the strings it signed (signed), the writes handed to the circle mirror (writes: [op, record as JSON text]) and its answer (ret, JSON text or "throws <name>"). Keys, certificates and signatures are real.',
      people: Object.fromEntries(Object.entries({ F, M, N, X }).map(([k, p]) => [k, { id: p.deviceId, anchor: p.anchor }])),
      cases,
    };
  } finally {
    proto.act = realAct;
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 28) problems.push('circle-handover-write: fewer cases than written');
  if (!doc.cases.some((c) => c.fn === 'buildOwnerHandover' && typeof c.ret === 'string' && c.ret.startsWith('['))) problems.push('circle-handover-write: no handover built');
  if (!doc.cases.some((c) => c.fn === 'adoptOwnerHandover' && c.ret === 'true')) problems.push('circle-handover-write: no handover adopted');
  return problems;
}
