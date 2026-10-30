/**
 * House server call vectors (N2, 4009a; card 6 part 2d-1 „house API"): the
 * house's own calls to the signaling server — the directory entry and its
 * heartbeat, the purge, the search and its tags, the founder-gone mirror, the
 * house subscription (anchor, read, pay, auto-renew), the FSK heartbeat,
 * status and level set, the founder hand-over (read, request, continue,
 * withdraw, accept) — written by the web app's own functions in
 * `spaces-api.ts`.
 *
 * Each case is one web function with its arguments as JSON text (`args`,
 * absent = `undefined`), the moment it ran (`at`), the server's answers in
 * order (`answers`: `{status, text}`, or `null` = `fetch` threw), and what
 * came out: the strings signed with their signatures (`signed`), the requests
 * sent (`requests`: method, path relative to the server base, headers, body —
 * the body and every JSON header as sorted JSON, the server parses them and
 * key order is not on the wire contract, 3642l), the answer `ret` (JSON text)
 * and the stores the call touched afterwards (`stores`, text or `null`).
 * `dead` names the houses the death book holds.
 *
 * Since 4009a these functions are adapters over the core
 * (`core/src/cards/house/server/`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_server.rs`). The ECDSA signatures come from the
 * writer's deterministic nonce (`env.ts`): verify them, do not expect to
 * reproduce them.
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const STORES = [
  'aregoland_space_heartbeats',
  'aregoland_space_heartbeat_listing',
  'aregoland_space_gone_action_mirror',
  'aregoland_fsk_heartbeats',
  'aregoland_space_anchor_failed',
  'aregoland_space_al_id_forced',
  'aregoland_space_deaths',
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
const ok = (body: unknown, status = 200): Answer => ({ status, text: JSON.stringify(body) });
const bad = (status: number, body?: unknown): Answer => ({ status, text: body === undefined ? '' : JSON.stringify(body) });
const raw = (status: number, text: string): Answer => ({ status, text });

export async function build() {
  const env = installEnv('house-server-4009');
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
    const api = await import('../../../src/app/lib/spaces-api');
    const { isSpaceDead } = await import('../../../src/app/lib/space-death');
    const ls = globalThis.localStorage;

    const me = p256FromScalar(pattern(32, 140));
    const heir = p256FromScalar(pattern(32, 141));
    const ME = await deriveDeviceIdFromJwk(me.publicJwk);
    const HEIR = await deriveDeviceIdFromJwk(heir.publicJwk);
    const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateJwk }, publicKeyJwk: me.publicJwk };
    const heirAuth = { signingKey: { keyType: 'jwk', privateKeyJwk: heir.privateJwk }, publicKeyJwk: heir.publicJwk };
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Vektor', privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk, createdAt: '2026-10-21T12:00:00.000Z' }));
    const TOKEN = 'b4d9e0c1'.repeat(8);
    const S = 'space-4009-a';
    const S2 = 'space 4009/ü?&';

    const cases: Array<Record<string, unknown>> = [];
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    /** One web function under scripted answers. `args` are recorded as given (JSON text). */
    const add = async (
      name: string, op: string, args: Record<string, unknown>, answers: Answer[],
      run: () => Promise<unknown> | unknown,
      o: { at?: number; token?: string | null; dead?: string[]; seed?: Record<string, string> } = {},
    ) => {
      for (const k of STORES) ls.removeItem(k);
      for (const [k, v] of Object.entries(o.seed ?? {})) ls.setItem(k, v);
      if (o.dead) ls.setItem('aregoland_space_deaths', JSON.stringify(Object.fromEntries(o.dead.map((d) => [d, { at: '2026-10-01T00:00:00.000Z' }]))));
      setSessionToken(o.token === undefined ? TOKEN : o.token);
      // What the death book answers for the house ids the call names (the core asks it).
      const deadAnswers: Record<string, boolean> = {};
      for (const id of [args.spaceId, (args.data as { space_id?: unknown } | undefined)?.space_id]) {
        if (id !== undefined) deadAnswers[JSON.stringify(id)] = isSpaceDead(id as string);
      }
      clock = o.at ?? FIXED_NOW;
      const requests: Captured[] = [];
      const signed: Array<[string, string]> = [];
      let n = 0;
      g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        requests.push({
          method: (init.method ?? 'GET').toUpperCase(),
          path: relative(String(input)),
          headers: headersOf(init.headers),
          body: typeof init.body === 'string' ? sortedText(init.body) : '',
        });
        const a = answers[n++];
        if (a === undefined) throw new Error(`house-server vectors: ${name} sent more than scripted`);
        if (a === null) throw new TypeError('Failed to fetch');
        return new Response(a.status === 204 ? null : a.text, { status: a.status, headers: { 'Content-Type': 'application/json' } });
      };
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
      g.fetch = realFetch;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      if (n !== answers.length) throw new Error(`house-server vectors: ${name} used ${n} of ${answers.length} answers`);
      const stores: Record<string, string | null> = {};
      for (const k of STORES) stores[k] = ls.getItem(k);
      cases.push({
        name, op, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])),
        at: clock, token: o.token === undefined ? TOKEN : o.token, dead: o.dead ?? [], deadAnswers, seed: o.seed ?? {},
        answers, signed, requests, ret, stores,
      });
    };

    // ── the directory entry (registerPublicSpace, unregister, purge) ─────────
    const listing = { space_id: S, name: 'Haus', beschreibung: 'Ein Haus', sprache: 'de', tags: ['b', 'a'], mitgliederzahl: 3, gruender_id: ME, fsk: 12 };
    const listingJ = { ...listing, join_identity: 'realName' as const };
    const reg = (d: typeof listing) => () => api.registerPublicSpace(d, auth as never);
    await add('register: ok with al_id and levels', 'registerPublicSpace', { data: listing }, [ok({ ok: true, al_id: 'AL-H-1001D', fsk_levels: [16, 12, 12, 7] })], reg(listing));
    await add('register: join identity, levels from fsk', 'registerPublicSpace', { data: listingJ }, [ok({ al_id: null, fsk: 16 })], reg(listingJ));
    await add('register: forced al_id swap', 'registerPublicSpace', { data: listing }, [ok({ al_id: 'AL-H-2002E', al_id_forced: { word: 'DOOF', at: '2026-10-20T00:00:00.000Z', kind: 'blocked', lang: 'de' } })], reg(listing));
    await add('register: 200 without JSON', 'registerPublicSpace', { data: listing }, [raw(200, 'not json')], reg(listing));
    await add('register: 200 null', 'registerPublicSpace', { data: listing }, [raw(200, 'null')], reg(listing));
    await add('register: refused', 'registerPublicSpace', { data: listing }, [bad(403, { error: 'fsk_zu_niedrig' })], reg(listing));
    await add('register: offline', 'registerPublicSpace', { data: listing }, [null], reg(listing));
    await add('register: a dead house sends nothing', 'registerPublicSpace', { data: listing }, [], reg(listing), { dead: [S] });
    await add('register: odd id', 'registerPublicSpace', { data: { ...listing, space_id: S2 } }, [ok({ al_id: 7 })], reg({ ...listing, space_id: S2 }));
    for (const [st, label] of [[200, 'ok'], [404, 'not listed'], [500, 'server error']] as const) {
      await add(`unregister: ${label}`, 'unregisterPublicSpace', { spaceId: S2, gruenderId: ME }, [bad(st)], () => api.unregisterPublicSpace(S2, ME, auth as never));
    }
    await add('unregister: offline', 'unregisterPublicSpace', { spaceId: S, gruenderId: ME }, [null], () => api.unregisterPublicSpace(S, ME, auth as never));
    for (const [st, label] of [[200, 'done'], [404, 'unknown'], [403, 'refused'], [401, 'skew'], [503, 'retry']] as const) {
      await add(`purge: ${label}`, 'purgeSpaceOnServer', { spaceId: S, gruenderId: ME }, [bad(st, { error: 'x' })], () => api.purgeSpaceOnServer(S, ME, auth as never));
    }
    await add('purge: offline', 'purgeSpaceOnServer', { spaceId: S2, gruenderId: ME }, [null], () => api.purgeSpaceOnServer(S2, ME, auth as never));

    // ── the search and its tags ──────────────────────────────────────────────
    const spaces = [{ space_id: 'a', name: 'A' }, { space_id: 'b', name: 'B' }];
    await add('search: no params', 'searchPublicSpaces', {}, [ok({ spaces })], () => api.searchPublicSpaces());
    const params = { sprache: 'de', sort: 'mitglieder' as const, tag: 'Sport & Spiel', q: 'ä b+c', maxFsk: 12 };
    await add('search: every param', 'searchPublicSpaces', { params }, [ok({ spaces })], () => api.searchPublicSpaces(params));
    await add('search: maxFsk 0 and empty strings', 'searchPublicSpaces', { params: { sprache: '', q: '', maxFsk: 0 } }, [ok({})], () => api.searchPublicSpaces({ sprache: '', q: '', maxFsk: 0 }));
    await add('search: without token', 'searchPublicSpaces', { params: { tag: 't' } }, [bad(404)], () => api.searchPublicSpaces({ tag: 't' }), { token: null });
    await add('search: not JSON', 'searchPublicSpaces', {}, [raw(200, '<html>')], () => api.searchPublicSpaces());
    await add('search: spaces null', 'searchPublicSpaces', {}, [ok({ spaces: null })], () => api.searchPublicSpaces());
    await add('search: offline', 'searchPublicSpaces', {}, [null], () => api.searchPublicSpaces());
    await add('tags: ok', 'fetchPublicTags', {}, [ok({ tags: ['x', 'y'] })], () => api.fetchPublicTags());
    await add('tags: none', 'fetchPublicTags', {}, [ok({})], () => api.fetchPublicTags(), { token: null });
    await add('tags: refused', 'fetchPublicTags', {}, [bad(404)], () => api.fetchPublicTags());
    await add('tags: offline', 'fetchPublicTags', {}, [null], () => api.fetchPublicTags());

    // ── the founder-gone mirror ──────────────────────────────────────────────
    for (const [st, label] of [[200, 'ok'], [404, 'unknown house'], [403, 'refused']] as const) {
      await add(`gone action: ${label}`, 'pushFounderGoneAction', { spaceId: S, deviceId: ME, action: 'dissolve' }, [bad(st)], () => api.pushFounderGoneAction(S, ME, 'dissolve', auth as never));
    }
    await add('gone action: offline', 'pushFounderGoneAction', { spaceId: S2, deviceId: ME, action: 'transfer' }, [null], () => api.pushFounderGoneAction(S2, ME, 'transfer', auth as never));
    const MIRROR = 'aregoland_space_gone_action_mirror';
    await add('mirror: first time', 'maybeMirrorFounderGoneAction', { spaceId: S, deviceId: ME, action: 'transfer' }, [ok({})], () => api.maybeMirrorFounderGoneAction(S, ME, 'transfer', auth as never), { seed: { [MIRROR]: JSON.stringify({ other: 'dissolve' }) } });
    await add('mirror: unchanged sends nothing', 'maybeMirrorFounderGoneAction', { spaceId: S, deviceId: ME, action: 'transfer' }, [], () => api.maybeMirrorFounderGoneAction(S, ME, 'transfer', auth as never), { seed: { [MIRROR]: JSON.stringify({ [S]: 'transfer' }) } });
    await add('mirror: changed, refused keeps it', 'maybeMirrorFounderGoneAction', { spaceId: S, deviceId: ME, action: 'dissolve' }, [bad(500)], () => api.maybeMirrorFounderGoneAction(S, ME, 'dissolve', auth as never), { seed: { [MIRROR]: JSON.stringify({ [S]: 'transfer' }) } });
    await add('mirror: a __proto__ house id', 'maybeMirrorFounderGoneAction', { spaceId: '__proto__', deviceId: ME, action: 'transfer' }, [ok({})], () => api.maybeMirrorFounderGoneAction('__proto__', ME, 'transfer', auth as never), { seed: { [MIRROR]: JSON.stringify({ a: 'dissolve' }) } });
    await add('mirror: a constructor house id', 'maybeMirrorFounderGoneAction', { spaceId: 'constructor', deviceId: ME, action: 'transfer' }, [ok({})], () => api.maybeMirrorFounderGoneAction('constructor', ME, 'transfer', auth as never));
    await add('mirror: broken store', 'maybeMirrorFounderGoneAction', { spaceId: S, deviceId: ME, action: 'dissolve' }, [bad(404)], () => api.maybeMirrorFounderGoneAction(S, ME, 'dissolve', auth as never), { seed: { [MIRROR]: '{broken' } });

    // ── the heartbeat (maybeHeartbeat) ───────────────────────────────────────
    const DAY = 24 * 60 * 60 * 1000;
    const HB = 'aregoland_space_heartbeats';
    const HL = 'aregoland_space_heartbeat_listing';
    for (const d of [listing, listingJ, { ...listing, tags: ['a', 'b'] }, { ...listing, name: 'Ü\u{1F600}' }]) {
      await add(`digest: ${d.name} ${d.tags.join(',')} ${'join_identity' in d ? 'join' : ''}`, 'heartbeatListingDigest', { data: d }, [], () => api.heartbeatListingDigest(d));
    }
    const digest = api.heartbeatListingDigest(listing);
    await add('heartbeat: never sent', 'maybeHeartbeat', { data: listing }, [ok({ al_id: 'AL-H-1001D', fsk_levels: [12] })], () => api.maybeHeartbeat(listing, auth as never));
    await add('heartbeat: fresh, same listing', 'maybeHeartbeat', { data: listing }, [], () => api.maybeHeartbeat(listing, auth as never),
      { seed: { [HB]: JSON.stringify({ [S]: new Date(FIXED_NOW - DAY).toISOString() }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: fresh, listing changed', 'maybeHeartbeat', { data: listing }, [ok({ al_id: 'AL-H-1001D' })], () => api.maybeHeartbeat(listing, auth as never),
      { seed: { [HB]: JSON.stringify({ [S]: new Date(FIXED_NOW - DAY).toISOString(), other: 'x' }), [HL]: JSON.stringify({ [S]: 'old', other: 'y' }) } });
    await add('heartbeat: due after 3 days', 'maybeHeartbeat', { data: listing }, [ok({})], () => api.maybeHeartbeat(listing, auth as never),
      { seed: { [HB]: JSON.stringify({ [S]: new Date(FIXED_NOW - 3 * DAY).toISOString() }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: unreadable stamp', 'maybeHeartbeat', { data: listing }, [ok({})], () => api.maybeHeartbeat(listing, auth as never),
      { seed: { [HB]: JSON.stringify({ [S]: 'gestern' }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: refused stores nothing', 'maybeHeartbeat', { data: listing }, [bad(500)], () => api.maybeHeartbeat(listing, auth as never));
    await add('heartbeat: broken stores', 'maybeHeartbeat', { data: listing }, [ok({ al_id: 'x' })], () => api.maybeHeartbeat(listing, auth as never), { seed: { [HB]: '[', [HL]: '{' } });
    await add('heartbeat: listing store null throws', 'maybeHeartbeat', { data: listing }, [], () => api.maybeHeartbeat(listing, auth as never), { seed: { [HL]: 'null' } });
    const ctor = { ...listing, space_id: 'constructor' };
    await add('heartbeat: a constructor house id (the death book answers dead)', 'maybeHeartbeat', { data: ctor }, [], () => api.maybeHeartbeat(ctor, auth as never), { seed: { [HL]: JSON.stringify({ constructor: api.heartbeatListingDigest(ctor) }) } });
    await add('heartbeat: stamp a number', 'maybeHeartbeat', { data: listing }, [], () => api.maybeHeartbeat(listing, auth as never), { seed: { [HB]: JSON.stringify({ [S]: FIXED_NOW - 1000 }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: stamp true', 'maybeHeartbeat', { data: listing }, [ok({})], () => api.maybeHeartbeat(listing, auth as never), { seed: { [HB]: JSON.stringify({ [S]: true }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: stamp a list', 'maybeHeartbeat', { data: listing }, [], () => api.maybeHeartbeat(listing, auth as never), { seed: { [HB]: JSON.stringify({ [S]: [new Date(FIXED_NOW - DAY).toISOString()] }), [HL]: JSON.stringify({ [S]: digest }) } });
    await add('heartbeat: dead house', 'maybeHeartbeat', { data: listing }, [], () => api.maybeHeartbeat(listing, auth as never), { dead: [S] });

    // ── the subscription ─────────────────────────────────────────────────────
    const sub = { space_id: S, gruender_id: ME, paid_until: '2026-12-01T00:00:00.000Z', auto_renew: true, pay_status: 'active' };
    const full = { ...sub, founder_gone_at: null, grace_ends_at: '2027-01-01', al_id: 'AL-H-1001D', fsk_levels: [12, 'x', 16, Infinity, null], fsk: 12, fsk_approved: true, fsk_requestable: [6, 12], extra: 1 };
    const parses: Array<[string, unknown, string | undefined]> = [
      ['plain', sub, S], ['every field', full, S], ['wrong types', { pay_status: 'trial', space_id: 5, gruender_id: null, paid_until: 3, auto_renew: 'true', founder_gone_at: 1, al_id: {}, fsk_levels: 'x', fsk: '12', fsk_approved: 'yes', fsk_requestable: {} }, S],
      ['no expected id', { pay_status: 'grace' }, undefined], ['another house', { ...sub, space_id: 'other' }, S], ['unknown status', { ...sub, pay_status: 'paid' }, S],
      ['array', [sub], S], ['null', null, S], ['string', 'active', S], ['deleted_pending', { pay_status: 'deleted_pending', space_id: 'x' }, undefined],
    ];
    for (const [label, rawState, expected] of parses) {
      await add(`parse: ${label}`, 'parseSpaceSubscriptionState', { raw: rawState, expectedSpaceId: expected }, [], () => api.parseSpaceSubscriptionState(rawState, expected));
    }
    const init = (answers: Answer[], opts: Record<string, unknown> = {}, name: string | undefined = 'Haus', label = '') =>
      add(`anchor: ${label}`, 'initSpaceSubscription', { spaceId: S, gruenderId: ME, spaceName: name, opts }, answers, () => api.initSpaceSubscription(S, ME, auth as never, name, opts as never));
    await init([ok({ ...full, gruender_id: ME })], {}, 'Haus', 'ok clears an old failure');
    await init([ok({ ...sub, gruender_id: 'someone-else' })], {}, 'Haus', 'foreign founder');
    await init([ok({ ...sub, gruender_id: HEIR })], { founderOf: HEIR }, 'Haus', 'sibling of the founder');
    await init([ok({ ...sub, gruender_id: 7 })], {}, undefined, 'founder not a string');
    await init([ok({ ...sub, al_id: 'AL-H-2', al_id_forced: { at: '2026-10-20T00:00:00.000Z', kind: 'assigned' } })], {}, 'Haus', 'forced swap');
    await init([ok({ ...sub, pay_status: 'nope' })], {}, 'Haus', 'unreadable state');
    await init([raw(200, '"text"')], {}, 'Haus', 'not an object');
    await init([raw(200, '{')], {}, 'Haus', 'not JSON');
    await init([bad(403, { error: 'fsk_zu_niedrig' })], {}, 'Haus', 'too young');
    await init([bad(403, { error: 'fsk_zu_niedrig' })], { anchoredBefore: true }, 'Haus', 'too young but anchored before');
    await init([bad(403, { error: 'nicht der Gründer' })], {}, 'Haus', 'not the founder');
    await init([bad(403)], {}, 'Haus', '403 without body');
    await init([bad(403, { error: 5 })], {}, 'Haus', '403 error not a string');
    await init([bad(401, { error: 'timestamp_skew' })], {}, 'Haus', 'clock');
    await init([bad(401, { error: 'invalid_signature' })], {}, 'Haus', '401 other');
    await init([bad(400, { error: 'x' })], {}, 'Haus', 'invalid');
    await init([bad(502)], {}, 'Haus', 'server');
    await init([null], {}, 'Haus', 'offline');
    const subRead = (answers: Answer[], label: string, token: string | null = TOKEN) =>
      add(`read: ${label}`, 'fetchSpaceSubscription', { spaceId: S }, answers, () => api.fetchSpaceSubscription(S), { token });
    await subRead([ok(sub)], 'ok');
    await subRead([ok({ ...sub, space_id: 'x' })], 'another house', null);
    await subRead([bad(401)], 'refused');
    await subRead([raw(200, '')], 'empty');
    await subRead([null], 'offline');
    for (const [label, answers] of [['ok', [ok(full)]], ['refused', [bad(403)]], ['offline', [null]], ['bad state', [ok({})]]] as Array<[string, Answer[]]>) {
      await add(`pay: ${label}`, 'paySpaceSubscription', { spaceId: S, gruenderId: ME }, answers, () => api.paySpaceSubscription(S, ME, auth as never));
      await add(`auto-renew: ${label}`, 'setSpaceAutoRenew', { spaceId: S2, gruenderId: ME, autoRenew: label === 'ok' }, answers, () => api.setSpaceAutoRenew(S2, ME, label === 'ok', auth as never));
    }

    // ── FSK: heartbeat, status, level set ────────────────────────────────────
    for (const [st, label] of [[200, 'ok'], [403, 'refused'], [404, 'unknown'], [410, 'gone'], [500, 'failed']] as const) {
      await add(`fsk heartbeat: ${label}`, 'sendFskHeartbeat', { spaceId: S, gruenderId: ME }, [bad(st)], () => api.sendFskHeartbeat(S, ME, auth as never));
    }
    await add('fsk heartbeat: offline', 'sendFskHeartbeat', { spaceId: S, gruenderId: ME }, [null], () => api.sendFskHeartbeat(S, ME, auth as never));
    const FH = 'aregoland_fsk_heartbeats';
    // maybeFskHeartbeat keeps a refused house for an hour in memory: the
    // cases run in this order, on one house each where that matters.
    await add('maybe fsk heartbeat: never sent', 'maybeFskHeartbeat', { spaceId: S, gruenderId: ME }, [ok({})], () => api.maybeFskHeartbeat(S, ME, auth as never), { seed: { [FH]: JSON.stringify({ other: 'x' }) } });
    await add('maybe fsk heartbeat: fresh', 'maybeFskHeartbeat', { spaceId: S, gruenderId: ME }, [], () => api.maybeFskHeartbeat(S, ME, auth as never), { seed: { [FH]: JSON.stringify({ [S]: new Date(FIXED_NOW - 6 * DAY).toISOString() }) } });
    await add('maybe fsk heartbeat: due', 'maybeFskHeartbeat', { spaceId: S, gruenderId: ME }, [ok({})], () => api.maybeFskHeartbeat(S, ME, auth as never), { seed: { [FH]: JSON.stringify({ [S]: new Date(FIXED_NOW - 7 * DAY).toISOString() }) } });
    await add('maybe fsk heartbeat: failed', 'maybeFskHeartbeat', { spaceId: 'space-fsk-b', gruenderId: ME }, [bad(500)], () => api.maybeFskHeartbeat('space-fsk-b', ME, auth as never), { seed: { [FH]: '{' } });
    await add('maybe fsk heartbeat: failed, again at once', 'maybeFskHeartbeat', { spaceId: 'space-fsk-b', gruenderId: ME }, [bad(500)], () => api.maybeFskHeartbeat('space-fsk-b', ME, auth as never));
    await add('maybe fsk heartbeat: refused', 'maybeFskHeartbeat', { spaceId: 'space-fsk-c', gruenderId: ME }, [bad(403)], () => api.maybeFskHeartbeat('space-fsk-c', ME, auth as never));
    await add('maybe fsk heartbeat: refused, within the hour', 'maybeFskHeartbeat', { spaceId: 'space-fsk-c', gruenderId: ME }, [], () => api.maybeFskHeartbeat('space-fsk-c', ME, auth as never), { at: FIXED_NOW + 59 * 60 * 1000 });
    await add('maybe fsk heartbeat: refused, after the hour', 'maybeFskHeartbeat', { spaceId: 'space-fsk-c', gruenderId: ME }, [ok({})], () => api.maybeFskHeartbeat('space-fsk-c', ME, auth as never), { at: FIXED_NOW + 60 * 60 * 1000 });
    const status = (answers: Answer[], label: string, space = S, founder = ME) =>
      add(`fsk status: ${label}`, 'fetchFskStatus', { spaceId: space, gruenderId: founder }, answers, () => api.fetchFskStatus(space, founder, auth as never));
    await status([ok({ approved: true, fsk_stufe: 12, fsk_stufen: [16, 12], letzter_heartbeat: '2026-10-01', revoked: false })], 'approved');
    await status([ok({ approved: 0, fsk_stufe: 16 })], 'old server, no set');
    await status([ok({ fsk_stufe: '6', revoked: 1, letzter_heartbeat: 5 })], 'wrong types');
    await status([ok({ fsk_stufe: 7 })], 'level not a level');
    await status([ok({ fsk_stufe: 12, aregoland_floor: { level: 16, from: 12, set_at: '2026-10-02T00:00:00.000Z', category: 'violence', reason: 'x'.repeat(2100), by_report: true } })], 'floor');
    await status([ok({ aregoland_floor: { level: [18], from: 0, set_at: 'gestern', category: 3, by_report: 'yes' } })], 'floor odd types');
    await status([ok({ aregoland_floor: { level: 16, from: 12 } })], 'floor without stamp');
    await status([ok({ aregoland_floor: 'x' })], 'floor not an object');
    await status([raw(200, 'null')], 'null');
    await status([raw(200, '5')], 'number');
    await status([bad(403)], 'not the founder');
    await status([null], 'offline');
    await status([], 'no house', '', ME);
    await status([], 'no founder', S, '');
    await status([ok({})], 'odd ids', S2, 'a b&c');
    for (const e of ['a@b.de', ' info@münchen.de ', "o'neill@x.y.z", 'a@b', 'a b@c.de', '@b.de', 'a@@b.de', 'a@.de', 'a@b.', '']) {
      await add(`email: ${e}`, 'isEmailShaped', { value: e }, [], () => api.isEmailShaped(e));
    }
    const levels = (lv: unknown, answers: Answer[], label: string) =>
      add(`fsk set: ${label}`, 'setSpaceFskLevels', { spaceId: S, gruenderId: ME, levels: lv }, answers, () => api.setSpaceFskLevels(S, ME, lv as never, auth as never));
    await levels([16, 12, 12], [ok({ ok: true, fsk_stufen: [12, 16] })], 'ok');
    await levels([18], [ok({ ok: true })], 'ok, no set back');
    await levels([7], [], 'invalid set');
    await levels([], [], 'empty set');
    await levels([12], [bad(403, { error: 'not_founder' })], 'refused');
    await levels([12], [bad(500)], 'server without body');
    await levels([12], [bad(400, { error: '' })], 'empty error');
    await levels([12], [null], 'offline');

    // ── the founder hand-over ────────────────────────────────────────────────
    const req = { id: 4, status: 'pending', rolle: 'abgebend', created_at: '2026-10-01', updated_at: '2026-10-02', approved_at: null, completed_at: null, rejection_reason: null, neuer_gruender_id: HEIR };
    const transfer = (answers: Answer[], label: string, space = S) =>
      add(`transfer read: ${label}`, 'fetchFounderTransfer', { spaceId: space }, answers, () => api.fetchFounderTransfer(space));
    await transfer([ok({ request: req })], 'pending');
    await transfer([ok({ request: null })], 'none');
    await transfer([ok({})], 'no member', S2);
    await transfer([raw(200, 'null')], 'null body');
    await transfer([bad(401)], 'refused');
    await transfer([null], 'offline');
    const uebergabe = { v: 1, spaceId: S, from: ME, to: HEIR, at: '2026-10-21T12:00:00.000Z', signature: 'sig' };
    const submitData = { space_id: S, gruender_id: ME, neuer_gruender_id: HEIR, uebergabe, empfaenger_name: 'Erika', institution: 'Schule', email: 'e@x.de', begruendung: 'Ruhestand', al_id: 'AL-1', platform: 'web' };
    const submit = (answers: Answer[], label: string, d: Record<string, unknown> = submitData) =>
      add(`transfer request: ${label}`, 'submitFounderTransferRequest', { data: d }, answers, () => api.submitFounderTransferRequest(d as never, auth as never));
    await submit([ok({ ok: true, request_id: 9 })], 'ok');
    await submit([ok({})], 'ok without id', { space_id: S, gruender_id: ME, neuer_gruender_id: HEIR, uebergabe, empfaenger_name: '', institution: '', email: '', begruendung: '' });
    await submit([bad(400, { error: 'fields_missing', fields: ['email', 'institution'] })], 'fields');
    await submit([bad(400, { error: 'email_invalid', field: 'email' })], 'field');
    await submit([bad(409)], 'no body');
    await submit([raw(500, 'oops')], 'not JSON');
    await submit([null], 'offline');
    const cont = (answers: Answer[], label: string, withOld = true) =>
      add(`continue: ${label}`, 'continueFounderOnServer', { spaceId: S, from: withOld ? { deviceId: HEIR, signs: true } : { deviceId: HEIR }, to: { deviceId: ME } }, answers,
        () => api.continueFounderOnServer(S, withOld ? { deviceId: HEIR, ...heirAuth } as never : { deviceId: HEIR }, { deviceId: ME, ...auth } as never));
    const approval = { v: 1, spaceId: S, oldId: HEIR, newId: ME, at: '2026-10-21T12:00:00.000Z', sig: 'x' };
    await cont([ok({ ok: true, approval })], 'both sign');
    await cont([ok({ ok: true, approval })], 'inside the account', false);
    await cont([ok({ ok: true, approval: 'x' })], 'approval not an object');
    await cont([ok({ ok: false, error: 'not_same_person' })], 'refused in 200');
    await cont([bad(403, { error: 7 })], 'error not a string');
    await cont([raw(502, '')], 'no body');
    await cont([null], 'offline');
    for (const [label, answers] of [['ok', [ok({ ok: true })]], ['refused', [bad(403, { error: 'not_yours' })]], ['no body', [bad(500)]], ['offline', [null]]] as Array<[string, Answer[]]>) {
      await add(`withdraw: ${label}`, 'withdrawFounderTransfer', { spaceId: S, requestId: 4, gruenderId: ME }, answers, () => api.withdrawFounderTransfer(S, 4, ME, auth as never));
      await add(`accept: ${label}`, 'acceptFounderTransfer', { spaceId: S2, requestId: 4, deviceId: ME }, answers, () => api.acceptFounderTransfer(S2, 4, ME, auth as never));
    }
    await add('accept: with hand-over', 'acceptFounderTransfer', { spaceId: S, requestId: 5, deviceId: ME }, [ok({ ok: true, uebergabe })], () => api.acceptFounderTransfer(S, 5, ME, auth as never));

    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Card 6 house server calls (4009a): every case is one web function of spaces-api.ts with its arguments as JSON text (absent = undefined), the moment it ran (at), the session token it read, the server answers in order (null = fetch threw), the strings it signed with their signatures, the requests it sent (path relative to the server base; body and JSON headers as sorted JSON), its answer ret (JSON text) and the stores after (text or null). dead = the houses in the death book, deadAnswers = isSpaceDead of the house ids the call names (JSON text → answer); seed = the stores before.',
      me: { id: ME, publicJwk: me.publicJwk },
      heir: { id: HEIR, publicJwk: heir.publicJwk },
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 100) problems.push('house-server: fewer cases than written');
  for (const c of doc.cases) {
    const reqs = c.requests as unknown[];
    const answers = c.answers as unknown[];
    if (reqs.length !== answers.length) problems.push(`house-server: ${c.name}: ${reqs.length} requests for ${answers.length} answers`);
  }
  return problems;
}
