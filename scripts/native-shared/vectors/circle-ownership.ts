/**
 * Circle group ownership vectors (N2, 4011j; card 6 part 4, slice b2 — the
 * rules belong to card 11.41): written by the web app's own functions in
 * `group-ownership.ts`, the read side — who owns a group (the anchor in a
 * bound id, the tip of its checked handover chain, the owner entry of an old
 * kind of group against the devices of my account, and the „device gone" no
 * when I find myself nowhere in the list), whether an old group's list names
 * a foreign owner, who could take over and the successor without a pick.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment (`now`), what the adapter reads for it (`facts`: this
 * group's own device `me`, the stored `meta` and `members`, my linked
 * children's devices `children` — each JSON text) and the web's answers to
 * the questions only it can answer (`proven`: `isSenderProvenByActorProof`
 * per pair; `accountKey`, `lineage`: this device's account key and its
 * lineage), and its answer (`ret`, JSON text, or `throws <name>`;
 * `successorCandidates` and `defaultSuccessor` answer the indices into the
 * stored members). The founder proofs and the handover link are signed for
 * real (card 2's checks, `env.ts`' deterministic nonce).
 *
 * Since 4011j these functions are adapters over the core
 * (`core/src/cards/house/group_ownership.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_ownership.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-ownership-4011j');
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
    const gc = await import('../../../src/app/lib/guardian-children');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey; anchor: string }
    const person = async (acct?: Person): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const a = acct ? { publicKeyJwk: acct.acctPub, privateKeyJwk: acct.acctPriv } : await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: a.publicKeyJwk, acctPriv: a.privateKeyJwk!, anchor: await deriveDeviceIdFromJwk(a.publicKeyJwk) };
    };
    const CERT = 'aregoland-account-key-cert:v1:';
    const pub = (j: JsonWebKey) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
    const actAs = async (p: Person | null, roster: Person[] = []) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      const cert = async (d: Person) => signData({ privateKeyJwk: d.idPriv } as never, CERT + pub(d.acctPub));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: pub(p.acctPub), sig: await cert(p) }));
      const devices: Record<string, unknown> = {};
      for (const d of [p, ...roster]) devices[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.idPub, isMain: d === p, updatedAt: '2026-08-01T00:00:00.000Z', accountKeyCert: await cert(d) };
      ls.setItem('aregoland_account_devices', JSON.stringify(devices));
    };
    const F = await person();
    const F2 = await person(F);
    const M = await person();
    const N = await person();
    const X = await person();
    const G = `group-g${F.anchor}${'a1'.repeat(12)}`;
    const OLD = 'group-1700000000000';
    const T0 = '2026-09-01T10:00:00.000Z';

    const row = (p: Person | string, role: 'owner' | 'member', extra: Record<string, unknown> = {}) => ({ deviceId: typeof p === 'string' ? p : p.deviceId, displayName: typeof p === 'string' ? p.slice(0, 3) : p.deviceId.slice(0, 3), role, ...extra });
    const seed = (meta: Record<string, unknown> | null, members: unknown[] | null, id: string) => {
      ls.setItem('aregoland_group_meta', JSON.stringify(meta ? { [id]: meta } : {}));
      ls.setItem('aregoland_group_members', JSON.stringify(members ? { [id]: members } : {}));
    };

    await actAs(F);
    const proof = await fb.buildGroupFounderProof({ groupId: G, founderMemberId: F.deviceId, members: [row(F, 'owner'), row(M, 'member'), row(N, 'member')] as never, issuedAt: FIXED_NOW - 86_400_000 });
    if (!proof) throw new Error('circle-ownership vectors: no founder proof');
    const core1 = { group_id: G, from_member_id: F.deviceId, to_member_id: M.deviceId, issued_at: FIXED_NOW - 3_600_000 };
    const link1 = { v: 1, ...core1, account_key_jwk: F.acctPub, sig: await signData({ privateKeyJwk: F.acctPriv } as never, h.ownerHandoverCanonical(core1)) };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const ids = [F, F2, M, N, X].map((p) => p.deviceId);
    const add = async (name: string, fn: string, args: Record<string, unknown>, groupId: string, run: () => unknown) => {
      // What the adapter reads, and the web's answers — before the call, as it stood.
      const me = groupId ? ki.kreisDeviceId(groupId) : null;
      const meta = gm.loadGroupMeta(groupId);
      const members = gm.loadGroupMembers(groupId);
      const children = gc.loadLinkedChildPersons().flatMap((c) => c.deviceIds);
      const peers = [...new Set([me, args.pageDeviceId as string, args.myDeviceId as string].filter((x): x is string => !!x))];
      const claimed = [...new Set([...ids, ...members.map((m) => m.deviceId), 'kid', 'zz'])];
      const proven = peers.flatMap((p) => claimed.map((c) => [c, p, ti.isSenderProvenByActorProof(c, p)]));
      const who = me ?? undefined;
      const facts = { me: J(me), meta: J(meta), members: J(members), children: J(children) };
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), now: clock, facts, proven, accountKey: J(ak.getAccountPublicKeyJwk(who) ?? null), lineage: J(ak.getAccountKeyLineage(who)), ret });
    };
    const ownership = (label: string, groupId: string, page: string) =>
      add(`ownership: ${label}`, 'groupOwnership', { groupId, pageDeviceId: page }, groupId, () => own.groupOwnership(groupId, page));
    const members3 = [row(F, 'owner'), row(M, 'member'), row(N, 'member')];

    // ── a bound group: the anchor, the handover tip ─────────────────────────
    await actAs(F, [F2]);
    seed({ id: G, name: 'Gebunden', createdAt: T0, founderProof: proof }, members3, G);
    await ownership('the founder through the anchor', G, F.deviceId);
    await ownership('another page id: the group\'s own device counts', G, 'page-id');
    await actAs(F2, [F]);
    await ownership('the founder\'s second device', G, F2.deviceId);
    await actAs(M);
    await ownership('a member', G, M.deviceId);
    await actAs(F, [F2]);
    seed({ id: G, name: 'Gebunden', createdAt: T0, founderProof: { ...proof, owner_handover: [link1] } }, [row(F, 'member'), row(M, 'owner'), row(N, 'member')], G);
    await ownership('handed over: the founder no longer', G, F.deviceId);
    await actAs(M);
    await ownership('handed over: the successor', G, M.deviceId);
    await actAs(F, [F2]);
    seed({ id: G, name: 'Gebunden', createdAt: T0, founderProof: { ...proof, owner_handover: [{ ...link1, to_member_id: X.deviceId }] } }, members3, G);
    await ownership('a forged handover falls back to the anchor', G, F.deviceId);
    seed({ id: G, name: 'Gebunden', createdAt: T0, founderProof: { ...proof, account_signature: link1.sig, owner_handover: [link1] } }, members3, G);
    await ownership('a broken founder proof ignores the chain', G, F.deviceId);
    seed({ id: G, name: 'Gebunden', createdAt: T0 }, members3, G);
    await ownership('no founder proof', G, F.deviceId);
    seed(null, members3, G);
    await ownership('no meta', G, F.deviceId);
    await actAs(X);
    seed({ id: G, name: 'Gebunden', createdAt: T0, founderProof: proof }, members3, G);
    await ownership('a stranger', G, X.deviceId);

    // ── an old kind of group: the owner entry ───────────────────────────────
    await actAs(F, [F2]);
    seed({ id: OLD, name: 'Alt', createdAt: T0 }, members3, OLD);
    await ownership('old: the owner', OLD, F.deviceId);
    await actAs(F2, [F]);
    await ownership('old: the owner\'s second device', OLD, F2.deviceId);
    await actAs(M);
    await ownership('old: a member', OLD, M.deviceId);
    await actAs(X);
    await ownership('old: my entry under a device gone', OLD, X.deviceId);
    seed({ id: OLD, name: 'Alt', createdAt: T0, membershipEndedAt: FIXED_NOW - 1000 }, members3, OLD);
    await ownership('old: taken out, not a device gone', OLD, X.deviceId);
    seed({ id: OLD, name: 'Alt', createdAt: T0 }, [], OLD);
    await ownership('old: an empty list', OLD, X.deviceId);
    seed({ id: OLD, name: 'Alt', createdAt: T0 }, [row(M, 'member'), row(N, 'member')], OLD);
    await ownership('old: no owner, I am not in it', OLD, X.deviceId);
    await actAs(N);
    await ownership('old: no owner, I am in it', OLD, N.deviceId);
    seed({ id: OLD, name: 'Alt', createdAt: T0 }, [row(M, 'owner'), row(N, 'owner')], OLD);
    await ownership('old: two owners, one is me', OLD, N.deviceId);
    await ownership('no group id', '', N.deviceId);
    await actAs(null);
    await ownership('no identity', OLD, '');

    // ── a foreign owner, candidates, the successor ──────────────────────────
    await actAs(F, [F2]);
    for (const [label, list] of [
      ['only me', [row(F, 'owner'), row(M, 'member')]],
      ['another owner beside me', [row(F, 'owner'), row(M, 'owner')]],
      ['my second device as owner', [row(F2, 'owner'), row(M, 'member')]],
      ['no owner', [row(M, 'member')]],
      ['nobody', []],
    ] as Array<[string, unknown[]]>) {
      seed({ id: OLD, name: 'Alt', createdAt: T0 }, list, OLD);
      await add(`foreign owner: ${label}`, 'namesForeignOwner', { groupId: OLD, myDeviceId: F.deviceId }, OLD, () => own.namesForeignOwner(OLD, F.deviceId));
      await add(`candidates: ${label}`, 'successorCandidates', { groupId: OLD, myDeviceId: F.deviceId }, OLD, () => {
        const all = gm.loadGroupMembers(OLD);
        return own.successorCandidates(OLD, F.deviceId).map((m) => all.findIndex((x) => x.deviceId === m.deviceId));
      });
      await add(`successor: ${label}`, 'defaultSuccessor', { groupId: OLD, myDeviceId: F.deviceId }, OLD, () => {
        const all = gm.loadGroupMembers(OLD);
        const s = own.defaultSuccessor(OLD, F.deviceId);
        return s ? all.findIndex((x) => x.deviceId === s.deviceId) : null;
      });
    }
    seed({ id: OLD, name: 'Alt', createdAt: T0 }, [row(F, 'owner'), row(F2, 'member'), row(M, 'member'), row(N, 'member')], OLD);
    for (const [label, me] of [['the page id differs', 'page-id'], ['my own id', F.deviceId], ['another member asks', M.deviceId]] as Array<[string, string]>) {
      await add(`candidates: ${label}`, 'successorCandidates', { groupId: OLD, myDeviceId: me }, OLD, () => {
        const all = gm.loadGroupMembers(OLD);
        return own.successorCandidates(OLD, me).map((m) => all.findIndex((x) => x.deviceId === m.deviceId));
      });
      await add(`successor: ${label}`, 'defaultSuccessor', { groupId: OLD, myDeviceId: me }, OLD, () => {
        const all = gm.loadGroupMembers(OLD);
        const s = own.defaultSuccessor(OLD, me);
        return s ? all.findIndex((x) => x.deviceId === s.deviceId) : null;
      });
    }

    for (const k of ['aregoland_group_meta', 'aregoland_group_members']) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 11.41 group ownership, read side (4011j): every case is one web function of group-ownership.ts with its arguments (args, each JSON text), the moment (now), what the adapter reads (facts: me = kreisDeviceId, meta, members, children — JSON text each), the web\'s answers (proven: [claimed, peer, isSenderProvenByActorProof]; accountKey, lineage: JSON text) and its answer (ret, JSON text or "throws <name>"; candidates and successor answer indices into the members). Founder proofs and the handover link are signed for real.',
      people: Object.fromEntries(Object.entries({ F, F2, M, N, X }).map(([k, p]) => [k, { id: p.deviceId, anchor: p.anchor }])),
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 40) problems.push('circle-ownership: fewer cases than written');
  for (const via of ['anchor', 'handover', 'devices']) {
    if (!doc.cases.some((c) => typeof c.ret === 'string' && c.ret.includes(`"via":"${via}"`))) problems.push(`circle-ownership: no case owned via ${via}`);
  }
  if (!doc.cases.some((c) => typeof c.ret === 'string' && c.ret.includes('device-gone'))) problems.push('circle-ownership: no device-gone case');
  return problems;
}
