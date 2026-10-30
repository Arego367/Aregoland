/**
 * House join call vectors (N2, 4009b; card 6 part 2d-2 „house API, joins"):
 * the house's join requests — what a request seals for the founder, the
 * request with its refusals, the founder's list with the names opened and the
 * keys learned, the founder's answer, this device's own requests and their
 * answers waiting at the house, the acknowledgement, the reconcile of the
 * own request marks, the marks themselves and the held answers of a child —
 * written by the web app's own functions in `spaces-api.ts`.
 *
 * Each case is one web function with its arguments as JSON text (`args`,
 * absent = `undefined`), the moment it ran (`at`), the server's answers in
 * order (`answers`: `{status, text}`, or `null` = `fetch` threw), and what
 * came out: the strings signed with their signatures (`signed`), what was
 * sealed for whom (`sealed`: recipient, the plaintext, the blob — the writer
 * opens every blob a request, or `buildJoinSealed`'s answer, carries with
 * the test keys), the requests sent
 * (`requests`, as in `house-server.json`), the answer `ret` (JSON text) and
 * the two stores the core keeps afterwards (`stores`). `seed` = the stores
 * before; `learned` = the identity keys this device had learned before the
 * call; for a founder's list, `opened` = what the founder's opening key made
 * of each row's blob ([blob, plaintext], `null` = it did not open) and
 * `selfCerts` = whether a row's key is its `user_id`'s ([user_id, the key as
 * sorted JSON, answer]).
 *
 * The house's node copy of a request (`sealJoinForHouseNodes`, 3510eo) and
 * its node list stay web glue: no node is listed here, so every request
 * carries none.
 *
 * Since 4009b these functions are adapters over the core
 * (`core/src/cards/house/server/joins.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_joins.rs`). Signatures and blobs come from the
 * writer's deterministic randomness (`env.ts`): verify and open them, do not
 * expect to reproduce them.
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const STORES = [
  'aregoland_pending_join_requests',
  'aregoland_held_join_responses',
];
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
  const env = installEnv('house-joins-4009');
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
        if (a === undefined) throw new Error(`house-joins vectors: ${name} sent more than scripted`);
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
      if (n !== answers.length) throw new Error(`house-joins vectors: ${name} used ${n} of ${answers.length} answers`);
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
          if (!hit) throw new Error(`house-joins vectors: ${name} sealed a blob no test key opens`);
        }
      }
      // A list's rows: whether each key is its row's id, and what the founder's key opens.
      const selfCerts: Array<[string, string, boolean]> = [];
      const opened: Array<[string, string | null]> = [];
      if (op === 'fetchJoinRequests') {
        let rowsIn: unknown[] = [];
        try { rowsIn = (JSON.parse(answers[0]?.text ?? 'null')?.requests ?? []) as unknown[]; } catch { /* no list */ }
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

    // ── what a request seals, and the role it is taken in ───────────────────
    for (const [label, row] of [['admin', { invite_role: 'admin' }], ['guest', { invite_role: 'guest' }], ['none', {}], ['odd', { invite_role: 7 }], ['case', { invite_role: 'Admin' }]] as const) {
      await add(`role: ${label}`, 'joinRequestRole', { row }, [], () => api.joinRequestRole(row as never));
    }
    const contents: Array<[string, Record<string, unknown>, string | null]> = [
      ['name and al-id', { user_name: 'Mia', user_id: ME }, AL],
      ['name only', { user_name: 'Mia' }, null],
      ['no name, al-id', { user_name: '' }, AL],
      ['nothing', { user_name: '' }, null],
      ['name none', { user_name: 'Mia', name_kind: 'none' }, AL],
      ['full name eudi', { user_name: 'Mia Muster', name_kind: 'fullName', name_verification: 'eudi' }, null],
      ['kind none, no al-id', { user_name: 'Mia', name_kind: 'none' }, null],
      ['other identity', { user_name: 'Mia', user_id: STRANGER }, AL],
    ];
    for (const [label, data, al] of contents) {
      await add(`sealed content: ${label}`, 'joinSealedContent', { data }, [], () => api.joinSealedContent(data as never), { alId: al });
    }
    const sealCase = { user_name: 'Mia', gruender_id: FOUNDER, user_id: ME };
    await add('seal: founder key learned', 'buildJoinSealed', { data: sealCase }, [], () => api.buildJoinSealed(sealCase), { alId: AL, learn: [[FOUNDER, founder.publicJwk]] });
    await add('seal: founder key not learned', 'buildJoinSealed', { data: sealCase }, [], () => api.buildJoinSealed(sealCase), { alId: AL });
    await add('seal: nothing to seal', 'buildJoinSealed', { data: { user_name: '', gruender_id: FOUNDER } }, [], () => api.buildJoinSealed({ user_name: '', gruender_id: FOUNDER }), { learn: [[FOUNDER, founder.publicJwk]] });

    // ── the request ──────────────────────────────────────────────────────────
    const req = { user_id: ME, user_name: 'Mia', space_id: S, gruender_id: FOUNDER };
    const send = (d: Record<string, unknown>) => () => api.sendJoinRequest(d as never, auth as never);
    const key = { learn: [[FOUNDER, founder.publicJwk]] as Array<[string, JsonWebKey]>, alId: AL };
    await add('send: ok, sealed for the founder', 'sendJoinRequest', { data: req }, [ok({ ok: true })], send(req), key);
    await add('send: ok, nothing sealed (key unknown)', 'sendJoinRequest', { data: req }, [ok({ ok: true })], send(req), { alId: AL });
    await add('send: with invite code and full name', 'sendJoinRequest', { data: { ...req, name_kind: 'fullName', inviteCode: 'ABCD-1234' } }, [ok({})], send({ ...req, name_kind: 'fullName', inviteCode: 'ABCD-1234' }), key);
    await add('send: with own bundle', 'sendJoinRequest', { data: req }, [ok({})], send(req), { ...key, bundle: true });
    await add('send: no session token', 'sendJoinRequest', { data: req }, [ok({})], send(req), { ...key, token: null });
    await add('send: odd house id', 'sendJoinRequest', { data: { ...req, space_id: S2 } }, [ok({})], send({ ...req, space_id: S2 }), key);
    await add('send: closed house sends nothing', 'sendJoinRequest', { data: req }, [], send(req), { ...key, dead: [S] });
    const refusals: Array<[string, Answer]> = [
      ['banned with notice', bad(403, { error: 'space_banned', banned_until: '2026-12-01T00:00:00.000Z', objection_contact: '  hilfe@haus.de ' })],
      ['banned, no notice fields', bad(403, { error: 'space_banned' })],
      ['banned, bad date', bad(403, { error: 'space_banned', banned_until: 'morgen', objection_contact: '' })],
      ['needs guardian', bad(403, { error: 'join_needs_guardian' })],
      ['no guardian', bad(403, { error: 'join_no_guardian' })],
      ['needs guardian on 400', bad(400, { error: 'join_needs_guardian' })],
      ['level too low', bad(403, { error: 'fsk_zu_niedrig' })],
      ['403 no body', bad(403)],
      ['401', bad(401, { error: 'bad_signature' })],
      ['500', bad(500)],
      ['429 text', raw(429, 'slow down')],
      ['banned on 409', bad(409, { error: 'space_banned' })],
    ];
    for (const [label, a] of refusals) await add(`send: ${label}`, 'sendJoinRequest', { data: req }, [a], send(req), key);
    await add('send: offline', 'sendJoinRequest', { data: req }, [null], send(req), key);

    // ── the founder's list ───────────────────────────────────────────────────
    const blobFor = async (text: string) => xo.encryptStringForRecipient(FOUNDER, founder.publicJwk, text);
    const good = await blobFor(JSON.stringify({ displayName: 'Mia', name_kind: 'fullName', name_verification: 'eudi', al_id: '  AL-P-1  ' }));
    const plain = await blobFor(JSON.stringify({ displayName: '', name_kind: 'none', name_verification: 'x', al_id: 'A'.repeat(65) }));
    const notJson = await blobFor('kein json');
    const longOk = await blobFor(JSON.stringify({ al_id: 'B'.repeat(64), displayName: 7 }));
    const rows = [
      { id: 1, user_id: ME, user_name: '', space_id: S, gruender_id: FOUNDER, status: 'pending', erstellt_am: '2026-10-20 10:00:00', sealed: good, user_public_key_jwk: me.publicJwk, user_seal_cert: { at: 5, jwk: { kty: 'EC' }, sig: 'x' } },
      { id: 2, user_id: STRANGER, user_name: 'Alt', space_id: S, gruender_id: FOUNDER, status: 'answered', response_action: 'approve', erstellt_am: '2026-10-19 10:00:00', sealed: plain, user_public_key_jwk: me.publicJwk },
      { id: 3, user_id: STRANGER, user_name: '', space_id: S2, gruender_id: FOUNDER, status: 'pending', erstellt_am: '2026-10-18 10:00:00', sealed: notJson, user_public_key_jwk: stranger.publicJwk, invite_role: 'admin' },
      { id: 'node:n1:x', user_id: '', user_name: '', space_id: S, gruender_id: FOUNDER, status: 'pending', erstellt_am: '2026-10-18 10:00:00', sealed: 'enc:pw1:AAAA' },
      { id: 5, user_id: ME, user_name: 'Klar', space_id: S, gruender_id: FOUNDER, status: 'pending', erstellt_am: '2026-10-18 10:00:00', sealed: 'plaintext-name', user_public_key_jwk: 'nope' },
      { id: 6, user_id: ME, user_name: '', space_id: S, gruender_id: FOUNDER, status: 'pending', erstellt_am: '2026-10-18 10:00:00', sealed: longOk, user_public_key_jwk: [1] },
    ];
    const list = (opening?: JsonWebKey) => () => api.fetchJoinRequests(FOUNDER, founderAuth.signingKey as never, founder.publicJwk, opening);
    await add('list: names opened', 'fetchJoinRequests', { gruenderId: FOUNDER, opening: true }, [ok({ requests: rows })], list(founder.privateJwk), { as: 'founder' });
    await add('list: without opening key', 'fetchJoinRequests', { gruenderId: FOUNDER }, [ok({ requests: rows })], list(), { as: 'founder' });
    await add('list: keys that are their ids', 'fetchJoinRequests', { gruenderId: FOUNDER, opening: true }, [ok({ requests: rows.slice(2, 3) })], list(founder.privateJwk), { as: 'founder' });
    await add('list: none', 'fetchJoinRequests', { gruenderId: FOUNDER, opening: true }, [ok({ requests: [] })], list(founder.privateJwk), { as: 'founder' });
    await add('list: requests missing', 'fetchJoinRequests', { gruenderId: FOUNDER }, [ok({})], list(), { as: 'founder' });
    await add('list: refused', 'fetchJoinRequests', { gruenderId: FOUNDER }, [bad(403, { error: 'nope' })], list(), { as: 'founder' });
    await add('list: not json', 'fetchJoinRequests', { gruenderId: FOUNDER }, [raw(200, '<html>')], list(), { as: 'founder' });
    await add('list: offline', 'fetchJoinRequests', { gruenderId: FOUNDER }, [null], list(), { as: 'founder' });
    await add('list: odd founder id', 'fetchJoinRequests', { gruenderId: S2 }, [ok({ requests: [] })], () => api.fetchJoinRequests(S2, founderAuth.signingKey as never, founder.publicJwk), { as: 'founder' });

    // ── the founder's answer ─────────────────────────────────────────────────
    const answer = { user_id: ME, space_id: S, gruender_id: FOUNDER, action: 'approve' as const, space_name: 'Haus', space_template: 'verein', space_description: 'Ein Haus', gruender_name: 'Gründerin' };
    const respond = (d: Record<string, unknown>) => () => api.respondJoinRequest(d as never, founderAuth as never);
    await add('respond: approve, sealed for the requester', 'respondJoinRequest', { data: answer }, [ok({ ok: true })], respond(answer), { as: 'founder', learn: [[ME, me.publicJwk]] });
    await add('respond: approve, requester key unknown', 'respondJoinRequest', { data: answer }, [ok({})], respond(answer), { as: 'founder' });
    await add('respond: approve, names missing', 'respondJoinRequest', { data: { ...answer, space_name: undefined, gruender_name: undefined, space_description: undefined } }, [ok({})], respond({ ...answer, space_name: undefined, gruender_name: undefined, space_description: undefined }), { as: 'founder', learn: [[ME, me.publicJwk]] });
    await add('respond: reject', 'respondJoinRequest', { data: { ...answer, action: 'reject' } }, [ok({})], respond({ ...answer, action: 'reject' }), { as: 'founder', learn: [[ME, me.publicJwk]] });
    await add('respond: with own bundle', 'respondJoinRequest', { data: { ...answer, action: 'reject' } }, [ok({})], respond({ ...answer, action: 'reject' }), { as: 'founder', bundle: true });
    await add('respond: refused', 'respondJoinRequest', { data: answer }, [bad(403)], respond(answer), { as: 'founder' });
    await add('respond: offline', 'respondJoinRequest', { data: answer }, [null], respond(answer), { as: 'founder' });

    // ── this device's own requests and their answers ────────────────────────
    const own = () => api.fetchOwnJoinRequests(ME, auth.signingKey as never, me.publicJwk);
    const responses = [
      { space_id: S, action: 'approve', gruender_id: FOUNDER, sealed: 'enc:pw1:x', gruender_bundle: { any: 1 } },
      { space_id: S2, action: 'reject', gruender_id: FOUNDER },
      { space_id: '', action: 'approve', gruender_id: FOUNDER },
      { space_id: 'x', action: 'maybe', gruender_id: FOUNDER },
      { space_id: 'y', action: 'approve', gruender_id: 4 },
      { space_id: 'z', action: 'approve', gruender_id: FOUNDER, sealed: 9 },
      null, 'text',
      { space_id: 'n', action: 'reject', gruender_id: FOUNDER, sealed: null },
    ];
    await add('own: open and waiting answers', 'fetchOwnJoinRequests', { userId: ME }, [ok({ space_ids: [S, 7, 'other', null], responses })], own);
    await add('own: old server without responses', 'fetchOwnJoinRequests', { userId: ME }, [ok({ space_ids: [S] })], own);
    await add('own: responses not a list', 'fetchOwnJoinRequests', { userId: ME }, [ok({ space_ids: [], responses: { a: 1 } })], own);
    await add('own: space_ids missing', 'fetchOwnJoinRequests', { userId: ME }, [ok({ responses })], own);
    await add('own: refused', 'fetchOwnJoinRequests', { userId: ME }, [bad(401)], own);
    await add('own: null body', 'fetchOwnJoinRequests', { userId: ME }, [raw(200, 'null')], own);
    await add('own: offline', 'fetchOwnJoinRequests', { userId: ME }, [null], own);
    for (const [label, a] of [['ok', ok({ ok: true })], ['refused', bad(403)], ['offline', null]] as Array<[string, Answer]>) {
      await add(`ack: ${label}`, 'ackJoinResponse', { userId: ME, spaceId: S2 }, [a], () => api.ackJoinResponse(ME, S2, auth as never));
    }

    // ── the own request marks and their reconcile ───────────────────────────
    const PENDING = 'aregoland_pending_join_requests';
    const mark = (id: string, extra: Record<string, unknown> = {}) => ({ space_id: id, space_name: `Haus ${id}`, gruender_id: FOUNDER, sent_at: '2026-10-20T10:00:00.000Z', ...extra });
    const marks = JSON.stringify([mark('a'), mark('b', { closed_at: '2026-10-21T00:00:00.000Z' }), mark('c'), mark('d', { closed_at: '2026-10-21T00:00:00.000Z', join_name: 'Mia' })]);
    const rec = (only?: string[]) => () => api.reconcilePendingRequests(ME, auth.signingKey as never, me.publicJwk, only ? new Set(only) : undefined);
    await add('reconcile: open, closed, reopened', 'reconcilePendingRequests', { userId: ME }, [ok({ space_ids: ['a', 'b'], responses: [{ space_id: 'd', action: 'approve', gruender_id: FOUNDER }] })], rec(), { seed: { [PENDING]: marks } });
    await add('reconcile: only some houses', 'reconcilePendingRequests', { userId: ME, onlySpaceIds: ['a', 'c'] }, [ok({ space_ids: ['b'] })], rec(['a', 'c']), { seed: { [PENDING]: marks } });
    await add('reconcile: nothing changes', 'reconcilePendingRequests', { userId: ME }, [ok({ space_ids: ['a', 'c'], responses: [] })], rec(), { seed: { [PENDING]: JSON.stringify([mark('a'), mark('c')]) } });
    await add('reconcile: no marks asks nothing', 'reconcilePendingRequests', { userId: ME }, [], rec());
    await add('reconcile: server silent', 'reconcilePendingRequests', { userId: ME }, [null], rec(), { seed: { [PENDING]: marks } });
    await add('reconcile: marks not a list', 'reconcilePendingRequests', { userId: ME }, [], rec(), { seed: { [PENDING]: '{"a":1}' } });
    await add('reconcile: marks not json', 'reconcilePendingRequests', { userId: ME }, [], rec(), { seed: { [PENDING]: 'kaputt' } });
    await add('marks: load', 'loadPendingRequests', {}, [], () => api.loadPendingRequests(), { seed: { [PENDING]: marks } });
    await add('marks: load broken', 'loadPendingRequests', {}, [], () => api.loadPendingRequests(), { seed: { [PENDING]: 'null' } });
    await add('marks: save replaces the house', 'savePendingRequest', { req: mark('c', { join_name: 'Neu' }) }, [], () => api.savePendingRequest(mark('c', { join_name: 'Neu' }) as never), { seed: { [PENDING]: marks } });
    await add('marks: save first', 'savePendingRequest', { req: mark(S2) }, [], () => api.savePendingRequest(mark(S2) as never));
    await add('marks: remove', 'removePendingRequest', { spaceId: 'b' }, [], () => api.removePendingRequest('b'), { seed: { [PENDING]: marks } });
    await add('marks: remove from nothing', 'removePendingRequest', { spaceId: 'b' }, [], () => api.removePendingRequest('b'));

    // ── a child's held answers ───────────────────────────────────────────────
    const HELD = 'aregoland_held_join_responses';
    const DAY = 24 * 60 * 60 * 1000;
    const held = (id: string, at: number, founderId: unknown = FOUNDER) => ({ space_id: id, held_at: at, msg: { type: 'space_join_response', space_id: id, gruender_id: founderId, action: 'approve' } });
    const heldList = JSON.stringify([held('a', FIXED_NOW - 31 * DAY), held('b', FIXED_NOW - DAY), held('c', FIXED_NOW - 2 * DAY, 7), { space_id: 'd', held_at: 'x', msg: {} }, null, held('e', FIXED_NOW - 30 * DAY)]);
    const msg = { type: 'space_join_response', space_id: 'b', gruender_id: FOUNDER, action: 'approve', sealed: 'enc:pw1:y' };
    await add('held: hold replaces the house', 'holdJoinResponse', { spaceId: 'b', msg }, [], () => api.holdJoinResponse('b', msg), { seed: { [HELD]: heldList } });
    await add('held: hold without id', 'holdJoinResponse', { spaceId: '', msg }, [], () => api.holdJoinResponse('', msg), { seed: { [HELD]: heldList } });
    const many = JSON.stringify(Array.from({ length: 8 }, (_, i) => held(`h${i}`, FIXED_NOW - i * 1000)));
    await add('held: the cap keeps the newest eight', 'holdJoinResponse', { spaceId: 'new', msg }, [], () => api.holdJoinResponse('new', msg), { seed: { [HELD]: many } });
    for (const id of ['b', 'c', 'a', 'zz']) {
      await add(`held: peek ${id}`, 'peekHeldJoinResponseFounder', { spaceId: id }, [], () => api.peekHeldJoinResponseFounder(id), { seed: { [HELD]: heldList } });
      await add(`held: take ${id}`, 'takeHeldJoinResponse', { spaceId: id }, [], () => api.takeHeldJoinResponse(id), { seed: { [HELD]: heldList } });
    }
    await add('held: take the last empties the store', 'takeHeldJoinResponse', { spaceId: 'b' }, [], () => api.takeHeldJoinResponse('b'), { seed: { [HELD]: JSON.stringify([held('b', FIXED_NOW)]) } });
    await add('held: broken store', 'takeHeldJoinResponse', { spaceId: 'b' }, [], () => api.takeHeldJoinResponse('b'), { seed: { [HELD]: '{"x":1}' } });

    for (const k of RESET) ls.removeItem(k);
    return {
      note: 'Card 6 house join calls (4009b): every case is one web function of spaces-api.ts with its arguments as JSON text (absent = undefined), the moment it ran (at), the session token it read, the server answers in order (null = fetch threw), the strings it signed with their signatures, what it sealed for whom (recipient, plaintext, blob), the requests it sent (path relative to the server base; body and JSON headers as sorted JSON), its answer ret (JSON text) and the two stores after (text or null). as = the device the call ran on, alId = its stored AL-ID, bundle = whether its own signal bundle mirror was laid, learned = the identity keys it had learned, opened = what the founder\'s opening key made of each blob (null = did not open), selfCerts = whether a key in an answer is its user_id\'s, seed = the stores before.',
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 80) problems.push('house-joins: fewer cases than written');
  for (const c of doc.cases) {
    const reqs = c.requests as unknown[];
    const answers = c.answers as unknown[];
    if (reqs.length !== answers.length) problems.push(`house-joins: ${c.name}: ${reqs.length} requests for ${answers.length} answers`);
  }
  return problems;
}
