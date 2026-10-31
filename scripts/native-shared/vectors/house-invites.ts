/**
 * House invite call vectors (N2, 4009r; card 6 part 2d-2b „house API,
 * invites"): the invite code's server calls — what a code seals (the house,
 * the founder's name, the inviter's key), the redeemer learning that key, the
 * code registered with one signature for the collision loop, the code looked
 * up with this run's session token, the signed string of a new code, the code
 * withdrawn, and the heartbeat that keeps the own codes alive — written by
 * the web app's own functions in `spaces-api.ts`.
 *
 * The frame is `house-joins.json`'s: each case is one web function with its
 * arguments as JSON text, the moment it ran, the server's answers in order
 * (`null` = `fetch` threw), the strings signed, the requests sent, the answer
 * `ret`; for `learnFounderKeyFromInvite`, `selfCerts` = whether the key is
 * the founder id's ([id, the key as sorted JSON, answer]).
 *
 * Since 4009r these functions are adapters over the core
 * (`core/src/cards/house/server/invites.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_invites.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const STORES: string[] = [];
const RESET = [
  ...STORES,
  'aregoland_learned_identity_keys',
  'aregoland_space_deaths',
  'aregoland_local_signal_bundle',
  'aregoland_al_id',
];

type Answer = { status: number; text: string } | null;
interface Captured { method: string; path: string; headers: Array<[string, string]>; body: string }

/** JSON with every object's members sorted (the wire's JSON values, 3642l). */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
  }
  return v;
}
const sortedText = (t: string) => {
  try { return JSON.stringify(sorted(JSON.parse(t))); } catch { return t; }
};

function headersOf(h: HeadersInit | undefined): Array<[string, string]> {
  const raw: Array<[string, string]> = !h ? [] : h instanceof Headers ? [...h.entries()]
    : Array.isArray(h) ? h.map(([k, v]) => [k, v]) : Object.entries(h).map(([k, v]) => [k, String(v)]);
  return raw.map(([k, v]) => [k.toLowerCase(), k.toLowerCase() === 'x-aregoland-pubkey' ? sortedText(v) : v]);
}

const relative = (url: string) => url.replace(/^[a-z]+:\/\/[^/]+/i, '');
/** The house's node list (`readSpaceNodes`) is web glue: answered here, never recorded. */
const isNodeList = (path: string) => path.startsWith('/space-nodes');
/** The node list's own proof (`readSpaceNodes`), web glue like the list. */
const isNodeProof = (canonical: string) => canonical.startsWith('list-nodes|');
const ok = (body: unknown, status = 200): Answer => ({ status, text: JSON.stringify(body) });
const bad = (status: number, body?: unknown): Answer => ({ status, text: body === undefined ? '' : JSON.stringify(body) });
const raw = (status: number, text: string): Answer => ({ status, text });

/** Every `enc:pw1:` string anywhere in a JSON value. */
function blobsIn(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') { if (v.startsWith('enc:pw1:')) out.push(v); }
  else if (Array.isArray(v)) v.forEach((x) => blobsIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => blobsIn(x, out));
  return out;
}

