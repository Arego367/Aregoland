/**
 * Nest secret hand-over vectors (N2 follow-up 5200w; card 10 10.27 „The
 * secret hand-over", 2949f, 3004t/x, 3005q, 3041k, 5123): written by the web
 * app's own `nest-secret-handover.ts` (`handOverAfterUnauthorized` →
 * `handOverSecretToNest`), beside `cloud-nest-pieces.json` (3835l: the stamp,
 * the signed string, the refusal keys).
 *
 * Recorded: hand-overs after a 401 against stand-in Nest doors and a
 * stand-in device list — handed; the Nest's GET answer (404, a refusal, no
 * answer, no id or key, no `mat: 1`, this or a newer secret already there);
 * a key that does not certify the Nest's id; the device list (this device
 * not listed, the Nest not on it, not as a storage device); no EUDI hash; a
 * signature that fails; the POST's answer (taken, current, refused with and
 * without a readable error, another status, no answer); and the ten-minute
 * quiet window (skipped, tried again after it, a failed signature forgotten,
 * a device that needs a touch). Each with the result, the diagnosis line
 * (its `why`) and the requests.
 *
 * Since 5200w the file is an adapter over the core (card 10 part
 * `nestHandover`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_handover_flow.rs`).
 */
import { installEnv } from './env';

type Answer = { status: number; body?: unknown; text?: string } | 'throw';
interface Case {
  name: string; get?: Answer | 'nestInfo'; post?: Answer; list?: 'ok' | 'noSelf' | 'noNest' | 'notStorage' | 'down';
  foreignKey?: boolean; noEudi?: boolean; badKey?: boolean; touch?: boolean; rotatedAt?: 'same' | 'newer'; mat?: unknown; again?: number[];
}

const CASES: Case[] = [
  { name: 'handed', get: 'nestInfo', post: { status: 200, body: { ok: true } } },
  { name: 'GET 404: a Nest from before', get: { status: 404 } },
  { name: 'GET 500', get: { status: 500 } },
  { name: 'GET no answer', get: 'throw' },
  { name: 'GET unreadable', get: { status: 200, text: 'kaputt' } },
  { name: 'GET without id', get: { status: 200, body: { publicKeyJwk: { kty: 'EC' }, mat: 1 } } },
  { name: 'GET without mat', get: 'nestInfo', mat: null },
  { name: 'GET mat as text', get: 'nestInfo', mat: '1' },
  { name: 'this secret is there', get: 'nestInfo', rotatedAt: 'same' },
  { name: 'a newer secret is there', get: 'nestInfo', rotatedAt: 'newer' },
  { name: 'the key does not certify the id', get: 'nestInfo', foreignKey: true },
  { name: 'this device not listed', get: 'nestInfo', list: 'noSelf' },
  { name: 'the device list down', get: 'nestInfo', list: 'down' },
  { name: 'the Nest not on the list', get: 'nestInfo', list: 'noNest' },
  { name: 'the Nest no storage device', get: 'nestInfo', list: 'notStorage' },
  { name: 'no EUDI hash', get: 'nestInfo', noEudi: true },
  { name: 'POST 409', get: 'nestInfo', post: { status: 409 } },
  { name: 'POST 403 with error', get: 'nestInfo', post: { status: 403, body: { error: 'not_member' } } },
  { name: 'POST 403 error of another form', get: 'nestInfo', post: { status: 403, body: { error: 'Not Member!' } } },
  { name: 'POST 500', get: 'nestInfo', post: { status: 500, body: { error: 'disk' } } },
  { name: 'POST no answer', get: 'nestInfo', post: 'throw' },
  { name: 'quiet window: twice within ten minutes', get: 'nestInfo', post: { status: 403, body: { error: 'x' } }, again: [5 * 60_000] },
  { name: 'quiet window: again after ten minutes', get: 'nestInfo', post: { status: 403, body: { error: 'x' } }, again: [10 * 60_000] },
  { name: 'a failed signature is forgotten', get: 'nestInfo', badKey: true, again: [1000] },
  { name: 'needs a touch', get: 'nestInfo', touch: true },
];

