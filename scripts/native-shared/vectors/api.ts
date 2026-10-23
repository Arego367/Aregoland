/**
 * Signed server API vectors (3642l): requests written by the web app's OWN
 * request functions, captured at `fetch`, with the exact text each signature
 * covers (captured at `crypto.subtle.sign`). The core's request builder
 * (`core/src/transport/api/`) must
 *
 *   * build the SAME canonical string from the same call (byte for byte),
 *   * put the web's signature into the same request: method, path, query and
 *     header values equal; the JSON body and every JSON-valued proof field
 *     (the public JWK in `x-aregoland-pubkey` / `pubkey=`) equal as JSON
 *     values — the server parses them, key order is not on the wire contract,
 *   * and accept the signature with the public key (it covers `signed`).
 *
 * Schemes covered: pipe strings with ms stamps in the body (contact policy),
 * signed GETs with proof headers (policy read, own join requests, soft-block
 * list with `x-aregoland-id`), the proof headers of `/fsk/status` (out of the query since 3642at), push v2
 * strings with ISO stamps and `sig_v: 2` (register with wake key, group
 * call), a concat string with an ISO stamp (device hold), the header-named
 * signer of a POST (soft-block revoke), and the bearer token alone
 * (`/identity/list`).
 *
 * The ECDSA signatures come from the writer's deterministic nonce (`env.ts`):
 * verify them, do not expect to reproduce them.
 */
import { deriveDeviceIdFromJwk } from '../../../src/app/auth/crypto';
import { b64, installEnv, p256FromScalar, pattern, type Env } from './env';

const TOKEN = 'a3f1c0de'.repeat(8);
const WAKE_KEY = 'd2FrZS1rZXktMzY0MmwtYXBp';
const EUDI = 'eudi-hash-3642l-api';

interface Captured { method: string; path: string; headers: Array<[string, string]>; body: string }
interface Case {
  name: string;
  route: string;
  /** What the core's `Call` gets: signer, path segments, non-proof query and body fields (web order). */
  call: { signerId: string; path: string[]; query: Array<[string, string]>; fields: Array<[string, unknown]>; publicJwk: JsonWebKey | null; token: string | null };
  now: number;
  signed: string | null;
  signature: string | null;
  request: Captured;
}

function headersOf(h: HeadersInit | undefined): Array<[string, string]> {
  if (!h) return [];
  if (h instanceof Headers) return [...h.entries()];
  if (Array.isArray(h)) return h.map(([k, v]) => [k.toLowerCase(), v]);
  return Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]);
}

/** Strip scheme and host: the core's paths are relative to the driver's base. */
function relative(url: string): string {
  return url.replace(/^[a-z]+:\/\/[^/]+/i, '');
}

async function capture(env: Env, answer: unknown, run: () => Promise<unknown>): Promise<{ request: Captured; signed: string | null; signature: string | null }> {
  void env;
  const g = globalThis as Record<string, unknown>;
  const realFetch = g.fetch;
  const subtle = globalThis.crypto.subtle;
  const realSign = subtle.sign;
  let request: Captured | null = null;
  let signed: string | null = null;
  let signature: string | null = null;
  g.fetch = async (input: string | URL, init: RequestInit = {}) => {
    request = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: relative(String(input)),
      headers: headersOf(init.headers),
      body: typeof init.body === 'string' ? init.body : '',
    };
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  Object.defineProperty(subtle, 'sign', {
    configurable: true, writable: true,
    value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
      const out = await (realSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      signed = new TextDecoder().decode(bytes);
      signature = b64(new Uint8Array(out));
      return out;
    },
  });
  try {
    await run();
  } finally {
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: realSign });
  }
  if (!request) throw new Error('vectors api: the function sent nothing');
  return { request, signed, signature };
}

