/**
 * The house node, slice c (N2, 4017d; card 6 part 10c): the node's line, its
 * channel keys and joins through it, written by the web app's own functions in
 * `node-member-line.ts`, `node-sender-keys.ts` and `node-join.ts` — a
 * `node_olm_from` frame's house, node, addressee and Olm message; an opened
 * message naming its house; a house sync's state; the nodes that read a house
 * now; the node list cache; the proof string, body and answer of a message to
 * a node; the channel-key message and the receive check of a node's channel
 * key; the grant a join answer carries (card 2's chain, against the founder
 * this device asked); the name message; the nodes a request is sealed for; the
 * node's open request rows; an admin's decision message.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`) and its answer (`ret`, JSON
 * text or `throws <name>`).
 *
 * Since 4017d these functions are adapters over the core
 * (`core/src/cards/house/node_line.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_node_line.rs`). The ECDSA signatures come from
 * the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-node-line-4017d');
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
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const ml = await import('../../../src/app/lib/node-member-line');
    const sk = await import('../../../src/app/lib/node-sender-keys');
    const nj = await import('../../../src/app/lib/node-join');
    const ng = await import('../../../src/app/lib/node-grant');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const ls = globalThis.localStorage;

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
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-node-line vectors: no cert');
    };
    const F = await person();   // the founder
    const G = await person();   // another account
    const M = await person();   // a member device
    const N1 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const N2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const pub = (k: JsonWebKey) => ({ kty: 'EC', crv: 'P-256', x: k.x!, y: k.y! });
    const S = 'space-4017-linie';
    const A = 'node-4017linea';
    const B = 'node-4017lineb';
    const C = 'node-4017linec';
    const D = 'node-4017lined';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;

    type Grant = import('../../../src/app/lib/node-grant').NodeGrant;
    const sign = async (who: Person, a: Record<string, unknown>): Promise<Grant> => {
      clock = NOW;
      await actAs(who);
      const out = await ng.createNodeGrant({ spaceId: S, founderId: who.deviceId, nodeId: A, nodeKeyJwk: pub(N1.publicKeyJwk), active: true, issuedAt: NOW - DAY, ...a } as never);
      if (!out) throw new Error('house-node-line vectors: no grant');
      return out;
    };
    const gA = await sign(F, {});
    const gAoff = await sign(F, { active: false, issuedAt: NOW - DAY / 2 });
    const gB = await sign(F, { nodeId: B, nodeKeyJwk: pub(N2.publicKeyJwk) });
    const gC = await sign(F, { nodeId: C });
    const gD = await sign(F, { nodeId: D, nodeKeyJwk: pub(N2.publicKeyJwk) });
    const gG = await sign(G, {});
    const gAhead = await sign(F, { issuedAt: NOW + 10 * 60_000 });

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), now: clock, ret });
    };

    // ── the frame ────────────────────────────────────────────────────────────
    const frame = (x: Record<string, unknown> = {}) => ({ type: 'node_olm_from', space_id: S, node_id: A, target_device_id: M.deviceId, olm_message: { type: 0, body: 'AwogYm9keQ' }, ...x });
    for (const [label, f] of [
      ['a first message', frame()], ['the next one', frame({ olm_message: { type: 1, body: 'b' } })], ['no addressee', frame({ target_device_id: undefined })],
      ['an addressee as a number', frame({ target_device_id: 5 })], ['type 2', frame({ olm_message: { type: 2, body: 'b' } })], ['type as text', frame({ olm_message: { type: '0', body: 'b' } })],
      ['a body as a number', frame({ olm_message: { type: 0, body: 5 } })], ['an empty body', frame({ olm_message: { type: 0, body: '' } })], ['no message', frame({ olm_message: undefined })],
      ['no house', frame({ space_id: '' })], ['a house as a number', frame({ space_id: 7 })], ['no node', frame({ node_id: undefined })], ['the message as text', frame({ olm_message: 'olm' })],
      ['null', null], ['extra members', frame({ admin: true, founder_id: G.deviceId })],
    ] as Array<[string, unknown]>) {
      await add(`frame: ${label}`, 'nodeFrameHead', { frame: f }, () => ml.nodeFrameHead(f as never));
    }
    for (const [label, inner, sid] of [
      ['its house', { kind: 'room_tasks', spaceId: S }, S], ['another house', { kind: 'room_tasks', spaceId: 'space-other' }, S], ['no kind', { spaceId: S }, S],
      ['a kind as a number', { kind: 5, spaceId: S }, S], ['an empty kind', { kind: '', spaceId: S }, S], ['null', null, S], ['a list', [{ kind: 'x', spaceId: S }], S], ['a text', 'room_tasks', S],
    ] as Array<[string, unknown, string]>) {
      await add(`names house: ${label}`, 'nodeMessageNamesHouse', { inner, spaceId: sid }, () => ml.nodeMessageNamesHouse(inner, sid));
    }
    for (const [label, msg] of [
      ['its house', { kind: 'house_sync', state: { space_id: S, name: 'Haus' } }], ['another house', { kind: 'house_sync', state: { space_id: 'space-other' } }],
      ['no state', { kind: 'house_sync' }], ['a state as text', { kind: 'house_sync', state: S }], ['a state as a list', { kind: 'house_sync', state: [S] }], ['state null', { kind: 'house_sync', state: null }],
    ] as Array<[string, unknown]>) {
      await add(`house sync: ${label}`, 'houseSyncStateFor', { msg, spaceId: S }, () => ml.houseSyncStateFor(msg as never, S));
    }

    // ── who reads the house ──────────────────────────────────────────────────
    const sp = (grants: unknown, founderId: unknown = F.deviceId, extra: Record<string, unknown> = {}) => ({ id: S, founderId, nodeGrants: grants, ...extra });
    for (const [label, s] of [
      ['two nodes', sp([gA, gB])], ['one withdrawn', sp([gA, gAoff, gB])], ['an earlier founder\'s grant', sp([gG])], ['after a hand-over', sp([gA], G.deviceId)],
      ['no grants', sp(undefined)], ['no founder', sp([gA], undefined)], ['no house id', { founderId: F.deviceId, nodeGrants: [gA] }], ['null', null], ['four nodes', sp([gA, gB, gC, gD])],
    ] as Array<[string, unknown]>) {
      await add(`readers: ${label}`, 'houseNodeReaders', { space: s }, () => sk.houseNodeReaders(s as never));
    }
    for (const [label, at, now, fresh] of [
      ['just read', NOW - 1000, NOW, false], ['nine minutes', NOW - 9 * 60_000, NOW, false], ['ten minutes', NOW - 10 * 60_000, NOW, false], ['an hour', NOW - 3_600_000, NOW, false],
      ['a fresh one asked', NOW - 1000, NOW, true], ['never read', undefined, NOW, false], ['read ahead of the clock', NOW + 60_000, NOW, false],
    ] as Array<[string, number | undefined, number, boolean]>) {
      await add(`cache: ${label}`, 'nodeListCacheHolds', { at, now, fresh }, () => sk.nodeListCacheHolds(at, now, fresh));
    }

    // ── a message to a node ──────────────────────────────────────────────────
    for (const [label, a] of [['a message', [S, M.deviceId, A, NOW]], ['bars in the house', ['a|b', M.deviceId, A, NOW]]] as Array<[string, [string, string, string, number]]>) {
      await add(`proof: ${label}`, 'nodeOlmProofString', { spaceId: a[0], myDeviceId: a[1], nodeId: a[2], timestamp: a[3] }, () => sk.nodeOlmProofString(...a));
    }
    const bundle = { v: 2, deviceId: M.deviceId, registrationId: 4011, olm: { identityKey: 'aWs', fallbackKey: 'Zms' }, accountSig: 'c2ln' };
    const proof = { signature: 'c2ln', timestamp: NOW, sender_public_key_jwk: M.idPub };
    for (const [label, a] of [
      ['with bundle and proof', { spaceId: S, nodeId: A, myDeviceId: M.deviceId, sealed: { type: 0, body: 'b' }, senderBundle: bundle, proof, senderPublicKeyJwk: M.idPub }],
      ['no bundle, no proof', { spaceId: S, nodeId: A, myDeviceId: M.deviceId, sealed: { type: 1, body: 'b' }, senderBundle: null, proof: {}, senderPublicKeyJwk: M.idPub }],
      ['the proof\'s members come after the message\'s, the own key last', { spaceId: S, nodeId: A, myDeviceId: M.deviceId, sealed: { type: 1, body: 'b' }, senderBundle: undefined, proof: { ...proof, sender_public_key_jwk: G.idPub, node_id: B }, senderPublicKeyJwk: M.idPub }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`post body: ${label}`, 'nodeOlmPostBody', { args: a }, () => sk.nodeOlmPostBody(a as never));
    }
    for (const [label, d] of [['delivered', { delivered: true }], ['not delivered', { delivered: false }], ['delivered as text', { delivered: 'true' }], ['delivered as 1', { delivered: 1 }], ['nothing', {}], ['null', null]] as Array<[string, unknown]>) {
      await add(`delivered: ${label}`, 'nodeOlmDelivered', { data: d }, () => sk.nodeOlmDelivered(d));
    }
    const KEY = Buffer.alloc(32, 7).toString('base64');
    await add('sender key message', 'nodeSenderKeyMessage', { args: { spaceId: S, channelId: 'ch-1', keyBase64: KEY, generatedAt: '2026-10-21T12:00:00.000Z', extra: 1 } }, () => sk.nodeSenderKeyMessage({ spaceId: S, channelId: 'ch-1', keyBase64: KEY, generatedAt: '2026-10-21T12:00:00.000Z', extra: 1 } as never));

    // ── a node's channel key ─────────────────────────────────────────────────
    const members = [{ deviceId: F.deviceId }, { deviceId: M.deviceId, memberDevices: { devices: [{ deviceId: 'dev-sibling' }] } }];
    const house = sp([gA, gB], F.deviceId, { members });
    const ctx = { spaceId: S, nodeId: A, myDeviceId: 'dev-me' };
    const key = (x: Record<string, unknown> = {}) => ({ kind: 'sender_key_from_node', spaceId: S, channelId: 'ch-1', authorId: M.deviceId, keyBase64: KEY, ...x });
    for (const [label, msg, c, s] of [
      ['a member\'s key', key(), ctx, house], ['a sibling device\'s key', key({ authorId: 'dev-sibling' }), ctx, house], ['the founder\'s key', key({ authorId: F.deviceId }), ctx, house],
      ['for this device itself', key({ authorId: 'dev-me' }), ctx, house], ['an author outside the house', key({ authorId: G.deviceId }), ctx, house],
      ['from a node without a grant', key(), { ...ctx, nodeId: C }, house], ['from a withdrawn node', key(), ctx, sp([gA, gAoff], F.deviceId, { members })],
      ['under an earlier founder\'s grant', key(), ctx, sp([gG], F.deviceId, { members })], ['a key of 31 bytes', key({ keyBase64: Buffer.alloc(31, 7).toString('base64') }), ctx, house],
      ['a key of 33 bytes', key({ keyBase64: Buffer.alloc(33, 7).toString('base64') }), ctx, house], ['a key in base64url', key({ keyBase64: Buffer.alloc(32, 0xff).toString('base64').replace(/\//g, '_') }), ctx, house], ['a key with + and /', key({ keyBase64: Buffer.alloc(32, 0xff).toString('base64') }), ctx, house],
      ['a key with a newline', key({ keyBase64: `${KEY}\n` }), ctx, house], ['a channel of 200 units', key({ channelId: 'c'.repeat(200) }), ctx, house], ['a channel of 201 units', key({ channelId: 'c'.repeat(201) }), ctx, house],
      ['no channel', key({ channelId: '' }), ctx, house], ['no author', key({ authorId: undefined }), ctx, house], ['no house here', key(), ctx, null], ['a house without members', key(), ctx, sp([gA])],
      ['members as no list', key(), ctx, sp([gA], F.deviceId, { members: { 0: members[1] } })],
    ] as Array<[string, unknown, unknown, unknown]>) {
      await add(`channel key: ${label}`, 'nodeSenderKeyTaken', { msg, ctx: c, space: s }, () => sk.nodeSenderKeyTaken(msg as never, c as never, s as never));
    }

    // ── joins through the node ───────────────────────────────────────────────
    const answer = (x: Record<string, unknown> = {}) => ({ space_id: S, action: 'approve', node_id: A, node_grant: gA, ...x });
    const mark = { gruender_id: F.deviceId };
    for (const [label, a, m, now] of [
      ['the node\'s grant', answer(), mark, NOW], ['a withdrawal', answer({ node_grant: gAoff }), mark, NOW], ['another account\'s grant', answer({ node_grant: gG }), mark, NOW],
      ['against the founder this device asked only', answer({ node_grant: gG }), { gruender_id: G.deviceId }, NOW], ['the grant of another node', answer({ node_grant: gB }), mark, NOW],
      ['a rejection', answer({ action: 'reject' }), mark, NOW], ['no node', answer({ node_id: undefined }), mark, NOW], ['a node id of another form', answer({ node_id: 'node-1' }), mark, NOW],
      ['no grant', answer({ node_grant: undefined }), mark, NOW], ['no own mark', answer(), undefined, NOW], ['dated ahead', answer({ node_grant: gAhead }), mark, NOW],
      ['dated ahead, read later', answer({ node_grant: gAhead }), mark, NOW + 6 * 60_000], ['a forged grant', answer({ node_grant: { ...gA, node_key_jwk: pub(N2.publicKeyJwk) } }), mark, NOW],
      ['another house', answer({ space_id: 'space-other' }), mark, NOW],
    ] as Array<[string, Record<string, unknown>, unknown, number]>) {
      await add(`join answer: ${label}`, 'nodeGrantsForJoinAnswer', { answer: a, ownMark: m, now }, () => nj.nodeGrantsForJoinAnswer(a as never, m as never, now));
    }
    for (const [label, a] of [
      ['name and AL-ID', { spaceId: S, joinName: ' Erna ', alId: ' AL-10006 ' }], ['only a name', { spaceId: S, joinName: 'Erna' }], ['only an AL-ID', { spaceId: S, alId: 'AL-1' }],
      ['both blank', { spaceId: S, joinName: '  ', alId: '\n' }], ['neither', { spaceId: S }], ['a name of no-break spaces', { spaceId: S, joinName: ' 　' }],
      ['a name as a number', { spaceId: S, joinName: 5 }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`join name: ${label}`, 'nodeJoinNameMessage', { args: a }, () => nj.nodeJoinNameMessage(a as never));
    }
    const row = (id: string, grant: unknown, x: Record<string, unknown> = {}) => ({ id, status: 'active', kind: 'main', grant, ...x });
    const ta = { spaceId: S, founderId: F.deviceId };
    for (const [label, a, nodes] of [
      ['two nodes', ta, [row(A, gA), row(B, gB)]], ['at most three', ta, [row(A, gA), row(B, gB), row(C, gC), row(D, gD)]],
      ['a withdrawn grant', ta, [row(A, gAoff), row(B, gB)]], ['another account\'s grant', ta, [row(A, gG)]], ['the grant of another node', ta, [row(C, gA)]],
      ['a traffic node', ta, [row(A, gA, { kind: 'traffic' })]], ['no kind', ta, [row(A, gA, { kind: undefined })]], ['a removed node', ta, [row(A, gA, { status: 'revoked' })]],
      ['no grant', ta, [row(A, null)]], ['refused ones do not count toward three', ta, [row(A, gG), row(B, gG), row(C, gG), row(D, gD), row(A, gA)]],
      ['a forged grant', ta, [row(A, { ...gA, active: false })]], ['no nodes', ta, []],
    ] as Array<[string, Record<string, unknown>, unknown[]]>) {
      await add(`seal targets: ${label}`, 'nodeJoinSealTargets', { args: a, nodes, now: NOW }, () => nj.nodeJoinSealTargets(a as never, nodes as never, NOW));
    }
    const jctx = { spaceId: S, nodeId: A };
    const NOW_ISO = new RealDate(NOW).toISOString();
    const req = (x: Record<string, unknown> = {}) => ({ user_id: M.deviceId, user_name: 'Erna', name_kind: 'fullName', al_id: 'AL-10006', at: '2026-10-21T11:00:00.000Z', ...x });
    for (const [label, msg] of [
      ['a request', { requests: [req()] }], ['without a stamp', { requests: [req({ at: undefined })] }], ['a nickname', { requests: [req({ name_kind: 'nickname' })] }],
      ['fullName without a name', { requests: [req({ user_name: '' })] }], ['a name of 201 units', { requests: [req({ user_name: 'n'.repeat(201) })] }],
      ['an emoji across the cut', { requests: [req({ user_name: `${'n'.repeat(199)}😀` })] }], ['a user id of 200', { requests: [req({ user_id: 'u'.repeat(200) })] }],
      ['a user id of 201', { requests: [req({ user_id: 'u'.repeat(201) })] }], ['an AL-ID of 65', { requests: [req({ al_id: 'A'.repeat(65) })] }], ['no user id', { requests: [req({ user_id: 5 })] }],
      ['fifty-one requests', { requests: Array.from({ length: 51 }, (_, i) => req({ user_id: `u-${i}` })) }], ['requests no list', { requests: { 0: req() } }], ['nothing', {}],
      ['a null request', { requests: [null] }], ['a stamp as a number', { requests: [req({ at: 5 })] }],
    ] as Array<[string, unknown]>) {
      await add(`request rows: ${label}`, 'nodeJoinRequestRows', { msg, ctx: jctx, nowIso: NOW_ISO }, () => nj.nodeJoinRequestRows(msg as never, jctx, NOW_ISO));
    }
    for (const [label, r, action] of [
      ['approve', { space_id: S, user_id: M.deviceId, via_node: A }, 'approve'], ['reject', { space_id: S, user_id: M.deviceId, via_node: A }, 'reject'],
      ['no node showed it', { space_id: S, user_id: M.deviceId }, 'approve'], ['an empty node', { space_id: S, user_id: M.deviceId, via_node: '' }, 'approve'],
    ] as Array<[string, unknown, string]>) {
      await add(`decision: ${label}`, 'nodeJoinDecisionMessage', { req: r, action }, () => nj.nodeJoinDecisionMessage(r as never, action as never));
    }

    return {
      note: 'Card 6 house node, slice c (4017d): every case is one web function of node-member-line.ts, node-sender-keys.ts or node-join.ts with its arguments (args, each JSON text), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). The chain checks are card 2\'s.',
      people: Object.fromEntries(Object.entries({ F, G, M }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-node-line: no case where ${what}`);
  };
  any('a frame was read', (c) => c.fn === 'nodeFrameHead' && (c.ret ?? 'null') !== 'null');
  any('a node\'s channel key was taken', (c) => c.fn === 'nodeSenderKeyTaken' && (c.ret ?? 'null') !== 'null');
  any('a node\'s channel key was refused', (c) => c.fn === 'nodeSenderKeyTaken' && c.ret === 'null');
  any('a join answer carried a grant', (c) => c.fn === 'nodeGrantsForJoinAnswer' && (c.ret ?? '[]') !== '[]');
  any('a request was sealed for a node', (c) => c.fn === 'nodeJoinSealTargets' && (c.ret ?? '[]') !== '[]');
  if (cases.length < 120) problems.push(`house-node-line: only ${cases.length} cases`);
  return problems;
}