export async function build() {
  const env = installEnv('nest-handover-flow-vectors-5200w');
  const realFetch = globalThis.fetch;
  const RealDate = Date;
  let clock = Date.now();
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const diag = await import('../../../src/app/lib/diagnostics');
    diag.setProbeEnabled('sync', true);
    const ho = await import('../../../src/app/lib/nest/nest-secret-handover');
    (await import('../../../src/app/auth/session-token')).setSessionToken('session-5200w');

    const own = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const ownId = await deriveDeviceIdFromJwk(own.publicKeyJwk);
    const nestKeys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const nestId = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
    const otherKeys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const rotatedAt = new RealDate(clock - 60_000).toISOString();

    const calls: string[] = [];
    let c: Case = CASES[0];
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const answer = (a: Answer) => {
      if (a === 'throw') throw new TypeError('fetch failed');
      return new Response(a.text ?? JSON.stringify(a.body ?? {}), { status: a.status });
    };
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://app.test');
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push(`${method} ${url.pathname}`);
      if (url.pathname === '/identity/list') {
        if (c.list === 'down') return json(500, {});
        const rows = [];
        if (c.list !== 'noSelf') rows.push({ device_id: ownId, created_at: '2026-01-01T00:00:00Z' });
        if (c.list !== 'noNest') rows.push({ device_id: nestId, is_storage_device: c.list !== 'notStorage', created_at: '2026-01-01T00:00:00Z' });
        return json(200, { linked_identities: rows });
      }
      if (url.pathname === '/nest/rotate' && method === 'GET') {
        const g = c.get ?? 'nestInfo';
        if (g !== 'nestInfo') return answer(g);
        const rot = c.rotatedAt === 'same' ? rotatedAt : c.rotatedAt === 'newer' ? new RealDate(clock + 60_000).toISOString() : null;
        const body: Record<string, unknown> = { deviceId: nestId, publicKeyJwk: c.foreignKey ? otherKeys.publicKeyJwk : nestKeys.publicKeyJwk, rotatedAt: rot, mat: 1 };
        if ('mat' in c) { if (c.mat === null) delete body.mat; else body.mat = c.mat; }
        return json(200, body);
      }
      if (url.pathname === '/nest/rotate' && method === 'POST') {
        const b = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push(`posted v=${b.v} issuer=${b.issuer === ownId ? 'own' : b.issuer} rotated_at=${b.rotated_at === rotatedAt ? 'own' : b.rotated_at} sealed=${typeof b.sealed === 'string' && (b.sealed as string).length > 0} sig=${typeof b.sig === 'string'}`);
        return answer(c.post ?? { status: 200, body: { ok: true } });
      }
      return json(404, {});
    }) as typeof fetch;

    const lineOf = () => {
      const text = diag.getProbeText('sync', 'x');
      const lines = text.split('\n').filter((l) => l.includes('nest handover after 401'));
      const last = lines[lines.length - 1] ?? '';
      return last.replace(/^.*nest handover after 401\s*/, '').trim();
    };
    const out = [];
    let port = 7800;
    for (const k of CASES) {
      c = k;
      const identity = { deviceId: ownId, keyType: k.touch ? 'webauthn' : 'jwk', publicKeyJwk: own.publicKeyJwk, privateKeyJwk: k.badKey ? { kty: 'EC', crv: 'P-256', d: 'AA' } : own.privateKeyJwk, displayName: 'Test' };
      localStorage.setItem('aregoland_identity', JSON.stringify(identity));
      if (k.noEudi) localStorage.removeItem('aregoland_eudi_hash'); else localStorage.setItem('aregoland_eudi_hash', 'e'.repeat(64));
      localStorage.setItem('aregoland_account_secret', 'secret-5200w-after-rotation');
      localStorage.setItem('aregoland_account_secret_rotated_at', rotatedAt);
      const origin = `http://192.168.1.95:${port++}`;
      const runs = [];
      for (const wait of [0, ...(k.again ?? [])]) {
        clock += wait;
        calls.length = 0;
        diag.clearProbe('sync');
        const r = await ho.handOverAfterUnauthorized(origin);
        runs.push({ ret: r, line: lineOf(), calls: [...calls] });
      }
      out.push({ name: k.name, runs });
    }
    return { about: 'the Nest secret hand-over (5200w, card 10 10.27): hand-overs after a 401 against stand-in Nest doors and a stand-in device list, with the result, the diagnosis line and the requests', cases: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.cases.some((c) => c.runs.some((r) => r.ret === true))) problems.push('nest-handover-flow: nothing was handed over');
  if (doc.cases.some((c) => c.name !== 'handed' && c.runs.some((r) => r.ret === true))) problems.push('nest-handover-flow: a hand-over counted that should not');
  return problems;
}