export async function build() {
  const env = installEnv('house-invites-4009');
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
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu' } });
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const { saveAlId } = await import('../../../src/app/auth/identity');
    const api = await import('../../../src/app/lib/spaces-api');
    const learned = await import('../../../src/app/lib/learned-identity-keys');
    const xo = await import('../../../src/app/lib/cross-owner-crypto');
    const ls = globalThis.localStorage;

    const me = p256FromScalar(pattern(32, 150));
    const founder = p256FromScalar(pattern(32, 151));
    const stranger = p256FromScalar(pattern(32, 152));
    const ME = await deriveDeviceIdFromJwk(me.publicJwk);
    const FOUNDER = await deriveDeviceIdFromJwk(founder.publicJwk);
    const STRANGER = await deriveDeviceIdFromJwk(stranger.publicJwk);
    const privOf: Record<string, JsonWebKey> = { [ME]: me.privateJwk, [FOUNDER]: founder.privateJwk, [STRANGER]: stranger.privateJwk };
    const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateJwk }, publicKeyJwk: me.publicJwk };
    const founderAuth = { signingKey: { keyType: 'jwk', privateKeyJwk: founder.privateJwk }, publicKeyJwk: founder.publicJwk };
    const identityOf = (id: string, k: typeof me) => JSON.stringify({ deviceId: id, displayName: 'Vektor', privateKeyJwk: k.privateJwk, publicKeyJwk: k.publicJwk, createdAt: '2026-10-21T12:00:00.000Z' });
    const TOKEN = 'c5e1f0a2'.repeat(8);
    const S = 'space-4009-b';
    const S2 = 'space 4009/ü?&';
    const AL = 'AL-P-4009B';

    const cases: Array<Record<string, unknown>> = [];
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    /** One web function under scripted answers. `args` are recorded as given (JSON text). */
    const add = async (
      name: string, op: string, args: Record<string, unknown>, answers: Answer[],
      run: () => Promise<unknown> | unknown,
      o: {
        at?: number; token?: string | null; dead?: string[]; seed?: Record<string, string>;
        learn?: Array<[string, JsonWebKey]>; alId?: string | null; as?: 'me' | 'founder'; bundle?: boolean;
      } = {},
    ) => {
      for (const k of RESET) ls.removeItem(k);
      ls.setItem('aregoland_identity', o.as === 'founder' ? identityOf(FOUNDER, founder) : identityOf(ME, me));
      if (o.alId) saveAlId(o.alId);
      for (const [id, jwk] of o.learn ?? []) await learned.learnIdentityKeyFromPresence(id, jwk);
      for (const [k, v] of Object.entries(o.seed ?? {})) ls.setItem(k, v);
      if (o.dead) ls.setItem('aregoland_space_deaths', JSON.stringify(Object.fromEntries(o.dead.map((d) => [d, { at: '2026-10-01T00:00:00.000Z' }]))));
      const owner = o.as === 'founder' ? FOUNDER : ME;
      if (o.bundle) ls.setItem('aregoland_local_signal_bundle', JSON.stringify({ v: 1, deviceId: owner, registrationId: 4009, identityKey: 'aWs=', signedPreKey: { keyId: 1, publicKey: 'c3A=', signature: 'c2lnCg==' }, preKeys: [{ keyId: 7, publicKey: 'cGs=' }] }));
      setSessionToken(o.token === undefined ? TOKEN : o.token);
      clock = o.at ?? FIXED_NOW;
      const requests: Captured[] = [];
      const signed: Array<[string, string]> = [];
      let n = 0;
      let nodeAsk = false;
      g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        const path = relative(String(input));
        if (isNodeList(path)) { nodeAsk = true; return new Response(JSON.stringify({ nodes: [] }), { status: 200 }); }
        requests.push({
          method: (init.method ?? 'GET').toUpperCase(),
          path,
          headers: headersOf(init.headers),
          body: typeof init.body === 'string' ? sortedText(init.body) : '',
        });
        const a = answers[n++];
        if (a === undefined) throw new Error(`house-invites vectors: ${name} sent more than scripted`);
        if (a === null) throw new TypeError('Failed to fetch');
        return new Response(a.status === 204 ? null : a.text, { status: a.status, headers: { 'Content-Type': 'application/json' } });
      };
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          const text = new TextDecoder().decode(bytes);
          if (!isNodeProof(text)) signed.push([text, Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      g.fetch = realFetch;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      if (n !== answers.length) throw new Error(`house-invites vectors: ${name} used ${n} of ${answers.length} answers`);
      // What was sealed for whom: every blob a request (or a seal's answer) carries, opened with the test keys.
      const sealed: Array<[string, string, string]> = [];
      // The answer only where it IS the seal (`buildJoinSealed`); a list hands its rows' blobs back unopened.
      const carried: unknown[] = [op === 'buildJoinSealed' && ret && !ret.startsWith('throws ') ? JSON.parse(ret) : null];
      for (const r of requests) {
        try { carried.push(JSON.parse(r.body)); } catch { /* no JSON body */ }
      }
      for (const body of carried) {
        for (const blob of blobsIn(body)) {
          let hit = false;
          for (const [id, priv] of Object.entries(privOf)) {
            try { sealed.push([id, await xo.decryptStringFromSender(priv, id, blob), blob]); hit = true; break; } catch { /* not this recipient */ }
          }
          if (!hit) throw new Error(`house-invites vectors: ${name} sealed a blob no test key opens`);
        }
      }
      // A list's rows: whether each key is its row's id, and what the founder's key opens.
      const selfCerts: Array<[string, string, boolean]> = [];
      const opened: Array<[string, string | null]> = [];
      if (op === 'learnFounderKeyFromInvite') {
        const rowsIn = [{ user_id: args.founderId, user_public_key_jwk: args.founderKey }];
        for (const r of rowsIn as Array<Record<string, unknown>>) {
          const jwk = r?.user_public_key_jwk;
          if (typeof r?.user_id === 'string' && r.user_id && jwk && typeof jwk === 'object') {
            selfCerts.push([r.user_id, JSON.stringify(sorted(jwk)), (await deriveDeviceIdFromJwk(jwk as JsonWebKey).catch(() => '')) === r.user_id]);
          }
          if (typeof r?.sealed === 'string' && r.sealed) {
            let text: string | null;
            try { text = await xo.decryptStringFromSender(founder.privateJwk, FOUNDER, r.sealed); } catch { text = null; }
            opened.push([r.sealed, text]);
          }
        }
      }
      const stores: Record<string, string | null> = {};
      for (const k of STORES) stores[k] = ls.getItem(k);
      cases.push({
        name, op, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])),
        at: clock, token: o.token === undefined ? TOKEN : o.token, dead: o.dead ?? [], seed: o.seed ?? {},
        as: owner, alId: o.alId ?? null, bundle: !!o.bundle, nodeAsk,
        learned: (o.learn ?? []).map(([id]) => id), opened, selfCerts,
        answers, signed, sealed, requests, ret, stores,
      });
    };

    // ── what a code seals, and the redeemer learning the inviter's key ──────
    for (const [label, a] of [
      ['name, founder and key', ['Haus', 'Gründerin', founder.publicJwk]],
      ['no key', ['Haus', 'Gründerin', null]],
      ['key undefined', ['Haus', '', undefined]],
      ['odd names', ['Haus "1" ü\n', 'A\u2028B', me.publicJwk]],
    ] as Array<[string, [string, string, JsonWebKey | null | undefined]]>) {
      await add(`sealed content: ${label}`, 'inviteSealedContent', { spaceName: a[0], founderName: a[1], founderKey: a[2] }, [], () => api.inviteSealedContent(a[0], a[1], a[2]));
    }
    for (const [label, id, key] of [
      ['its own key', FOUNDER, founder.publicJwk],
      ['another key', FOUNDER, me.publicJwk],
      ['no id', '', founder.publicJwk],
      ['id not a string', 7, founder.publicJwk],
      ['key missing', FOUNDER, undefined],
      ['key an array', FOUNDER, [founder.publicJwk]],
      ['key a string', FOUNDER, 'jwk'],
      ['key incomplete', FOUNDER, { kty: 'EC' }],
    ] as Array<[string, unknown, unknown]>) {
      await add(`learn key: ${label}`, 'learnFounderKeyFromInvite', { founderId: id, founderKey: key }, [], () => api.learnFounderKeyFromInvite(id, key));
    }

    // ── the code registered ──────────────────────────────────────────────────
    const code = { spaceId: S, founderId: ME, role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z', singleUse: false, code: 'ABCD23', sealed: 'enc:sc1:xyz', joinIdentity: 'displayName' };
    const signed = { signature: 'c2lnbmF0dXJl', timestamp: FIXED_NOW - 5000 };
    const post = (d: Record<string, unknown>) => () => api.postInviteCode(d as never, auth as never, signed);
    await add('post: ok with the server\'s code', 'postInviteCode', { data: code, signed }, [ok({ code: 'EFGH45' })], post(code));
    await add('post: ok without a code', 'postInviteCode', { data: code, signed }, [ok({ ok: true })], post(code));
    await add('post: ok, code not a string', 'postInviteCode', { data: code, signed }, [ok({ code: 7 })], post(code));
    await add('post: ok, not json', 'postInviteCode', { data: code, signed }, [raw(200, 'ok')], post(code));
    await add('post: an admin\'s code for the founder', 'postInviteCode', { data: { ...code, addresseeId: FOUNDER, role: 'admin', expiresAt: null, singleUse: true } , signed }, [ok({ code: 'QRABC' })], post({ ...code, addresseeId: FOUNDER, role: 'admin', expiresAt: null, singleUse: true }));
    await add('post: taken', 'postInviteCode', { data: code, signed }, [bad(409, { error: 'code_taken' })], post(code));
    await add('post: qr only', 'postInviteCode', { data: code, signed }, [bad(403, { error: 'qr_only' })], post(code));
    await add('post: error not a string', 'postInviteCode', { data: code, signed }, [bad(400, { error: 5 })], post(code));
    await add('post: no body', 'postInviteCode', { data: code, signed }, [bad(500)], post(code));
    await add('post: null body', 'postInviteCode', { data: code, signed }, [raw(403, 'null')], post(code));
    await add('post: offline', 'postInviteCode', { data: code, signed }, [null], post(code));

    // ── the code looked up, the signed string, the code withdrawn ───────────
    const look = (c: string, t: string | null) => () => api.fetchInviteByCode(c, t);
    await add('lookup: found', 'fetchInviteByCode', { code: 'ABCD23', token: TOKEN }, [ok({ spaceId: S, sealed: 'enc:sc1:x', founderId: FOUNDER })], look('ABCD23', TOKEN));
    await add('lookup: unknown', 'fetchInviteByCode', { code: 'ABCD23', token: TOKEN }, [bad(404, { error: 'not_found' })], look('ABCD23', TOKEN));
    await add('lookup: banned', 'fetchInviteByCode', { code: 'ABCD23', token: TOKEN }, [bad(403, { error: 'space_banned', banned_until: null })], look('ABCD23', TOKEN));
    await add('lookup: not json', 'fetchInviteByCode', { code: 'ABCD23', token: TOKEN }, [raw(200, '<html>')], look('ABCD23', TOKEN));
    await add('lookup: no token', 'fetchInviteByCode', { code: 'ABCD23', token: null }, [bad(404)], look('ABCD23', null));
    await add('lookup: odd code', 'fetchInviteByCode', { code: 'a/b?c d', token: TOKEN }, [bad(404)], look('a/b?c d', TOKEN));
    await add('lookup: offline', 'fetchInviteByCode', { code: 'ABCD23', token: TOKEN }, [null], look('ABCD23', TOKEN));
    for (const [sp, f, ts] of [[S, ME, FIXED_NOW], [S2, FOUNDER, 0], ['', '', 1.5]] as Array<[string, string, number]>) {
      await add(`canonical: ${sp || 'empty'}`, 'inviteCreateCanonical', { spaceId: sp, founderId: f, timestamp: ts }, [], () => api.inviteCreateCanonical(sp, f, ts));
    }
    for (const [label, c, a] of [['ok', 'ABCD23', ok({ ok: true })], ['refused', 'ABCD23', bad(403)], ['offline', 'ABCD23', null], ['lower case', 'abcd23', ok({})], ['odd code', 'a/b?c', ok({})]] as Array<[string, string, Answer]>) {
      await add(`revoke: ${label}`, 'revokeInviteCode', { code: c, founderId: ME }, [a], () => api.revokeInviteCode(c, ME, auth as never));
    }

    // ── the heartbeat of the own codes ───────────────────────────────────────
    for (const [label, a] of [
      ['ok', ok({ ok: true, count: 2 })],
      ['below the level', bad(403, { error: 'fsk_zu_niedrig' })],
      ['other refusal', bad(403, { error: 'nope' })],
      ['403 no body', bad(403)],
      ['403 null', raw(403, 'null')],
      ['401', bad(401, { error: 'fsk_zu_niedrig' })],
      ['500', bad(500)],
      ['offline', null],
    ] as Array<[string, Answer]>) {
      await add(`heartbeat: ${label}`, 'sendInviteHeartbeat', { founderId: ME }, [a], () => api.sendInviteHeartbeat(ME, auth as never));
    }

    // ── 4007ag: the house's current join requirement on its open codes ──────
    for (const [label, join, a] of [
      ['none', 'none', ok({ ok: true })],
      ['display name', 'displayName', ok({ ok: true })],
      ['full name', 'fullName', ok({ ok: true })],
      ['not the founder', 'none', bad(403, { error: 'not_founder' })],
      ['offline', 'none', null],
      // An unknown form is not sent at all — no answer is used.
      ['unknown form', 'everything', undefined],
      ['empty', '', undefined],
    ] as Array<[string, string, Answer | undefined]>) {
      await add(`join identity: ${label}`, 'setInviteJoinIdentity', { spaceId: S, joinIdentity: join, founderId: ME }, a === undefined ? [] : [a], () => api.setInviteJoinIdentity(S, join, ME, auth as never));
    }

    for (const k of RESET) ls.removeItem(k);
    return {
      note: 'Card 6 house invite calls (4009r): every case is one web function of spaces-api.ts with its arguments as JSON text (absent = undefined), the moment it ran (at), the session token it read, the server answers in order (null = fetch threw), the strings it signed with their signatures, what it sealed for whom (recipient, plaintext, blob), the requests it sent (path relative to the server base; body and JSON headers as sorted JSON), its answer ret (JSON text) and the two stores after (text or null). as = the device the call ran on, alId = its stored AL-ID, bundle = whether its own signal bundle mirror was laid, learned = the identity keys it had learned, opened = what the founder\'s opening key made of each blob (null = did not open), selfCerts = whether a key in an answer is its user_id\'s, seed = the stores before.',
      me: { id: ME, publicJwk: me.publicJwk },
      founder: { id: FOUNDER, publicJwk: founder.publicJwk },
      stranger: { id: STRANGER, publicJwk: stranger.publicJwk },
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 40) problems.push('house-invites: fewer cases than written');
  for (const c of doc.cases) {
    const reqs = c.requests as unknown[];
    const answers = c.answers as unknown[];
    if (reqs.length !== answers.length) problems.push(`house-invites: ${c.name}: ${reqs.length} requests for ${answers.length} answers`);
  }
  return problems;
}
