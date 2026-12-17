/**
 * The house node, slice a (N2, 4017a; card 6 part 10a): the founder's house
 * grant for a node and the node's own keys, written by the web app's own
 * functions in `node-grant.ts` and `node-olm-bundle.ts` — the public key's
 * canonical form, the grant's string, issuing a grant with this device's
 * account key (refused without identity, house, founder, a `node-…` id or a
 * public key, and on a device that is not the founder), the receiver's check
 * (form, the resolved founder, the canonical key spelling, five minutes ahead,
 * card 2's chain), a sync's grants (capped before any crypto, only strictly
 * newer than the local floor per node, newest per node), the merge, the grant
 * that holds now, which node gets one, what the founder's duty signs and posts,
 * and the node's Olm bundle, MLS KeyPackages and house line address (5567)
 * checked against the node key the current grant names.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`; a `Set` as its list), the moment it ran (`now`)
 * and its answer (`ret`, JSON text, or `throws <name>`). A grant-making case
 * also carries what it read of this device (`device`: the house identity
 * with its account key as JSON text, the sibling persona as JSON text, the
 * certificate) and the strings it signed (`signed`).
 *
 * Since 4017a these functions are adapters over the core
 * (`core/src/cards/house/node_grants.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_node_grants.rs`). The ECDSA signatures come from
 * the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-node-grants-4017a');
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
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const ng = await import('../../../src/app/lib/node-grant');
    const ob = await import('../../../src/app/lib/node-olm-bundle');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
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
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-node-grants vectors: no cert');
    };
    const F = await person();   // the founder
    const G = await person();   // an earlier founder / another account
    const X = await person();   // a member who is not the founder
    const N1 = await exportKeyPairAsJWK(await generateIdentityKeyPair()); // node 1's key
    const N2 = await exportKeyPairAsJWK(await generateIdentityKeyPair()); // node 2's key
    const pub = (k: JsonWebKey) => ({ kty: 'EC', crv: 'P-256', x: k.x!, y: k.y! });
    const K1 = pub(N1.publicKeyJwk);
    const K2 = pub(N2.publicKeyJwk);
    const S = 'space-4017-knoten';
    const S2 = 'space-4017-nebenan';
    const A = 'node-4017aaaa';
    const B = 'node-4017bbbb';
    const C = 'node-4017cccc';
    const NOW = FIXED_NOW;
    const MIN = 60_000;
    const DAY = 86_400_000;

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function, as `as` at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      await actAs(as);
      const identity = as ? hausIdentity(S) : null;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && identity.deviceId !== F.deviceId ? founderSiblingPersona(S, F.deviceId) : null),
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
      cases.push({ name, fn, args: argText(args), now: clock, device, signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };
    const pure = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, now = NOW) => add(name, fn, null, args, run, now);

    // Grants to work with, signed by the founder (and one by G as founder).
    type Grant = import('../../../src/app/lib/node-grant').NodeGrant;
    const sign = async (who: Person, a: Record<string, unknown>): Promise<Grant> => {
      clock = NOW;
      await actAs(who);
      const out = await ng.createNodeGrant({ spaceId: S, founderId: who.deviceId, nodeId: A, nodeKeyJwk: K1, active: true, issuedAt: NOW - DAY, ...a } as never);
      if (!out) throw new Error('house-node-grants vectors: no grant');
      return out;
    };
    const gA = await sign(F, {});
    const gA2 = await sign(F, { issuedAt: NOW - DAY / 2 });
    const gAoff = await sign(F, { active: false, issuedAt: NOW - DAY / 4 });
    const gB = await sign(F, { nodeId: B, nodeKeyJwk: K2, issuedAt: NOW - 2 * DAY });
    const gC = await sign(F, { nodeId: C, nodeKeyJwk: K1, issuedAt: NOW - 3 * DAY });
    const gAG = await sign(G, { issuedAt: NOW - DAY / 8 });
    const gS2 = await sign(F, { spaceId: S2 });
    const gAhead4 = await sign(F, { issuedAt: NOW + 4 * MIN });
    const gAhead6 = await sign(F, { issuedAt: NOW + 6 * MIN });
    const many: Grant[] = [];
    for (let i = 0; i < 70; i++) many.push(await sign(F, { nodeId: `node-4017m${String(i).padStart(3, '0')}`, issuedAt: NOW - DAY + i }));

    // ── the key ──────────────────────────────────────────────────────────────
    for (const [label, k] of [
      ['a public key', K1], ['with extra members in another order', { y: K1.y, ext: true, x: K1.x, crv: 'P-256', kty: 'EC', key_ops: ['verify'] }],
      ['with its private part', N1.privateKeyJwk], ['a private part of null', { ...K1, d: null }],
      ['P-384', { ...K1, crv: 'P-384' }], ['RSA', { ...K1, kty: 'RSA' }], ['no x', { kty: 'EC', crv: 'P-256', y: K1.y }],
      ['an empty y', { ...K1, y: '' }], ['x of 64 units', { ...K1, x: 'a'.repeat(64) }], ['x of 65 units', { ...K1, x: 'a'.repeat(65) }],
      ['y of 64 emoji units', { ...K1, y: '😀'.repeat(32) }], ['y of 66 emoji units', { ...K1, y: '😀'.repeat(33) }],
      ['x as a number', { ...K1, x: 5 }], ['null', null], ['undefined', undefined], ['a text', 'key'], ['a list', [K1]], ['empty', {}], ['zero', 0],
    ] as Array<[string, unknown]>) {
      await pure(`key: ${label}`, 'publicNodeKey', { v: k }, () => ng.publicNodeKey(k));
    }
    for (const [label, v] of [
      ['a node id', A], ['8 units', 'node-abcdefgh'], ['7 units', 'node-abcdefg'], ['64 units', `node-${'a'.repeat(64)}`], ['65 units', `node-${'a'.repeat(65)}`],
      ['with _ and -', 'node-ab_cd-EF12'], ['an umlaut', 'node-abcdefgä'], ['a dot', 'node-abcd.efgh'], ['a trailing newline', 'node-abcdefgh\n'],
      ['another prefix', 'Node-abcdefgh'], ['no prefix', 'abcdefghijkl'], ['a number', 12345678], ['null', null],
    ] as Array<[string, unknown]>) {
      await pure(`node id: ${label}`, 'isNodeId', { v }, () => ng.isNodeId(v));
    }

    // ── the string ───────────────────────────────────────────────────────────
    for (const [label, x] of [
      ['a grant', gA], ['a withdrawal', gAoff], ['a text with quotes and a bar', { ...gA, space_id: 'a|"b"\\c', founder_id: 'ü|' }],
      ['a lone surrogate', { ...gA, space_id: 'a\ud800' }], ['missing members', { node_key_jwk: {} }], ['a key as text', { ...gA, node_key_jwk: 'k' }],
      ['no key', { ...gA, node_key_jwk: undefined }], ['null', null],
    ] as Array<[string, unknown]>) {
      await pure(`canonical: ${label}`, 'nodeGrantCanonical', { g: x }, () => ng.nodeGrantCanonical(x as never));
    }

    // ── issuing ──────────────────────────────────────────────────────────────
    const ca = (extra: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, nodeId: A, nodeKeyJwk: K1, active: true, ...extra });
    const mk = (name: string, as: Person | null, a: Record<string, unknown>, now = NOW) =>
      add(`create: ${name}`, 'createNodeGrant', as, { args: a }, () => ng.createNodeGrant(a as never), now);
    await mk('the founder', F, ca());
    await mk('the founder takes it back', F, ca({ active: false }));
    await mk('at a given moment', F, ca({ issuedAt: NOW - DAY }));
    await mk('after a later one', F, ca({ previousIssuedAt: NOW + DAY }));
    await mk('after an earlier one', F, ca({ previousIssuedAt: NOW - DAY }));
    await mk('a given moment before the last one', F, ca({ issuedAt: NOW - DAY, previousIssuedAt: NOW }));
    await mk('an unreadable last one', F, ca({ previousIssuedAt: 'gestern' }));
    await mk('a moment as text', F, ca({ issuedAt: '5' }));
    await mk('with touch allowed', F, ca({ allowTouch: true }));
    await mk('the key loses its extra members', F, ca({ nodeKeyJwk: { y: K1.y, x: K1.x, crv: 'P-256', kty: 'EC', ext: true } }));
    await mk('no active given', F, ca({ active: undefined }));
    await mk('active as text', F, ca({ active: 'ja' }));
    await mk('another house', F, ca({ spaceId: S2 }));
    await mk('a member who is not the founder', X, ca());
    await mk('no identity', null, ca());
    await mk('no house', F, ca({ spaceId: '' }));
    await mk('no founder', F, ca({ founderId: '' }));
    await mk('a bad node id', F, ca({ nodeId: 'node-1' }));
    await mk('a node id of another kind', F, ca({ nodeId: F.deviceId }));
    await mk('a private key', F, ca({ nodeKeyJwk: N1.privateKeyJwk }));
    await mk('a key as text', F, ca({ nodeKeyJwk: JSON.stringify(K1) }));
    await mk('no key', F, ca({ nodeKeyJwk: undefined }));

    // ── the receiver's check ─────────────────────────────────────────────────
    const ex = (extra: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, ...extra });
    const vf = (name: string, grant: unknown, e: Record<string, unknown> = ex(), now = NOW) =>
      pure(`verify: ${name}`, 'verifyNodeGrant', { grant, expected: e }, () => ng.verifyNodeGrant(grant as never, e as never), now);
    await vf('a grant', gA);
    await vf('a withdrawal', gAoff);
    await vf('another node', gB);
    await vf('against another founder', gA, ex({ founderId: G.deviceId }));
    await vf('an earlier founder\'s own grant', gAG, ex({ founderId: G.deviceId }));
    await vf('an earlier founder\'s grant against the current one', gAG);
    await vf('in another house', gA, ex({ spaceId: S2 }));
    await vf('another house\'s grant', gS2);
    await vf('no house expected', gA, ex({ spaceId: '' }));
    await vf('no founder expected', gA, ex({ founderId: undefined }));
    await vf('four minutes ahead', gAhead4);
    await vf('six minutes ahead', gAhead6);
    await vf('six minutes ahead, read later', gAhead6, ex({ now: NOW + 2 * MIN }));
    await vf('a given moment far back', gA, ex({ now: NOW - 2 * DAY }));
    await vf('active flipped', { ...gA, active: false });
    await vf('the stamp moved', { ...gA, issued_at: gA.issued_at + 1 });
    await vf('another node id', { ...gA, node_id: B });
    await vf('another node key', { ...gA, node_key_jwk: K2 });
    await vf('the key members reordered', { ...gA, node_key_jwk: { kty: 'EC', crv: 'P-256', y: K1.y, x: K1.x } });
    await vf('the key with an extra member', { ...gA, node_key_jwk: { ...K1, ext: true } });
    await vf('the key with its private part', { ...gA, node_key_jwk: N1.privateKeyJwk });
    await vf('the founder named another', { ...gA, founder_id: G.deviceId }, ex({ founderId: G.deviceId }));
    await vf('another grant\'s signature', { ...gA, account_signature: gB.account_signature });
    await vf('another account key', { ...gA, founder_account_key_jwk: G.acctPub });
    await vf('another device key', { ...gA, founder_identity_public_key_jwk: G.idPub });
    await vf('another certificate', { ...gA, founder_account_key_cert: gAG.founder_account_key_cert });
    await vf('no signature', { ...gA, account_signature: undefined });
    await vf('version 2', { ...gA, v: 2 });
    await vf('a stamp as text', { ...gA, issued_at: String(gA.issued_at) });
    await vf('active as text', { ...gA, active: 'true' });
    await vf('a bad node id', { ...gA, node_id: 'node-1' });
    await vf('null', null);
    await vf('a list', [gA]);
    await vf('null expected', gA, null as never);

    // ── a sync's grants ──────────────────────────────────────────────────────
    const inc = (name: string, a: Record<string, unknown>, now = NOW) =>
      pure(`incoming: ${name}`, 'verifyIncomingNodeGrants', { args: a }, () => ng.verifyIncomingNodeGrants(a as never), now);
    const ia = (extra: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, local: [], incoming: [gA, gB], ...extra });
    await inc('two new ones', ia());
    await inc('none held yet', ia({ local: undefined }));
    await inc('the newest per node', ia({ incoming: [gA, gA2, gAoff] }));
    await inc('the newest per node, in another order', ia({ incoming: [gAoff, gA, gA2] }));
    await inc('older than the local one', ia({ local: [gA2], incoming: [gA] }));
    await inc('the same as the local one', ia({ local: [gA], incoming: [gA] }));
    await inc('newer than the local one', ia({ local: [gA], incoming: [gA2] }));
    await inc('the local floor is an earlier founder\'s', ia({ local: [gAG], incoming: [gA2] }));
    await inc('a broken local one sets no floor', ia({ local: [{ ...gA2, v: 2 }], incoming: [gA] }));
    await inc('a local one of another house sets no floor', ia({ local: [gS2], incoming: [gA] }));
    await inc('an earlier founder\'s grant', ia({ incoming: [gAG] }));
    await inc('a forged newer one takes the honest one\'s place', ia({ incoming: [gA2, { ...gAoff, active: true }] }));
    await inc('another house\'s grant', ia({ incoming: [gS2] }));
    await inc('six minutes ahead', ia({ incoming: [gAhead6] }));
    await inc('six minutes ahead, read later', ia({ incoming: [gAhead6], now: NOW + 2 * MIN }));
    await inc('a null and a text', ia({ incoming: [null, 'grant', gB] }));
    await inc('seventy nodes', ia({ incoming: many }));
    await inc('seventy nodes, newest first', ia({ incoming: [...many].reverse() }));
    await inc('no founder', ia({ founderId: '' }));
    await inc('incoming no list', ia({ incoming: { 0: gA } }));
    await inc('local no list', ia({ local: gA2, incoming: [gA] }));

    // ── the merge and what holds ─────────────────────────────────────────────
    const cb = (name: string, local: unknown, accepted: unknown, spaceId = S) =>
      pure(`combine: ${name}`, 'combineNodeGrants', { local, accepted, spaceId }, () => ng.combineNodeGrants(local, accepted as never, spaceId));
    await cb('new ones', [], [gA, gB]);
    await cb('newer wins', [gA], [gA2]);
    await cb('older loses', [gA2], [gA]);
    await cb('the same stamp keeps the first', [gA], [{ ...gA, founder_id: G.deviceId }]);
    await cb('a withdrawal is newer', [gA2], [gAoff]);
    await cb('another house\'s grant drops', [gA], [gS2]);
    await cb('broken ones drop', [null, 'x', { ...gA, v: 2 }, gB], []);
    await cb('local no list', gA, [gB]);
    await cb('seventy nodes', [], many);
    await cb('accepted a text', [], 'grant');
    await cb('accepted null', [], null);
    const sp = (grants: unknown, founderId: unknown = F.deviceId) => ({ id: S, founderId, nodeGrants: grants });
    const act = (name: string, space: unknown, nodeId: unknown) =>
      pure(`active: ${name}`, 'activeNodeGrant', { space, nodeId }, () => ng.activeNodeGrant(space as never, nodeId as never));
    await act('the current founder\'s grant', sp([gA, gB]), A);
    await act('the newest is a withdrawal', sp([gA, gA2, gAoff]), A);
    await act('the newest is an earlier founder\'s', sp([gA, gAG]), A);
    await act('the earlier founder\'s grant after a hand-over', sp([gAG], G.deviceId), A);
    await act('none for this node', sp([gB]), A);
    await act('no grants', sp(undefined), A);
    await act('grants null', sp(null), A);
    await act('no founder', sp([gA], ''), A);
    await act('a bad node id', sp([gA]), 'node-1');
    await act('another house\'s grant', sp([gS2]), A);
    await act('null space', null, A);

    // ── the founder's duty ───────────────────────────────────────────────────
    const node = (id: string, k: unknown, extra: Record<string, unknown> = {}) => ({ id, status: 'active', kind: 'main', scoped_rooms: [], public_key: typeof k === 'string' ? k : JSON.stringify(k), ...extra });
    for (const [label, n] of [
      ['a main node', node(A, K1)], ['no kind', node(A, K1, { kind: undefined })], ['kind null', node(A, K1, { kind: null })],
      ['a traffic node', node(A, K1, { kind: 'traffic' })], ['a room node', node(A, K1, { scoped_rooms: ['r1'] })], ['no rooms', node(A, K1, { scoped_rooms: undefined })],
      ['rooms as empty text', node(A, K1, { scoped_rooms: '' })], ['rooms as a number', node(A, K1, { scoped_rooms: 3 })],
      ['revoked', node(A, K1, { status: 'revoked' })], ['null', null],
    ] as Array<[string, unknown]>) {
      await pure(`wants: ${label}`, 'nodeWantsGrant', { node: n }, () => ng.nodeWantsGrant(n as never));
    }
    const ts = (name: string, space: unknown, nodes: unknown, retired: string[] = []) =>
      pure(`to sign: ${name}`, 'nodeGrantsToSign', { space, nodes, retired }, () => ng.nodeGrantsToSign(space as never, nodes as never, new Set(retired)));
    await ts('a new node', sp([]), [node(A, K1)]);
    await ts('a node that holds one', sp([gA]), [node(A, K1)]);
    await ts('a node with a new key', sp([gA]), [node(A, K2)]);
    await ts('a node whose grant was withdrawn', sp([gA, gAoff]), [node(A, K1)]);
    await ts('a node holding an earlier founder\'s grant', sp([gAG]), [node(A, K1)]);
    await ts('a node signed with a retired key', sp([gA]), [node(A, K1)], [A]);
    await ts('a node gone', sp([gA, gB]), [node(B, K2)]);
    await ts('a node revoked', sp([gA]), [node(A, K1, { status: 'revoked' })]);
    await ts('a node become a room node', sp([gA]), [node(A, K1, { scoped_rooms: ['r1'] })]);
    await ts('a withdrawn grant of a gone node', sp([gAoff]), []);
    await ts('an unreadable key', sp([gA]), [node(A, '{kty')]);
    await ts('a private key', sp([]), [node(A, N1.privateKeyJwk)]);
    await ts('a key as a number', sp([]), [{ ...node(A, K1), public_key: 5 }]);
    await ts('the same node twice', sp([]), [node(A, K1), node(A, K2)]);
    await ts('three nodes', sp([gB, gC]), [node(A, K1), node(B, K2), node(C, K2)]);
    await ts('no grants', sp(undefined), [node(A, K1)]);
    await ts('nodes null', sp([]), null);
    const row = (id: string, at: unknown, grant: unknown) => ({ id, status: 'active', grant_issued_at: at, grant });
    const tp = (name: string, grants: unknown, nodes: unknown) =>
      pure(`to post: ${name}`, 'nodeGrantsToPost', { grants, nodes }, () => ng.nodeGrantsToPost(grants as never, nodes as never));
    await tp('the server holds none', [gA, gB], [row(A, null, null), row(B, undefined, undefined)]);
    await tp('the server holds them', [gA, gB], [row(A, gA.issued_at, gA), row(B, gB.issued_at, gB)]);
    await tp('the server holds an older one', [gA2], [row(A, gA.issued_at, gA)]);
    await tp('the server kept it stripped', [gA], [row(A, gA.issued_at, { space_id: S, node_id: A, issued_at: gA.issued_at, active: true })]);
    await tp('a withdrawal held stripped', [gAoff], [row(A, gAoff.issued_at, { active: false })]);
    await tp('a withdrawal the server does not hold', [gAoff], [row(A, gA.issued_at, gA)]);
    await tp('a gone node\'s withdrawal', [gAoff], []);
    await tp('a gone node\'s grant', [gA], []);
    await tp('the last row of an id counts', [gA], [row(A, gA.issued_at, gA), row(A, null, null)]);
    await tp('a stamp as text', [gA], [row(A, String(gA.issued_at), gA)]);
    await tp('nodes null', [gA], null);

    // ── the node's keys ──────────────────────────────────────────────────────
    const IK = 'aWRlbnRpdHkta2V5LW9mLXRoZS1ub2Rl';
    const FK = 'ZmFsbGJhY2sta2V5LW9mLXRoZS1ub2Rl';
    for (const [label, a] of [
      ['a bundle', [A, IK, FK]], ['with colons', ['a:b', 'c', 'd:e']], ['null parts', [null, undefined, 'x']], ['a number', [5, IK, FK]],
    ] as Array<[string, unknown[]]>) {
      await pure(`olm string: ${label}`, 'canonicalNodeOlmBundleString', { nodeId: a[0], identityKey: a[1], fallbackKey: a[2] }, () => ob.canonicalNodeOlmBundleString(a[0] as never, a[1] as never, a[2] as never));
    }
    for (const [label, a] of [
      ['two packages', [A, ['kp1', 'kp2']]], ['one', [A, ['kp:1']]], ['none', [A, []]], ['nulls inside', [A, [null, 'kp']]],
    ] as Array<[string, unknown[]]>) {
      await pure(`mls string: ${label}`, 'canonicalNodeMlsKeyPackagesString', { nodeId: a[0], keyPackages: a[1] }, () => ob.canonicalNodeMlsKeyPackagesString(a[0] as never, a[1] as never));
    }
    const nodeSig = (k: JsonWebKey, data: string) => signData({ keyType: 'jwk', privateKeyJwk: k } as never, data);
    const olm = async (nodeId: string, key: JsonWebKey, ik = IK, fk = FK) => ({ v: 1, node_id: nodeId, olm: { identityKey: ik, fallbackKey: fk, sig: await nodeSig(key, ob.canonicalNodeOlmBundleString(nodeId, ik, fk)) } });
    const b1 = await olm(A, N1.privateKeyJwk!);
    const b2 = await olm(A, N2.privateKeyJwk!);
    const bB = await olm(B, N2.privateKeyJwk!);
    const bEmoji = await olm(A, N1.privateKeyJwk!, 'Schlüssel 😀', '\ud800');
    const vo = (name: string, space: unknown, bundle: unknown) =>
      pure(`olm: ${name}`, 'verifyNodeOlmBundle', { space, bundle }, () => ob.verifyNodeOlmBundle(space as never, bundle));
    await vo('signed by the granted key', sp([gA]), b1);
    await vo('texts with emoji and a lone surrogate', sp([gA]), bEmoji);
    await vo('another node, its own key', sp([gA, gB]), bB);
    await vo('signed by another key', sp([gA]), b2);
    await vo('the grant withdrawn', sp([gA, gAoff]), b1);
    await vo('an earlier founder\'s grant', sp([gAG]), b1);
    await vo('no grant', sp([gB]), b1);
    await vo('another node\'s id on it', sp([gA, gB]), { ...b1, node_id: B });
    await vo('the identity key swapped', sp([gA]), { ...b1, olm: { ...b1.olm, identityKey: FK } });
    await vo('the fallback key swapped', sp([gA]), { ...b1, olm: { ...b1.olm, fallbackKey: IK } });
    await vo('a broken signature', sp([gA]), { ...b1, olm: { ...b1.olm, sig: 'AAAA' } });
    await vo('a WebAuthn hull', sp([gA]), { ...b1, olm: { ...b1.olm, sig: 'WA1:e30' } });
    await vo('version 2', sp([gA]), { ...b1, v: 2 });
    await vo('no olm', sp([gA]), { v: 1, node_id: A });
    await vo('olm as text', sp([gA]), { v: 1, node_id: A, olm: 'olm' });
    await vo('a key as a number', sp([gA]), { ...b1, olm: { ...b1.olm, identityKey: 5 } });
    await vo('a node id as a number', sp([gA]), { ...b1, node_id: 5 });
    await vo('null', sp([gA]), null);
    await vo('no founder', sp([gA], ''), b1);
    const KP = ['a3AtZWlucw', 'a3AtendlaQ'];
    const mls = async (nodeId: string, key: JsonWebKey, kps = KP) => ({ v: 1, node_id: nodeId, olm: b1.olm, mls: { keyPackages: kps, sig: await nodeSig(key, ob.canonicalNodeMlsKeyPackagesString(nodeId, kps)) } });
    const m1 = await mls(A, N1.privateKeyJwk!);
    const m2 = await mls(A, N2.privateKeyJwk!);
    const vm = (name: string, space: unknown, bundle: unknown) =>
      pure(`mls: ${name}`, 'verifyNodeMlsKeyPackages', { space, bundle }, () => ob.verifyNodeMlsKeyPackages(space as never, bundle));
    await vm('signed by the granted key', sp([gA]), m1);
    await vm('signed by another key', sp([gA]), m2);
    await vm('the grant withdrawn', sp([gA, gAoff]), m1);
    await vm('a package left out', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: [KP[0]] } });
    await vm('the packages reordered', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: [KP[1], KP[0]] } });
    await vm('no packages', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: [] } });
    await vm('an empty package', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: ['', KP[1]] } });
    await vm('a package as a number', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: [5] } });
    await vm('packages as text', sp([gA]), { ...m1, mls: { ...m1.mls, keyPackages: 'kp' } });
    await vm('no signature', sp([gA]), { ...m1, mls: { keyPackages: KP } });
    await vm('no mls', sp([gA]), b1);
    await vm('version 2', sp([gA]), { ...m1, v: 2 });
    await vm('null', sp([gA]), null);

    // ── 5567: the node's house line address ─────────────────────────────────
    const URL_A = 'wss://haus.example.org:8443';
    for (const [label, a] of [
      ['an address', [A, URL_A]], ['an IPv6 address', [A, 'wss://[2001:db8::1]:8443']], ['null parts', [null, undefined]], ['a number', [5, 7]],
    ] as Array<[string, unknown[]]>) {
      await pure(`line string: ${label}`, 'canonicalNodeHouseLineString', { nodeId: a[0], url: a[1] }, () => ob.canonicalNodeHouseLineString(a[0] as never, a[1] as never));
    }
    const lineRow = async (nodeId: string, key: JsonWebKey, url = URL_A) => ({ id: nodeId, status: 'active', house_line: { url, sig: await nodeSig(key, ob.canonicalNodeHouseLineString(nodeId, url)) } });
    const lA = await lineRow(A, N1.privateKeyJwk!);
    const lA2 = await lineRow(A, N2.privateKeyJwk!);
    const lB = await lineRow(B, N2.privateKeyJwk!, 'wss://zweiter.example.org');
    // 6598b: a path of plain segments is taken (a node behind a proxy path);
    // a dot segment, an empty one, a trailing slash or a query are not.
    const lPath = await lineRow(A, N1.privateKeyJwk!, `${URL_A}/x`);
    const lPath2 = await lineRow(A, N1.privateKeyJwk!, 'wss://aregoland.de/testknoten123/haus');
    const lDots = await lineRow(A, N1.privateKeyJwk!, `${URL_A}/x/..`);
    const lEmpty = await lineRow(A, N1.privateKeyJwk!, `${URL_A}//x`);
    const lSlash = await lineRow(A, N1.privateKeyJwk!, `${URL_A}/x/`);
    const lQuery = await lineRow(A, N1.privateKeyJwk!, `${URL_A}/x?a=1`);
    const lWs = await lineRow(A, N1.privateKeyJwk!, 'ws://haus.example.org:8443');
    const lUser = await lineRow(A, N1.privateKeyJwk!, 'wss://a@haus.example.org');
    const lLong = await lineRow(A, N1.privateKeyJwk!, `wss://${'a'.repeat(251)}`);
    const lUmlaut = await lineRow(A, N1.privateKeyJwk!, 'wss://häus.example.org');
    const vl = (name: string, space: unknown, nodes: unknown) =>
      pure(`line: ${name}`, 'verifyNodeHouseLines', { space, nodes }, () => ob.verifyNodeHouseLines(space as never, nodes));
    await vl('signed by the granted key', sp([gA]), [lA]);
    await vl('two nodes, each its own key', sp([gA, gB]), [lA, lB]);
    await vl('signed by another key', sp([gA]), [lA2]);
    await vl('the grant withdrawn', sp([gA, gAoff]), [lA]);
    await vl('an earlier founder\'s grant', sp([gAG]), [lA]);
    await vl('no grant for the node', sp([gB]), [lA, lB]);
    await vl('the address swapped', sp([gA]), [{ ...lA, house_line: { ...lA.house_line, url: 'wss://evil.example.org:8443' } }]);
    await vl('moved onto another node', sp([gA, gB]), [{ ...lA, id: B }]);
    await vl('a path', sp([gA]), [lPath]);
    await vl('a path of two segments', sp([gA]), [lPath2]);
    await vl('a path with a dot segment', sp([gA]), [lDots]);
    await vl('a path with an empty segment', sp([gA]), [lEmpty]);
    await vl('a path with a trailing slash', sp([gA]), [lSlash]);
    await vl('a path with a query', sp([gA]), [lQuery]);
    await vl('plain ws', sp([gA]), [lWs]);
    await vl('credentials', sp([gA]), [lUser]);
    await vl('too long', sp([gA]), [lLong]);
    await vl('a letter outside ASCII', sp([gA]), [lUmlaut]);
    await vl('the first row of a node counts', sp([gA]), [lA2, lA]);
    await vl('no house line', sp([gA]), [{ id: A, status: 'active' }]);
    await vl('house line null', sp([gA]), [{ id: A, house_line: null }]);
    await vl('house line as text', sp([gA]), [{ id: A, house_line: URL_A }]);
    await vl('no signature', sp([gA]), [{ id: A, house_line: { url: URL_A } }]);
    await vl('a broken signature', sp([gA]), [{ id: A, house_line: { url: URL_A, sig: 'AAAA' } }]);
    await vl('an id as a number', sp([gA]), [{ ...lA, id: 5 }]);
    await vl('nodes null', sp([gA]), null);
    await vl('nodes as text', sp([gA]), 'nodes');
    await vl('no founder', sp([gA], ''), [lA]);

    await actAs(null);
    return {
      note: 'Card 6 house node, slice a (4017a): every case is one web function of node-grant.ts or node-olm-bundle.ts with its arguments (args, each JSON text; a Set as its list), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). Grant-making cases add what the function read of this device (device: signer as JSON text, sibling as JSON text, cert) and the strings it signed (signed). The chain checks are card 2\'s; the node keys\' signatures are plain ECDSA P-256.',
      people: Object.fromEntries(Object.entries({ F, G, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      nodes: { [A]: K1, [B]: K2 },
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-node-grants: no case where ${what}`);
  };
  any('a grant was issued', (c) => c.fn === 'createNodeGrant' && (c.ret ?? 'null') !== 'null');
  any('a grant was refused at issuing', (c) => c.fn === 'createNodeGrant' && c.ret === 'null');
  any('a grant held', (c) => c.fn === 'verifyNodeGrant' && c.ret === 'true');
  any('a grant was refused', (c) => c.fn === 'verifyNodeGrant' && c.ret === 'false');
  any('a sync\'s grant was taken', (c) => c.fn === 'verifyIncomingNodeGrants' && (c.ret ?? '[]') !== '[]');
  any('a node\'s Olm bundle held', (c) => c.fn === 'verifyNodeOlmBundle' && (c.ret ?? 'null') !== 'null');
  any('a node\'s Olm bundle was refused', (c) => c.fn === 'verifyNodeOlmBundle' && c.ret === 'null');
  any('a node\'s KeyPackages held', (c) => c.fn === 'verifyNodeMlsKeyPackages' && (c.ret ?? 'null') !== 'null');
  any('a node\'s house line held', (c) => c.fn === 'verifyNodeHouseLines' && (c.ret ?? '[]') !== '[]');
  any('a node\'s house line was refused', (c) => c.fn === 'verifyNodeHouseLines' && c.ret === '[]');
  if (cases.length < 200) problems.push(`house-node-grants: only ${cases.length} cases`);
  return problems;
}
