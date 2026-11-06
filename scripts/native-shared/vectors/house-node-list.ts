/**
 * The house node, slice b (N2, 4017c; card 6 part 10b): the house's node list
 * and pairing a node, written by the web app's own functions in
 * `space-nodes.ts` and `node-pairing.ts` — what each call signs, what it sends
 * (address, method, headers, body) and what it makes of the server's answer,
 * for a claim (always a proposal), a list read, a new name (trimmed and cut to
 * 120 units, an empty one never sent), a sealed packet to a node, a removal
 * and a grant post (`stale_grant` counts); whether a node is online; Code S as
 * typed (upper-cased, cut to its alphabet, 12 characters), the redeemed info
 * (the key's half, a house node's kind and token), the anchor sealed to the
 * node, whether a node row carries a key and the paired node in a list.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`), what the server answered
 * (`responses`: status and body text, or `throw`), what the call sent
 * (`requests`), the strings it signed (`signed`), and its answer (`ret`, JSON
 * text or `throws <name>`). A pairing case also carries the rendezvous the
 * Nest answered (`opened`), the half the node's key gives (`half`) and the
 * anchor's plaintext (`sealedText`).
 *
 * Since 4017c these functions are adapters over the core
 * (`core/src/cards/house/node_list.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_node_list.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-node-list-4017c');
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
  const win = g as { dispatchEvent?: (e: Event) => boolean; location?: unknown };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realLocation = win.location;
  win.location = { origin: 'https://app.test', href: 'https://app.test/' };
  const realFetch = g.fetch;
  const realWs = g.WebSocket;
  g.WebSocket = undefined;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  const envEncrypt = subtle.encrypt;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const sn = await import('../../../src/app/lib/space-nodes');
    const np = await import('../../../src/app/lib/node-pairing');
    const { nestKeyHalf } = await import('../../../src/app/lib/nest-pairing');
    const { encryptStringWithCode } = await import('../../../src/app/lib/short-code-crypto');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const ls = globalThis.localStorage;

    const me = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const ME = await deriveDeviceIdFromJwk(me.publicKeyJwk);
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk, keyType: 'jwk', displayName: 'Gründerin', createdAt: '2026-01-01T00:00:00.000Z' }));
    const signingKey = { keyType: 'jwk', privateKeyJwk: me.privateKeyJwk } as never;
    const node = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const other = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const NODE_ID = await deriveDeviceIdFromJwk(node.publicKeyJwk);
    const S = 'space-4017-liste';
    const N = 'node-4017list01';

    type Resp = { status: number; body: string } | 'throw';
    let queue: Resp[] = [];
    let requests: Array<Record<string, unknown>> = [];
    g.fetch = async (url: unknown, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      requests.push({ url: String(url), method: init?.method ?? 'GET', headers: init?.headers ?? {}, body: init?.body ?? null });
      const r = queue.shift();
      if (!r || r === 'throw') throw new TypeError('Failed to fetch');
      return new Response(r.body, { status: r.status });
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function with the server's answers queued. */
    const add = async (name: string, fn: string, args: Record<string, unknown>, responses: Resp[], run: () => unknown, extra: Record<string, unknown> = {}) => {
      clock = FIXED_NOW;
      queue = [...responses];
      requests = [];
      const signed: Array<[string, string]> = [];
      const sealedText: string[] = [];
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          signed.push([new TextDecoder().decode(bytes), Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      Object.defineProperty(subtle, 'encrypt', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          const text = new TextDecoder().decode(bytes);
          if (text.includes('"code_a"')) sealedText.push(text);
          return (envEncrypt as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
        },
      });
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      Object.defineProperty(subtle, 'encrypt', { configurable: true, writable: true, value: envEncrypt });
      cases.push({ name, fn, args: argText(args), now: clock, responses, requests, signed, sealedText, ...extra, ret });
    };
    const ok = (body: unknown, status = 200): Resp => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) });

    // ── claim ────────────────────────────────────────────────────────────────
    const claim = (extra: Record<string, unknown> = {}) => ({ token: 'tok-ABC|1', space_id: S, claimed_by: ME, scoped_rooms: undefined, label: undefined, ...extra });
    const cl = (name: string, input: Record<string, unknown>, r: Resp[]) =>
      add(`claim: ${name}`, 'claimSpaceNode', { input }, r, () => sn.claimSpaceNode({ ...input, signingKey } as never));
    await cl('waits for the node', claim(), [ok({ ok: true, awaiting_confirm: true })]);
    await cl('with rooms and a name', claim({ scoped_rooms: ['r1', 'r2'], label: 'Keller "1"' }), [ok({ ok: true, awaiting_confirm: true })]);
    await cl('ok but not waiting', claim(), [ok({ ok: true })]);
    await cl('waiting without ok', claim(), [ok({ awaiting_confirm: true })]);
    await cl('waiting as text', claim(), [ok({ ok: 1, awaiting_confirm: 'ja' })]);
    await cl('a refusal with its code', claim(), [ok({ error: 'token_expired' }, 400)]);
    await cl('not the admin', claim(), [ok({ error: 'not_space_admin' }, 403)]);
    await cl('a waiting answer with a failing status', claim(), [ok({ ok: true, awaiting_confirm: true }, 500)]);
    await cl('an error as a number', claim(), [ok({ error: 5 }, 400)]);
    await cl('no JSON', claim(), [ok('<html>', 502)]);
    await cl('JSON null', claim(), [ok('null', 200)]);
    await cl('the network fails', claim(), ['throw']);
    await cl('an empty token and an umlaut house', claim({ token: '', space_id: 'Haus-ü' }), [ok({ ok: true, awaiting_confirm: true })]);

    // ── the list ─────────────────────────────────────────────────────────────
    const row = (extra: Record<string, unknown> = {}) => ({ id: N, space_id: S, public_key: JSON.stringify({ kty: 'EC', crv: 'P-256', x: node.publicKeyJwk.x, y: node.publicKeyJwk.y }), label: 'Keller', scoped_rooms: [], status: 'active', registered_at: '2026-10-01T00:00:00.000Z', last_seen_at: null, revoked_at: null, revoked_by: null, is_online: true, ...extra });
    const li = (name: string, opts: Record<string, unknown> | undefined, r: Resp[]) =>
      add(`list: ${name}`, 'readSpaceNodes', { spaceId: S, callerId: ME, opts }, r, () => sn.readSpaceNodes(S, ME, signingKey, me.publicKeyJwk, opts as never));
    await li('two nodes', undefined, [ok({ nodes: [row(), row({ id: 'node-4017list02', kind: 'traffic', is_online: false })] })]);
    await li('with the removed ones', { includeRevoked: true }, [ok({ nodes: [row({ status: 'revoked', revoked_at: '2026-10-02T00:00:00.000Z' })] })]);
    await li('an empty list', undefined, [ok({ nodes: [] })]);
    await li('nodes no list', undefined, [ok({ nodes: { 0: row() } })]);
    await li('no nodes', undefined, [ok({})]);
    await li('JSON null', undefined, [ok('null')]);
    await li('refused', undefined, [ok({ error: 'invalid_signature' }, 401)]);
    await li('no JSON', undefined, [ok('<html>')]);
    await li('the network fails', undefined, ['throw']);
    await add('listSpaceNodes: unread is empty', 'listSpaceNodes', { spaceId: S, callerId: ME }, [ok({}, 500)], () => sn.listSpaceNodes(S, ME, signingKey, me.publicKeyJwk));

    // ── a name ───────────────────────────────────────────────────────────────
    const rl = (name: string, label: unknown, r: Resp[]) =>
      add(`relabel: ${name}`, 'relabelSpaceNode', { nodeId: N, label, renamedBy: ME }, r, () => sn.relabelSpaceNode(N, label as never, ME, signingKey));
    await rl('a name', 'Keller', [ok({ label: 'Keller' })]);
    await rl('trimmed', ' \t Dachboden  ﻿', [ok({ label: 'Dachboden' })]);
    await rl('cut to 120', 'x'.repeat(130), [ok({ label: 'x'.repeat(120) })]);
    await rl('an emoji across the cut', `${'x'.repeat(119)}😀`, [ok({ label: 'x'.repeat(119) })]);
    await rl('with a bar', 'a|b', [ok({ label: 'a|b' })]);
    await rl('empty', '', []);
    await rl('only blanks', ' \n  ', []);
    await rl('the server\'s own name', 'Keller', [ok({ label: 'Keller (2)' })]);
    await rl('no name back', 'Keller', [ok({})]);
    await rl('a name back as a number', 'Keller', [ok({ label: 5 })]);
    await rl('not the admin', 'Keller', [ok({ error: 'not_space_admin' }, 403)]);
    await rl('another error', 'Keller', [ok({ error: 'unknown_node' }, 404)]);
    await rl('a name with a failing status', 'Keller', [ok({ label: 'Keller' }, 500)]);
    await rl('no JSON', 'Keller', [ok('<html>', 502)]);
    await rl('the network fails', 'Keller', ['throw']);
    await rl('not a text', 5, []);

    // ── a sealed packet, a removal, a grant ──────────────────────────────────
    const se = (name: string, kind: unknown, r: Resp[]) =>
      add(`sealed: ${name}`, 'postSealedToNode', { spaceId: S, nodeId: N, enc: 'ZW5j', sessionToken: 'sess-1', kind }, r, () => sn.postSealedToNode(S, N, 'ZW5j', 'sess-1', kind as never));
    await se('wishes by default', undefined, [ok({ ok: true })]);
    await se('wishes', 'wishes', [ok({ ok: true })]);
    await se('the house page', 'site', [ok({ ok: true })]);
    await se('another kind is wishes', 'chat', [ok({ ok: true })]);
    await se('refused', 'site', [ok({ error: 'not_founder' }, 403)]);
    await se('the network fails', undefined, ['throw']);
    const rv = (name: string, nodeId: string, r: Resp[]) =>
      add(`revoke: ${name}`, 'revokeSpaceNode', { nodeId, revokedBy: ME }, r, () => sn.revokeSpaceNode(nodeId, ME, signingKey));
    await rv('a node', N, [ok({ ok: true })]);
    await rv('an id to escape', 'node-a/b?c', [ok({ ok: true })]);
    await rv('refused', N, [ok({ error: 'not_space_admin' }, 403)]);
    await rv('the network fails', N, ['throw']);
    const grant = { v: 1, space_id: S, node_id: N, founder_id: ME, issued_at: FIXED_NOW - 1000, active: true, node_key_jwk: { kty: 'EC', crv: 'P-256', x: node.publicKeyJwk.x, y: node.publicKeyJwk.y }, account_signature: 'c2ln' };
    const gp = (name: string, gr: unknown, r: Resp[]) =>
      add(`grant post: ${name}`, 'postNodeGrant', { grant: gr, grantedBy: ME }, r, () => sn.postNodeGrant(gr as never, ME, signingKey));
    await gp('a grant', grant, [ok({ ok: true })]);
    await gp('a withdrawal', { ...grant, active: false }, [ok({ ok: true })]);
    await gp('the server holds a newer one', grant, [ok({ error: 'stale_grant' }, 409)]);
    await gp('another error', grant, [ok({ error: 'invalid_grant' }, 400)]);
    await gp('no JSON', grant, [ok('<html>', 502)]);
    await gp('the network fails', grant, ['throw']);
    await gp('active as text', { ...grant, active: 'ja' }, [ok({ ok: true })]);

    // ── online ───────────────────────────────────────────────────────────────
    for (const [label, n] of [
      ['active and online', row()], ['active and offline', row({ is_online: false })], ['active, the server said nothing', row({ is_online: undefined })],
      ['active, online null', row({ is_online: null })], ['removed but online', row({ status: 'revoked' })], ['online as text', row({ is_online: 'yes' })],
      ['null', null],
    ] as Array<[string, unknown]>) {
      await add(`online: ${label}`, 'isNodeOnline', { node: n }, [], () => sn.isNodeOnline(n as never));
    }

    // ── pairing ──────────────────────────────────────────────────────────────
    const FIRST = 'QW3RTY';
    const half = await nestKeyHalf(node.publicKeyJwk, FIRST);
    const otherHalf = await nestKeyHalf(other.publicKeyJwk, FIRST);
    const rendezvous = async (info: unknown, jwk: JsonWebKey = node.publicKeyJwk, deviceId = NODE_ID): Promise<Resp> => ok({
      payload: Buffer.from(JSON.stringify({ v: 'node1', deviceId, publicKeyJwk: jwk })).toString('base64'),
      sealed: info === undefined ? null : await encryptStringWithCode(FIRST, JSON.stringify(info)),
    });
    const info = { kind: 'house-node', token: 'tok-pair', node_kind: 'main', name: 'Keller', host: 'nas.local', os: 'Linux', ts: '2026-10-21T12:00:00.000Z' };
    // As JSON text: the file sorts the keys of its own objects, and the answer keeps the rendezvous' order.
    const opened = (i: unknown, jwk: JsonWebKey = node.publicKeyJwk, deviceId = NODE_ID) => JSON.stringify({ deviceId, publicKeyJwk: jwk, info: i ?? {} });
    const rd = async (name: string, raw: unknown, r: Resp[], extra: Record<string, unknown>) =>
      add(`redeem: ${name}`, 'redeemNodePairCode', { raw }, r, () => np.redeemNodePairCode(raw as never), extra);
    const good = `${FIRST}${half}`;
    await rd('a node\'s code', good, [await rendezvous(info)], { opened: opened(info), half });
    await rd('typed in lower case with dashes', `${FIRST.toLowerCase()}-${half.toLowerCase().slice(0, 3)} ${half.toLowerCase().slice(3)}`, [await rendezvous(info)], { opened: opened(info), half });
    await rd('a traffic node, no host', good, [await rendezvous({ ...info, node_kind: 'traffic', host: undefined, os: '' })], { opened: opened({ ...info, node_kind: 'traffic', host: undefined, os: '' }), half });
    await rd('another node kind is main', good, [await rendezvous({ ...info, node_kind: 'big' })], { opened: opened({ ...info, node_kind: 'big' }), half });
    await rd('a name as a number', good, [await rendezvous({ ...info, name: 5 })], { opened: opened({ ...info, name: 5 }), half });
    await rd('the half of another key', `${FIRST}${otherHalf}`, [await rendezvous(info)], { opened: opened(info), half });
    await rd('the key swapped behind the code', good, [await rendezvous(info, other.publicKeyJwk, await deriveDeviceIdFromJwk(other.publicKeyJwk))], { opened: opened(info, other.publicKeyJwk, await deriveDeviceIdFromJwk(other.publicKeyJwk)), half: otherHalf });
    await rd('a Nest\'s code, not a node\'s', good, [await rendezvous({ ...info, kind: 'nest' })], { opened: opened({ ...info, kind: 'nest' }), half });
    await rd('no token', good, [await rendezvous({ ...info, token: '' })], { opened: opened({ ...info, token: '' }), half });
    await rd('no info block', good, [await rendezvous(undefined)], { opened: opened(undefined), half });
    await rd('six characters', FIRST, [], {});
    await rd('thirteen characters', `${good}A`, [], {});
    await rd('letters outside the alphabet only', 'ÄÖÜ-!!-1100', [], {});
    await rd('an ß counts as SS', `${FIRST}${half.slice(0, 4)}ß`, [await rendezvous(info)], { opened: opened(info), half });
    await rd('unknown at the server', good, [ok({ error: 'not_found' }, 404)], {});
    await rd('the network fails', good, ['throw'], {});
    await rd('not a text', 5, [], {});

    const an = (name: string, target: Record<string, unknown>, codeA: string, spaceId: string) =>
      add(`anchor: ${name}`, 'sendNodePairAnchor', { codeA, spaceId }, [], () => np.sendNodePairAnchor(target as never, codeA, spaceId), { displayName: JSON.parse(ls.getItem('aregoland_identity')!).displayName });
    const target = { deviceId: NODE_ID, publicKeyJwk: node.publicKeyJwk, token: 'tok-pair', nodeKind: 'main' };
    await an('the house to the node', target, 'A7K2', S);
    await an('a code with quotes', target, 'a"b', 'Haus "ü"');
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk, keyType: 'jwk', displayName: '', createdAt: '2026-01-01T00:00:00.000Z' }));
    await an('without a name', target, 'A7K2', S);

    const k = node.publicKeyJwk;
    for (const [label, n, jwk] of [
      ['its key', row(), k], ['another key', row(), other.publicKeyJwk], ['the key with extra members', row({ public_key: JSON.stringify({ ...k, ext: true }) }), k],
      ['no x', row({ public_key: JSON.stringify({ y: k.y }) }), { y: k.y }], ['unreadable', row({ public_key: '{x' }), k], ['null', row({ public_key: 'null' }), k],
      ['as an object', row({ public_key: { x: k.x, y: k.y } }), k], ['as a number', row({ public_key: 5 }), k], ['no row', null, k], ['no key', row(), null],
      ['only x the same', row({ public_key: JSON.stringify({ x: k.x, y: 'other' }) }), k],
    ] as Array<[string, unknown, unknown]>) {
      await add(`has key: ${label}`, 'nodeHasKey', { node: n, publicKeyJwk: jwk }, [], () => np.nodeHasKey(n as never, jwk as never));
    }
    const wt = (name: string, lists: unknown[], jwk: JsonWebKey = k) =>
      add(`wait: ${name}`, 'waitForPairedNode', { lists, publicKeyJwk: jwk }, [], () => {
        const left = [...lists];
        return np.waitForPairedNode(async () => (left.length ? left.shift() : null) as never, jwk, { timeoutMs: 60_000, everyMs: 0 });
      });
    await wt('it stands in the list', [[row({ id: 'node-x', public_key: JSON.stringify(other.publicKeyJwk) }), row()]]);
    await wt('after an unread list and one without it', [null, [row({ status: 'revoked' })], [row()]]);
    await wt('the first active one with the key', [[row({ id: 'node-first' }), row({ id: 'node-second' })]]);

    return {
      note: 'Card 6 house node, slice b (4017c): every case is one web function of space-nodes.ts or node-pairing.ts with its arguments (args, each JSON text), the moment it ran (now), what the server answered (responses), what the call sent (requests: url, method, headers, body), the strings it signed (signed) and its answer (ret, JSON text or "throws <name>"). Pairing cases add the rendezvous the Nest answered (opened, JSON text), the half the node\'s key gives (half) and the anchor\'s plaintext (sealedText).',
      people: { me: { id: ME, publicJwk: me.publicKeyJwk }, node: { id: NODE_ID, publicJwk: node.publicKeyJwk } },
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    g.WebSocket = realWs;
    win.location = realLocation;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    Object.defineProperty(subtle, 'encrypt', { configurable: true, writable: true, value: envEncrypt });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-node-list: no case where ${what}`);
  };
  any('a claim waited for the node', (c) => c.fn === 'claimSpaceNode' && c.ret === '{"ok":true}');
  any('a list was read', (c) => c.fn === 'readSpaceNodes' && (c.ret ?? 'null').startsWith('['));
  any('a list was not read', (c) => c.fn === 'readSpaceNodes' && c.ret === 'null');
  any('a node was named', (c) => c.fn === 'relabelSpaceNode' && (c.ret ?? '').includes('"ok":true'));
  any('a Code S held', (c) => c.fn === 'redeemNodePairCode' && (c.ret ?? '').includes('"kind":"ok"'));
  any('a Code S was a mismatch', (c) => c.fn === 'redeemNodePairCode' && (c.ret ?? '').includes('"kind":"mismatch"'));
  if (cases.length < 95) problems.push(`house-node-list: only ${cases.length} cases`);
  return problems;
}
