/**
 * House invite action vectors (N2, 4009v; card 6 part 2d-2c „house API,
 * invite actions"): what `house-actions.ts` does around an invite code — the
 * code and the on-site QR token drawn from random bytes, whether a house
 * needs the on-site QR, a code issued (one signature for the loop, up to
 * five codes on a collision, the switch to the QR on `qr_only`, the names
 * sealed with the code, an admin's code for the founder), a code redeemed
 * (its shapes, the server's refusals, the names opened with the code, the
 * founder's key learned), the join request around the own mark (laid before,
 * restored when the request did not go out, the founder woken) — and the
 * in-person invite payload of `spaces-domain.ts`.
 *
 * The frame is `house-joins.json`'s; on top: `random` = every
 * `crypto.getRandomValues` the call drew ([length, the bytes as hex]),
 * `codeSeals` = what a request sealed with its code ([code, plaintext,
 * blob]), `woken` = whom the call woke (the push and its proof are web
 * glue, answered here and not recorded; the push's own quota decides, so a
 * second wake in the same minute may stay out), `ownName` = the name this device shows a
 * new contact, `founderDevice` = whether this device acts as the founder.
 *
 * Since 4009v these functions are adapters over the core
 * (`core/src/cards/house/server/invite_actions.rs`); the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_house_invite_actions.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const STORES = [
  'aregoland_pending_join_requests',
];
const RESET = [
  ...STORES,
  'aregoland_learned_identity_keys',
  'aregoland_space_deaths',
  'aregoland_local_signal_bundle',
  'aregoland_al_id',
  'aregoland_space_wake_cursor',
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
const isNodeList = (path: string) => path.startsWith('/space-nodes') || path.startsWith('/push/');
/** The node list's own proof (`readSpaceNodes`), web glue like the list. */
const isNodeProof = (canonical: string) => canonical.startsWith('list-nodes|') || canonical.startsWith('aregoland/push-');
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
  const env = installEnv('house-invite-actions-4009');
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
    const sc = await import('../../../src/app/lib/short-code-crypto');
    const own = await import('../../../src/app/lib/own-name-gate');
    const helpers = await import('../../../src/app/lib/app-helpers');
    const fa = await import('../../../src/app/lib/founder-acting');
    const actions = await import('../../../src/app/lib/house-actions');
    const domain = await import('../../../src/app/lib/spaces-domain');
    const c = globalThis.crypto as { getRandomValues: <T extends ArrayBufferView | null>(a: T) => T };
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
        learn?: Array<[string, JsonWebKey]>; alId?: string | null; as?: 'me' | 'founder'; bundle?: boolean; space?: unknown; who?: unknown;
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
      const woken: string[] = [];
      const random: Array<[number, string]> = [];
      const realRandom = c.getRandomValues.bind(c);
      c.getRandomValues = (<T extends ArrayBufferView | null>(arr: T): T => { const out = realRandom(arr as never) as T; if (out) random.push([(out as unknown as Uint8Array).length, Buffer.from((out as unknown as Uint8Array).buffer, (out as unknown as Uint8Array).byteOffset, (out as unknown as Uint8Array).byteLength).toString('hex')]); return out; }) as typeof c.getRandomValues;
      g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        const path = relative(String(input));
        if (isNodeList(path)) {
          if (path.startsWith('/push/')) { try { woken.push(JSON.parse(String(init.body)).target_device_id); } catch { /* no body */ } }
          else nodeAsk = true;
          return new Response(JSON.stringify({ nodes: [], ok: true }), { status: 200 });
        }
        requests.push({
          method: (init.method ?? 'GET').toUpperCase(),
          path,
          headers: headersOf(init.headers),
          body: typeof init.body === 'string' ? sortedText(init.body) : '',
        });
        const a = answers[n++];
        if (a === undefined) throw new Error(`house-invite-actions vectors: ${name} sent more than scripted`);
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
      // What the call set going without waiting (the founder's wake) settles inside its own case.
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      g.fetch = realFetch;
      c.getRandomValues = realRandom;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      if (n !== answers.length) throw new Error(`house-invite-actions vectors: ${name} used ${n} of ${answers.length} answers`);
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
          if (!hit) throw new Error(`house-invite-actions vectors: ${name} sealed a blob no test key opens`);
        }
      }
      // What a request sealed with its code (`enc:sc1:`), opened with that code.
      const codeSeals: Array<[string, string, string]> = [];
      for (const r of requests) {
        let b: Record<string, unknown> = {};
        try { b = JSON.parse(r.body); } catch { /* no JSON body */ }
        if (typeof b.code === 'string' && typeof b.sealed === 'string' && b.sealed.startsWith('enc:sc1:')) {
          codeSeals.push([b.code, await sc.decryptStringWithCode(b.code, b.sealed), b.sealed]);
        }
      }
      // A list's rows: whether each key is its row's id, and what the founder's key opens.
      const selfCerts: Array<[string, string, boolean]> = [];
      const opened: Array<[string, string | null]> = [];
      // A lookup: what the clean code opens of the answer's blob, and whether the key in it is the founder id's.
      const codeOpens: Array<[string, string, string | null]> = [];
      if (op === 'lookupHouseInvite') {
        const clean = String(args.code).trim().toUpperCase();
        let data: Record<string, unknown> = {};
        try { data = (JSON.parse(answers[0]?.text ?? 'null') ?? {}) as Record<string, unknown>; } catch { /* no JSON */ }
        if (typeof data?.sealed === 'string' && data.sealed) {
          let t: string | null;
          try { t = await sc.decryptStringWithCode(clean, data.sealed); } catch { t = null; }
          codeOpens.push([clean, data.sealed, t]);
          let key: unknown;
          try { key = t === null ? undefined : (JSON.parse(t) as { founderKey?: unknown })?.founderKey; } catch { key = undefined; }
          if (typeof data.founderId === 'string' && data.founderId && key && typeof key === 'object') {
            selfCerts.push([data.founderId, JSON.stringify(sorted(key)), (await deriveDeviceIdFromJwk(key as JsonWebKey).catch(() => '')) === data.founderId]);
          }
        }
      }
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
        learned: (o.learn ?? []).map(([id]) => id), opened, selfCerts, random, codeSeals, codeOpens, woken,
        canSign: o.who === undefined ? null : !!actions.tryOwnerAuth(o.who as never),
        ownName: own.ownNameToNewContacts(helpers.ownShareableNameAs(owner), owner), founderDevice: o.space ? fa.isFounderDevice(o.space as never, { deviceId: owner }) : null,
        answers, signed, sealed, requests, ret, stores,
      });
    };

    // ── the codes from random bytes, and whether a house needs the on-site QR ─
    for (let i = 0; i < 3; i++) await add(`code ${i + 1}`, 'generateInviteCode', {}, [], () => actions.generateInviteCode());
    for (let i = 0; i < 2; i++) await add(`qr token ${i + 1}`, 'generateQrInviteToken', {}, [], () => actions.generateQrInviteToken());
    for (const [label, sp] of [
      ['adults (18)', { fsk: 18 }], ['children (12)', { fsk: 12 }], ['children set', { fskLevels: [0, 6, 12] }],
      ['mixed set', { fskLevels: [12, 16] }], ['no level', {}], ['broken set, floor 6', { fskLevels: 'x', fsk: 6 }],
      ['empty set', { fskLevels: [] }], ['16 alone', { fskLevels: [16] }], ['floor 16', { fsk: 16 }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`needs qr: ${label}`, 'spaceNeedsQrInvite', { space: sp }, [], () => actions.spaceNeedsQrInvite(sp as never));
    }

    // ── the in-person invite payload ─────────────────────────────────────────
    const house = (o: Record<string, unknown> = {}) => ({
      id: S, name: 'Haus', description: 'Ein Haus', template: 'verein', founderId: ME, fsk: 18,
      members: [{ deviceId: ME, role: 'founder', displayName: 'Gründerin' }, { deviceId: STRANGER, role: 'admin', displayName: 'Ada' }],
      joinIdentityRequirement: 'fullName', ...o,
    });
    for (const [label, sp, role, ttl] of [
      ['founder named', house(), 'guest', 3600000],
      ['no description, admin role', house({ description: '' }), 'admin', 1],
      ['no founder member', house({ members: [] }), 'guest', 0],
      ['no founder id', house({ founderId: '' }), 'guest', -5],
      ['odd name', house({ name: 'Haus "ü" \u2028' }), 'guest', 86400000],
    ] as Array<[string, Record<string, unknown>, string, number]>) {
      await add(`payload: ${label}`, 'createInvitePayload', { space: sp, role, ttlMs: ttl }, [], () => domain.createInvitePayload(sp as never, role as never, ttl));
    }

    // ── a code issued ────────────────────────────────────────────────────────
    const meIdentity = JSON.parse(identityOf(ME, me));
    const issue = (sp: Record<string, unknown>, role = 'guest', expires: string | null = '2026-11-21T12:00:00.000Z', who: Record<string, unknown> = meIdentity) => () => actions.issueHouseInvite(who as never, sp as never, role as never, expires);
    const okCode = ok({ code: 'SERVER' });
    await add('issue: founder, first code taken', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(house()), { who: meIdentity, space: house() });
    await add('issue: server gives no code back', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [ok({ ok: true })], issue(house()), { who: meIdentity, space: house() });
    await add('issue: two collisions, then ok', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [bad(409, { error: 'code_taken' }), bad(409), okCode], issue(house()), { who: meIdentity, space: house() });
    await add('issue: five collisions', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [bad(409), bad(409), bad(409), bad(409), bad(409)], issue(house()), { who: meIdentity, space: house() });
    await add('issue: qr only, switches once', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [bad(403, { error: 'qr_only' }), okCode], issue(house()), { who: meIdentity, space: house() });
    await add('issue: qr only twice', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [bad(403, { error: 'qr_only' }), bad(403, { error: 'qr_only' })], issue(house()), { who: meIdentity, space: house() });
    await add('issue: children house, qr from the start', 'issueHouseInvite', { space: house({ fsk: 12 }), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(house({ fsk: 12 })), { who: meIdentity, space: house({ fsk: 12 }) });
    await add('issue: denied', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [bad(403, { error: 'fsk_zu_niedrig' })], issue(house()), { who: meIdentity, space: house() });
    await add('issue: offline', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [null], issue(house()), { who: meIdentity, space: house() });
    await add('issue: no expiry, admin role', 'issueHouseInvite', { space: house(), role: 'admin', expiresAt: null }, [okCode], issue(house(), 'admin', null), { who: meIdentity, space: house() });
    const adminHouse = house({ founderId: FOUNDER, members: [{ deviceId: FOUNDER, role: 'founder', displayName: 'Gründerin', signalBundle: { publicKeyJwk: founder.publicJwk } }, { deviceId: ME, role: 'admin', displayName: 'Ich' }] });
    await add('issue: an admin\'s code, founder key from the roster', 'issueHouseInvite', { space: adminHouse, role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(adminHouse), { who: meIdentity, space: adminHouse });
    const adminLearned = house({ founderId: FOUNDER, members: [{ deviceId: ME, role: 'admin' }] });
    await add('issue: an admin\'s code, founder key learned', 'issueHouseInvite', { space: adminLearned, role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(adminLearned), { who: meIdentity, space: adminLearned, learn: [[FOUNDER, founder.publicJwk]] });
    await add('issue: an admin\'s code, no founder key', 'issueHouseInvite', { space: adminLearned, role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(adminLearned), { who: meIdentity, space: adminLearned });
    const noJoinRule = house({ joinIdentityRequirement: undefined });
    await add('issue: join rule missing', 'issueHouseInvite', { space: noJoinRule, role: 'guest', expiresAt: '2026-11-21T12:00:00.000Z' }, [okCode], issue(noJoinRule), { who: meIdentity, space: noJoinRule });
    await add('issue: cannot sign', 'issueHouseInvite', { space: house(), role: 'guest', expiresAt: null }, [], issue(house(), 'guest', null, { deviceId: ME, publicKeyJwk: me.publicJwk }), { space: house(), who: { deviceId: ME, publicKeyJwk: me.publicJwk } });

    // ── a code redeemed ──────────────────────────────────────────────────────
    const lookup = (code: string) => () => actions.lookupHouseInvite(code);
    for (const [label, code] of [['too short', 'ABC'], ['too long', 'ABCDEFGHI'], ['qr too long', 'QR' + 'A'.repeat(27)], ['empty', '   ']] as Array<[string, string]>) {
      await add(`redeem: ${label}`, 'lookupHouseInvite', { code }, [], lookup(code));
    }
    const sealedFor = async (code: string, o: Record<string, unknown>) => sc.encryptStringWithCode(code, JSON.stringify(o));
    const named = await sealedFor('ABCD23', { spaceName: 'Geheimhaus', founderName: 'Gründerin', founderKey: founder.publicJwk });
    const keyless = await sealedFor('ABCD23', { spaceName: 'Haus', founderName: '' });
    const wrongKey = await sealedFor('ABCD23', { spaceName: 'Haus', founderName: 'F', founderKey: me.publicJwk });
    const otherCode = await sealedFor('ZZZZ99', { spaceName: 'Fremd' });
    const qrToken = 'QR' + 'ABCDEFGHJKLMNPQRSTUVWXYZ23';
    const qrSealed = await sealedFor(qrToken, { spaceName: 'Kinderhaus', founderName: 'K' });
    await add('redeem: names opened, founder key learned', 'lookupHouseInvite', { code: ' abcd23 ' }, [ok({ spaceId: S, founderId: FOUNDER, sealed: named, joinIdentity: 'fullName', needsGuardian: false })], lookup(' abcd23 '));
    await add('redeem: no key in the seal', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ spaceId: S, founderId: FOUNDER, sealed: keyless })], lookup('ABCD23'));
    await add('redeem: a key that is not the founder\'s', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ spaceId: S, founderId: FOUNDER, sealed: wrongKey })], lookup('ABCD23'));
    await add('redeem: sealed with another code, clear names kept', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ spaceId: S, founderId: FOUNDER, sealed: otherCode, spaceName: 'Alt', founderName: 'AltG' })], lookup('ABCD23'));
    await add('redeem: old clear names', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ spaceId: S, founderId: FOUNDER, spaceName: 'Alt', founderName: 7 })], lookup('ABCD23'));
    await add('redeem: on-site token', 'lookupHouseInvite', { code: qrToken.toLowerCase() }, [ok({ spaceId: S, founderId: FOUNDER, sealed: qrSealed, needsGuardian: true })], lookup(qrToken.toLowerCase()));
    await add('redeem: guardian flag not true', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ spaceId: S, founderId: '', needsGuardian: 'yes' })], lookup('ABCD23'));
    await add('redeem: no house id', 'lookupHouseInvite', { code: 'ABCD23' }, [ok({ founderId: FOUNDER })], lookup('ABCD23'));
    await add('redeem: null answer', 'lookupHouseInvite', { code: 'ABCD23' }, [raw(200, 'null')], lookup('ABCD23'));
    await add('redeem: unknown', 'lookupHouseInvite', { code: 'ABCD23' }, [bad(404, { error: 'not_found' })], lookup('ABCD23'));
    await add('redeem: banned', 'lookupHouseInvite', { code: 'ABCD23' }, [bad(403, { error: 'space_banned', banned_until: '2026-12-01T00:00:00.000Z', objection_contact: 'x@y.de' })], lookup('ABCD23'));
    await add('redeem: refused, no ban', 'lookupHouseInvite', { code: 'ABCD23' }, [bad(403, { error: 'nope' })], lookup('ABCD23'));
    await add('redeem: server error', 'lookupHouseInvite', { code: 'ABCD23' }, [bad(500)], lookup('ABCD23'));
    await add('redeem: offline', 'lookupHouseInvite', { code: 'ABCD23' }, [null], lookup('ABCD23'));

    // ── the join request around the own mark ─────────────────────────────────
    const PENDING = 'aregoland_pending_join_requests';
    const joinReq = { spaceId: S, spaceName: 'Haus', founderId: FOUNDER, user_name: 'Mia', name_kind: 'displayName' as const, inviteCode: 'ABCD23' };
    const join = (r: Record<string, unknown>) => () => actions.sendHouseJoin(meIdentity as never, auth as never, r as never);
    const before = JSON.stringify([{ space_id: S, space_name: 'Alt', gruender_id: FOUNDER, sent_at: '2026-10-01T00:00:00.000Z' }, { space_id: 'other', space_name: 'O', gruender_id: FOUNDER, sent_at: 'x' }]);
    await add('join: sent, mark laid, founder woken', 'sendHouseJoin', { req: joinReq }, [ok({ ok: true })], join(joinReq), { alId: AL });
    await add('join: refused, the old mark comes back', 'sendHouseJoin', { req: joinReq }, [bad(403, { error: 'join_needs_guardian' })], join(joinReq), { alId: AL, seed: { [PENDING]: before } });
    await add('join: offline, no mark before', 'sendHouseJoin', { req: joinReq }, [null], join(joinReq), { alId: AL });
    await add('join: no name asked, no code', 'sendHouseJoin', { req: { ...joinReq, name_kind: 'none', inviteCode: undefined } }, [ok({})], join({ ...joinReq, name_kind: 'none', inviteCode: undefined }), { seed: { [PENDING]: before } });
    await add('join: closed house', 'sendHouseJoin', { req: joinReq }, [], join(joinReq), { dead: [S], seed: { [PENDING]: before } });

    for (const k of RESET) ls.removeItem(k);
    return {
      note: 'Card 6 house invite actions (4009v): every case is one web function of house-actions.ts or spaces-domain.ts with its arguments as JSON text (absent = undefined), the moment it ran (at), the session token it read, the server answers in order (null = fetch threw), the strings it signed with their signatures, what it sealed for whom (recipient, plaintext, blob), the requests it sent (path relative to the server base; body and JSON headers as sorted JSON), its answer ret (JSON text) and the two stores after (text or null). as = the device the call ran on, alId = its stored AL-ID, bundle = whether its own signal bundle mirror was laid, learned = the identity keys it had learned, opened = what the founder\'s opening key made of each blob (null = did not open), selfCerts = whether a key in an answer is its user_id\'s, seed = the stores before.',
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 50) problems.push('house-invite-actions: fewer cases than written');
  for (const c of doc.cases) {
    const reqs = c.requests as unknown[];
    const answers = c.answers as unknown[];
    if (reqs.length !== answers.length) problems.push(`house-invite-actions: ${c.name}: ${reqs.length} requests for ${answers.length} answers`);
  }
  return problems;
}
