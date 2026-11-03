/**
 * Circle owner handover vectors (N2, 4011b; card 6 part 4, slice b — the
 * rules belong to card 11.41): written by the web app's own functions in
 * `group-owner-handover.ts` — the signed sentence of a handover link, whether
 * two links are the same link (every field, 2950ah), the check of a chain
 * that came from somewhere (the anchor route for the first link of a bound
 * id, the certificate route for every other, the chain read from the last
 * owner the receiver's mirror names for an old-kind group, the links already
 * held, the cap of 64), the chain's tip, whether one chain extends another,
 * which of two stays, and the successor without a pick.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment (`now`) and its answer (`ret`, JSON
 * text, or `throws <name>`). The callbacks of the web are written as lists:
 * `roots` (the owner ids `isRoot` says yes to, absent = no `isRoot`),
 * `leaving` and `children` (the ids `isLeaving` / `isKnownChild` say yes to).
 * `longerChain` answers which one stayed (`"here"` / `"incoming"`),
 * `pickDefaultSuccessor` the index of the member it picked. The signatures
 * and certificates are real (card 2's chain, `env.ts`' deterministic nonce).
 *
 * Since 4011b these functions are adapters over the core
 * (`core/src/cards/house/owner_handover.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_owner_handover.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-owner-handover-4011b');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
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
    const h = await import('../../../src/app/lib/group-owner-handover');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');

    const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
    const canonicalPub = (jwk: JsonWebKey) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey; anchor: string; cert: string }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const deviceId = await deriveDeviceIdFromJwk(id.publicKeyJwk);
      const cert = await signData({ privateKeyJwk: id.privateKeyJwk } as never, CERT_DOMAIN + canonicalPub(acct.publicKeyJwk));
      return { deviceId, idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk!, anchor: await deriveDeviceIdFromJwk(acct.publicKeyJwk), cert };
    };
    const F = await person();
    const M = await person();
    const N = await person();
    const X = await person();
    const G = `group-g${F.anchor}${'a1'.repeat(12)}`;
    const OLD = 'group-1700000000000';
    const T = FIXED_NOW - 86_400_000;

    type Link = Record<string, unknown>;
    /** A link signed by `by`'s account key; `route` = anchor (lineage-free) or cert (from's device). */
    const link = async (group: string, from: Person | string, to: Person | string, at: number, by: Person, route: 'anchor' | 'cert', over: Link = {}): Promise<Link> => {
      const fromId = typeof from === 'string' ? from : from.deviceId;
      const toId = typeof to === 'string' ? to : to.deviceId;
      const core = { group_id: group, from_member_id: fromId, to_member_id: toId, issued_at: at };
      const sig = await signData({ privateKeyJwk: by.acctPriv } as never, h.ownerHandoverCanonical(core));
      const r = route === 'cert' && typeof from !== 'string' ? { from_identity_public_key_jwk: from.idPub, from_account_key_cert: from.cert } : {};
      return { v: 1, ...core, account_key_jwk: by.acctPub, ...r, sig, ...over };
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, now = FIXED_NOW) => {
      clock = now;
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), now: clock, ret });
    };

    // ── the signed sentence ──────────────────────────────────────────────────
    for (const [label, l] of [
      ['a link', { group_id: G, from_member_id: F.deviceId, to_member_id: M.deviceId, issued_at: T }],
      ['extra members stay out', { group_id: G, from_member_id: 'a', to_member_id: 'b', issued_at: 1.5, sig: 'x', v: 1 }],
      ['members missing', { group_id: G }],
      ['odd types', { group_id: 5, from_member_id: null, to_member_id: ['x'], issued_at: '7' }],
      ['texts to escape', { group_id: 'g"\\\n ü', from_member_id: '</script>', to_member_id: '\u0000', issued_at: -0 }],
    ] as Array<[string, Link]>) {
      await add(`canonical: ${label}`, 'ownerHandoverCanonical', { l }, () => h.ownerHandoverCanonical(l as never));
    }

    const l1 = await link(G, F, M, T, F, 'anchor');
    const l2 = await link(G, M, N, T + 1000, M, 'cert');
    const l3 = await link(G, N, F, T + 2000, N, 'cert');

    // ── the same link ────────────────────────────────────────────────────────
    const swapKey = (l: Link) => ({ ...l, account_key_jwk: Object.fromEntries(Object.entries(l.account_key_jwk as object).reverse()) });
    for (const [label, a, b] of [
      ['the same link', l1, { ...l1 }],
      ['the key in another member order', l1, swapKey(l1)],
      ['another signature', l1, { ...l1, sig: l2.sig }],
      ['another successor under the same signature', l1, { ...l1, to_member_id: N.deviceId }],
      ['another key', l1, { ...l1, account_key_jwk: X.acctPub }],
      ['a lineage added', l1, { ...l1, account_key_lineage: [] }],
      ['lineage null and absent', { ...l1, account_key_lineage: null }, l1],
      ['the certificate differs', l2, { ...l2, from_account_key_cert: F.cert }],
      ['the certificate key differs', l2, { ...l2, from_identity_public_key_jwk: F.idPub }],
      ['another version', l1, { ...l1, v: 2 }],
      ['both without version', { ...l1, v: undefined }, { ...l1, v: undefined }],
      ['a key with an undefined member', { ...l1, account_key_jwk: { ...(l1.account_key_jwk as object), ext: undefined } }, l1],
      ['nested keys sorted', { ...l1, account_key_jwk: { b: [{ y: 1, x: 2 }], a: null } }, { ...l1, account_key_jwk: { a: null, b: [{ x: 2, y: 1 }] } }],
      ['none', null, l1],
      ['a text', 'abc', 'abc'],
      ['numbers', 5, 5],
    ] as Array<[string, unknown, unknown]>) {
      await add(`same: ${label}`, 'sameHandoverLink', { a, b }, () => h.sameHandoverLink(a as never, b as never));
    }

    // ── the chain's check ────────────────────────────────────────────────────
    const verify = (label: string, raw: unknown, ctx: { groupId: unknown; anchor: unknown; root?: unknown; roots?: string[]; now?: number; known?: unknown }, now = FIXED_NOW) => {
      const roots = ctx.roots;
      const call = { groupId: ctx.groupId, anchor: ctx.anchor, root: ctx.root, now: ctx.now, known: ctx.known, ...(roots ? { isRoot: (id: string) => roots.includes(id) } : {}) };
      return add(`verify: ${label}`, 'verifyOwnerHandoverChain', { raw, groupId: ctx.groupId, anchor: ctx.anchor, root: ctx.root, now: ctx.now, known: ctx.known, roots },
        () => h.verifyOwnerHandoverChain(raw, call as never), now);
    };
    const bound = { groupId: G, anchor: F.anchor, root: F.deviceId };
    await verify('one link from the founder', [l1], bound);
    await verify('three links', [l1, l2, l3], bound);
    await verify('the clock default', [l1, l2], { ...bound });
    await verify('an explicit moment', [l1, l2], { ...bound, now: T + 1500 }, FIXED_NOW);
    await verify('empty', [], bound);
    await verify('no list', { 0: l1 }, bound);
    await verify('none', null, bound);
    await verify('65 links: past the cap', Array.from({ length: 65 }, () => l1), bound);
    await verify('64 links: inside the cap, broken', Array.from({ length: 64 }, () => l1), bound);
    await verify('a link not well formed', [l1, { ...l2, v: 2 }], bound);
    await verify('a link to itself', [{ ...l1, to_member_id: F.deviceId }], bound);
    await verify('a stamp no number', [{ ...l1, issued_at: String(T) }], bound);
    await verify('a stamp not finite', [{ ...l1, issued_at: Infinity }], bound);
    await verify('no key', [{ ...l1, account_key_jwk: null }], bound);
    await verify('the key a text', [{ ...l1, account_key_jwk: 'k' }], bound);
    await verify('no signature', [{ ...l1, sig: '' }], bound);
    await verify('null in the list', [l1, null], bound);
    await verify('not from the founder', [l2], bound);
    await verify('no root', [l1], { groupId: G, anchor: F.anchor });
    await verify('another group', [l1], { ...bound, groupId: 'group-other' });
    await verify('a link of another group in the chain', [l1, await link('group-other', M, N, T + 1000, M, 'cert')], bound);
    await verify('from the future', [await link(G, F, M, FIXED_NOW + 6 * 60_000, F, 'anchor')], bound);
    await verify('just inside the tolerance', [await link(G, F, M, FIXED_NOW + 5 * 60_000, F, 'anchor')], bound);
    await verify('a gap in the line', [l1, l3], bound);
    await verify('back in time', [l1, await link(G, M, N, T - 1000, M, 'cert')], bound);
    await verify('the same moment', [l1, await link(G, M, N, T, M, 'cert')], bound);
    await verify('a forged signature', [{ ...l1, sig: l2.sig }], bound);
    await verify('a forged successor', [{ ...l1, to_member_id: X.deviceId }], bound);
    await verify('the anchor signed by a stranger', [await link(G, F, M, T, X, 'anchor')], bound);
    await verify('the certificate missing', [l1, { ...l2, from_account_key_cert: undefined }], bound);
    await verify('the certificate no text', [l1, { ...l2, from_account_key_cert: 5 }], bound);
    await verify('a certificate of another device', [l1, { ...l2, from_identity_public_key_jwk: N.idPub, from_account_key_cert: N.cert }], bound);
    await verify('a stranger signs the second link', [l1, await link(G, M, N, T + 1000, X, 'cert')], bound);
    await verify('a broken key', [l1, { ...l2, account_key_jwk: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' } }], bound);
    const noCert = { ...l2, from_account_key_cert: 'forged' };
    await verify('a link held here is not judged again', [l1, noCert, l3], { ...bound, known: [l1, noCert] });
    await verify('a link held at another place is judged', [l1, noCert], { ...bound, known: [noCert, l1] });
    await verify('a link held but changed', [l1, { ...noCert, to_member_id: X.deviceId }], { ...bound, known: [l1, noCert] });
    await verify('known no list', [l1, l2], { ...bound, known: 'x' });
    await verify('known null', [l1, l2], { ...bound, known: null });
    // The old kind: no anchor, the chain read from the last owner the mirror names.
    const o1 = await link(OLD, F, M, T, F, 'cert');
    const o2 = await link(OLD, M, N, T + 1000, M, 'cert');
    const old = { groupId: OLD, anchor: null };
    await verify('old kind: from the founder', [o1, o2], { ...old, roots: [F.deviceId] });
    await verify('old kind: from the last owner named', [o1, o2], { ...old, roots: [F.deviceId, M.deviceId] });
    await verify('old kind: from the middle', [o1, o2], { ...old, roots: [M.deviceId] });
    await verify('old kind: no owner named', [o1, o2], { ...old, roots: [X.deviceId] });
    await verify('old kind: no isRoot', [o1, o2], old);
    await verify('old kind: the anchor empty', [o1], { groupId: OLD, anchor: '', roots: [F.deviceId] });
    await verify('old kind: the part before is not checked', [{ ...o1, sig: 'forged' }, o2], { ...old, roots: [M.deviceId] });
    await verify('old kind: a forged link after the start', [o1, { ...o2, sig: o1.sig }], { ...old, roots: [F.deviceId] });
    await verify('old kind: an anchor-route link has no certificate', [await link(OLD, F, M, T, F, 'anchor')], { ...old, roots: [F.deviceId] });

    // ── tip, extends, the one that stays ─────────────────────────────────────
    for (const [label, c] of [['three links', [l1, l2, l3]], ['empty', []], ['none', null], ['absent', undefined], ['a text', 'abc'], ['a broken last link', [l1, {}]]] as Array<[string, unknown]>) {
      await add(`tip: ${label}`, 'handoverTip', { chain: c }, () => h.handoverTip(c as never));
    }
    await add('tip: a null last link', 'handoverTip', { chain: [l1, null] }, () => h.handoverTip([l1, null] as never));
    for (const [label, a, b] of [
      ['one more link', [l1, l2], [l1]], ['the same', [l1, l2], [l1, l2]], ['shorter', [l1], [l1, l2]], ['a fork', [l1, l3], [l1, l2]],
      ['from nothing', [l1], []], ['nothing and nothing', null, undefined], ['a changed link in front', [{ ...l1, to_member_id: X.deviceId }, l2], [l1]],
      ['the shorter a text', [l1], 'ab'], ['the longer a text', 'abc', [l1]],
    ] as Array<[string, unknown, unknown]>) {
      await add(`extends: ${label}`, 'chainExtends', { longer: a, shorter: b }, () => h.chainExtends(a as never, b as never));
    }
    for (const [label, here, incoming] of [
      ['the incoming one extends', [l1], [l1, l2]], ['a fork: the one here stays', [l1, l2], [l1, l3, l2]], ['the incoming one shorter', [l1, l2], [l1]],
      ['nothing incoming', [l1], []], ['nothing here', [], [l1]], ['both empty', [], []], ['both none', undefined, undefined], ['nothing incoming, none here', undefined, []],
      ['the same length', [l1, l2], [l1, l2]],
    ] as Array<[string, unknown, unknown]>) {
      await add(`longer: ${label}`, 'longerChain', { here, incoming }, () => {
        const out = h.longerChain(here as never, incoming as never);
        return out === here ? 'here' : out === incoming ? 'incoming' : 'other';
      });
    }

    // ── the successor without a pick ─────────────────────────────────────────
    const roster = [{ deviceId: 'owner' }, { deviceId: 'kid1' }, { deviceId: '' }, { deviceId: 'adult1' }, { deviceId: 'adult2' }];
    for (const [label, members, leaving, children] of [
      ['the longest adult', roster, ['owner'], ['kid1']],
      ['nobody is a child', roster, ['owner'], []],
      ['only children left', [{ deviceId: 'owner' }, { deviceId: 'kid1' }, { deviceId: 'kid2' }], ['owner'], ['kid1', 'kid2']],
      ['only the owner', [{ deviceId: 'owner' }], ['owner'], []],
      ['nobody', [], [], []],
      ['two of my devices leave', [{ deviceId: 'owner' }, { deviceId: 'owner2' }, { deviceId: 'x' }], ['owner', 'owner2'], []],
      ['entries without id', [{}, { deviceId: null }, { deviceId: 0 }, { deviceId: 'y' }], [], []],
      ['a null entry', [{ deviceId: 'a' }, null], [], []],
    ] as Array<[string, unknown[], string[], string[]]>) {
      await add(`successor: ${label}`, 'pickDefaultSuccessor', { members, leaving, children }, () => {
        const out = h.pickDefaultSuccessor(members as never, { isLeaving: (id) => leaving.includes(id), isKnownChild: (id) => children.includes(id) });
        return out === null ? null : members.indexOf(out);
      });
    }
    await add('the cap', 'HANDOVER_CHAIN_CAP', {}, () => h.HANDOVER_CHAIN_CAP);

    return {
      note: 'Card 11.41 owner handover (4011b): every case is one web function of group-owner-handover.ts with its arguments (args, each JSON text), the moment (now) and its answer (ret, JSON text or "throws <name>"). The callbacks are lists: roots (isRoot; absent = no isRoot), leaving and children (isLeaving, isKnownChild). longerChain answers "here"/"incoming", pickDefaultSuccessor the index of the member picked. Signatures and certificates are real (card 2).',
      people: Object.fromEntries(Object.entries({ F, M, N, X }).map(([k, p]) => [k, { id: p.deviceId, anchor: p.anchor }])),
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 90) problems.push('circle-owner-handover: fewer cases than written');
  const held = doc.cases.filter((c) => c.fn === 'verifyOwnerHandoverChain' && typeof c.ret === 'string' && c.ret.startsWith('['));
  if (held.length < 6) problems.push('circle-owner-handover: too few chains that hold');
  return problems;
}