export async function build() {
  const env = installEnv('api');
  const g = globalThis as Record<string, unknown>;
  // env.ts fixes `Date.now`; `new Date()` (the ISO stamps) reads the real
  // clock. A Date whose bare constructor reads `Date.now()` for this set.
  const RealDate = Date;
  const FixedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [string]));
    }
  } as DateConstructor;
  g.Date = FixedDate;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu' } });
  try {
    const me = p256FromScalar(pattern(32, 90));
    const deviceId = await deriveDeviceIdFromJwk(me.publicJwk);
    const other = await deriveDeviceIdFromJwk(p256FromScalar(pattern(32, 91)).publicJwk);
    env.storage.setItem('aregoland_identity', JSON.stringify({
      deviceId, displayName: 'Vektor', privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk, createdAt: '2026-10-21T12:00:00.000Z',
    }));
    env.storage.setItem('aregoland_eudi_hash', EUDI);
    const signingKey = { keyType: 'jwk', privateKeyJwk: me.privateJwk } as const;
    const identity = { deviceId, displayName: 'Vektor', privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk, createdAt: '2026-10-21T12:00:00.000Z' };
    const now = Date.now();
    const cases: Case[] = [];
    const add = async (name: string, route: string, call: Case['call'], answer: unknown, run: () => Promise<unknown>) => {
      const got = await capture(env, answer, run);
      cases.push({ name, route, call, now, ...got });
    };
    const space = 'space-3642l-api';
    const call = (path: string[], query: Array<[string, string]>, fields: Array<[string, unknown]>, publicJwk: JsonWebKey | null, signerId = deviceId, token: string | null = null) =>
      ({ signerId, path, query, fields, publicJwk, token });

    const push = await import('../../../src/app/lib/signal/push-wakeup');
    await add('push-register with wake key', 'push-register', call([], [], [['token', 'fcm-token-3642l'], ['provider', 'fcm'], ['wake_key', WAKE_KEY]], me.publicJwk), {},
      () => push.registerPushToken(deviceId, signingKey, 'fcm-token-3642l', 'fcm', me.publicJwk, WAKE_KEY));
    await add('push-call, group ring', 'push-call', call([], [], [['target_device_id', other], ['room', 'room-3642l'], ['callType', 'video'], ['kind', 'group']], me.publicJwk), {},
      () => push.sendCallPush(deviceId, signingKey, other, 'room-3642l', me.publicJwk, 'video', 'group'));

    const policy = await import('../../../src/app/lib/contact-request-policy');
    await add('contact-request-policy set (block)', 'contact-request-policy', call([], [], [['deviceId', deviceId], ['accept', false]], me.publicJwk), { ok: true },
      () => policy.setContactRequestPolicy('block', identity as never));
    await add('contact-request-policy read (proof headers)', 'contact-request-policy-get', call([deviceId], [], [], me.publicJwk), { accept: false },
      () => policy.fetchContactRequestPolicy(identity as never));

    const spaces = await import('../../../src/app/lib/spaces-api');
    await add('own join requests (proof headers)', 'join-requests-mine', call([deviceId], [], [], me.publicJwk), { space_ids: [] },
      () => spaces.fetchOwnJoinRequests(deviceId, signingKey, me.publicJwk));
    await add('fsk status (proof headers, 3642at)', 'fsk-status', call([space], [['gruender_id', deviceId]], [], me.publicJwk), { approved: true, fsk_stufe: 12 },
      () => spaces.fetchFskStatus(space, deviceId, { signingKey, publicKeyJwk: me.publicJwk }));

    const hold = await import('../../../src/app/lib/device-hold');
    await add('device hold withdraw (concat, ISO stamp)', 'identity-device-hold', call([], [], [['action', 'withdraw'], ['device_id', deviceId], ['new_device_id', other]], me.publicJwk), { status: 'none' },
      () => hold.withdrawDeviceHold(other));

    const soft = await import('../../../src/app/lib/soft-blocks');
    const auth = { callerId: deviceId, signingKey, publicKeyJwk: me.publicJwk };
    await add('soft-block list (x-aregoland-id, proof headers)', 'soft-blocks-list', call([], [['device_id', other]], [], me.publicJwk), { blocks: [], suggestion: { stage: 1, days: 1, count30: 0, count90: 0 } },
      () => soft.listSoftBlocks(other, auth as never));
    await add('soft-block revoke (x-aregoland-id, body proof)', 'soft-block-revoke', call(['blk-3642l'], [], [['revoked_by', deviceId]], me.publicJwk), {},
      () => soft.revokeSoftBlock('blk-3642l', deviceId, auth as never));

    const token = await import('../../../src/app/auth/session-token');
    const vault = await import('../../../src/app/lib/passwords/vault-device-api');
    token.setSessionToken(TOKEN);
    await add('identity list, token alone', 'identity-list', call([], [], [['eudi_hash', EUDI]], null, deviceId, TOKEN), { vault_devices: [] },
      () => vault.listVaultDevices());
    token.clearSessionToken();

    return {
      format: 'api',
      sources: [
        'src/app/lib/signal/push-wakeup.ts', 'src/app/lib/contact-request-policy.ts', 'src/app/lib/spaces-api.ts',
        'src/app/lib/device-hold.ts', 'src/app/lib/soft-blocks.ts', 'src/app/lib/passwords/vault-device-api.ts',
        'src/app/lib/proof-headers.ts', 'src/app/auth/crypto.ts', 'src/app/auth/session-token.ts',
      ],
      note: 'Each case: the web function\'s request as fetch saw it (path relative to the base, header names lower case, body text) and the exact utf8 text its ECDSA P-256 signature covers (`signed`, null for a token-only request). `call` is what the core\'s request builder is given. Path/query/header values must be equal; the body and JSON-valued proof fields equal as JSON values.',
      identity: { deviceId, publicJwk: me.publicJwk },
      cases,
    };
  } finally {
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('jwk', doc.identity.publicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if ((await deriveDeviceIdFromJwk(doc.identity.publicJwk)) !== doc.identity.deviceId) bad.push('api: identity id is not its key\'s fingerprint');
  for (const c of doc.cases) {
    if (c.signed === null) {
      if (c.signature !== null) bad.push(`api ${c.name}: signature without signed text`);
      continue;
    }
    const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(c.signature!, 'base64'), new TextEncoder().encode(c.signed));
    if (!ok) bad.push(`api ${c.name}: signature does not cover the signed text`);
    const where = c.request.body + c.request.path + c.request.headers.map(([, v]) => v).join(' ');
    if (!where.includes(c.signature!) && !where.includes(encodeURIComponent(c.signature!)) && !where.includes(new URLSearchParams({ s: c.signature! }).toString().slice(2))) {
      bad.push(`api ${c.name}: the signature is not in the request`);
    }
  }
  return bad;
}
