/**
 * Google Drive PKCE vectors (N2, 3835i, card 10): the local rules of the
 * Google login of the user cloud, written by the web app's own functions
 * (`cloud-oauth-pkce.ts`) —
 *
 *   * the verifier, the S256 challenge and the state from the seeded
 *     randomness, the authorize URL, the redirect address Google returns to;
 *   * the pending login with the secret verifier: taken only by its own
 *     state, once, dropped after 15 minutes, an unreadable one removed;
 *   * the PKCE accounts in the cloud index: added after an exchange, tokens
 *     updated, the wallet's list without tokens, the token still valid or to
 *     be refreshed, the connection test's stamp, revoked and deleted.
 *
 * Google itself is a stand-in (`fetch` answers per step); what the web sent
 * there is recorded (`calls`). Every step records its answer, the window
 * events, what went to the sync engine and the stored keys. Since 3835i
 * these functions are adapters over the core, so writing this file runs the
 * core — and the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_cloud_pkce.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const PENDING_KEY = 'aregoland.cloudOAuthPkce.pending.v1';
const KEYS = [PENDING_KEY, 'aregoland_cloud_index_providers', 'aregoland_sync_tombstones'] as const;

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const pending = (over: Record<string, unknown> = {}) => JSON.stringify({
  state: 'st-1', provider: 'google-drive', label: 'Mein Drive', owner: 'dev-1', redirectUri: 'https://app.aregoland.de/',
  clientId: 'client-1.apps.googleusercontent.com', codeVerifier: 'v'.repeat(64), createdAt: T0, ...over,
});
const tokens = (over: Record<string, unknown> = {}) => JSON.stringify({ refresh_token: 'rt-1', access_token: 'at-1', expires_at: T0 + 60 * MIN, ...over });
const OK = { status: 200, body: { access_token: 'at-2', expires_in: 3600 } };
const GRANT_GONE = { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };

const SCENARIOS: Scenario[] = [
  {
    name: 'login-parts',
    steps: [
      { op: 'verifier', now: T0 },
      { op: 'verifier', now: T0 },
      { op: 'state', now: T0 },
      { op: 'challenge', now: T0, values: ['dBjftJeZ4CVP-mJ92K3Rw0Oo9wrfXUz0xwyNrIG2ZQhs', '', 'ä ö', 'v'.repeat(64)] },
      { op: 'authorizeUrl', now: T0, params: { clientId: 'client-1.apps.googleusercontent.com', redirectUri: 'https://app.aregoland.de/?x=1&y=ä b', state: 'st+/=', codeChallenge: 'c_-~*.!' } },
      { op: 'redirectUsable', now: T0, values: ['https://app.aregoland.de', 'http://localhost:5173', 'http://127.0.0.1:8080', 'http://tauri.localhost', 'tauri://localhost', 'http://app.aregoland.de', 'kein url', 'HTTPS://X.DE'] },
    ],
  },
  {
    name: 'pending-login',
    steps: [
      { op: 'consume', now: T0, state: 'st-1' },
      { op: 'remember', now: T0, pending: pending() },
      { op: 'consume', now: T0 + MIN, state: 'andere' },
      { op: 'consume', now: T0 + MIN, state: 'st-1' },
      { op: 'consume', now: T0 + MIN, state: 'st-1' },
      { op: 'remember', now: T0, pending: pending({ state: 'st-2' }) },
      { op: 'consume', now: T0 + 15 * MIN, state: 'st-2' },
      { op: 'remember', now: T0, pending: pending({ state: 'st-3' }) },
      { op: 'consume', now: T0 + 15 * MIN + 1, state: 'st-3' },
      { op: 'remember', now: T0, pending: pending({ state: 'st-4', createdAt: String(T0) }) },
      { op: 'consume', now: T0, state: 'st-4' },
      { op: 'raw', now: T0, key: PENDING_KEY, value: 'kaputt' },
      { op: 'consume', now: T0, state: 'st-1' },
      { op: 'raw', now: T0, key: PENDING_KEY, value: 'null' },
      { op: 'consume', now: T0, state: 'st-1' },
      { op: 'raw', now: T0, key: PENDING_KEY, value: '7' },
      { op: 'consume', now: T0, state: 'st-1' },
      { op: 'remember', now: T0, pending: pending({ state: 'st-5' }) },
      { op: 'clear', now: T0 },
    ],
  },
  {
    name: 'accounts',
    steps: [
      { op: 'list', now: T0 },
      { op: 'add', now: T0, label: 'Mein Drive', tokens: tokens(), clientId: 'client-1' },
      { op: 'add', now: T0 + MIN, label: '', tokens: tokens({ refresh_token: 'rt-2' }), clientId: 'client-1' },
      { op: 'chainRef', now: T0 + MIN, record: JSON.stringify({ id: 'account:wallet-s3', updatedAt: new Date(T0).toISOString(), provider: 'custom-s3', config: { endpoint: 'https://s3' } }) },
      { op: 'chainRef', now: T0 + MIN, record: JSON.stringify({ id: 'f-1:0', updatedAt: new Date(T0).toISOString(), provider: 'google-drive', config: { pkce: true, account_id: 'x' } }) },
      { op: 'list', now: T0 + MIN },
      { op: 'token', now: T0 + 30 * MIN, id: '$G1' },
      { op: 'token', now: T0 + 55 * MIN - 1, id: '$G1' },
      { op: 'token', now: T0 + 55 * MIN, id: '$G1', fetch: OK },
      { op: 'token', now: T0 + 56 * MIN, id: '$G1' },
      { op: 'token', now: T0 + 200 * MIN, id: '$G2', fetch: GRANT_GONE },
      { op: 'token', now: T0 + 200 * MIN, id: '$G2', fetch: { status: 500, body: {} } },
      { op: 'token', now: T0 + 200 * MIN, id: 'account:wallet-s3' },
      { op: 'token', now: T0 + 200 * MIN, id: 'account:nope' },
      { op: 'updateTokens', now: T0 + 201 * MIN, id: '$G2', patch: { access_token: 'at-9', expires_at: T0 + 300 * MIN, refresh_token: 'rt-9' } },
      { op: 'updateTokens', now: T0 + 202 * MIN, id: '$G2', patch: { access_token: 'at-10', expires_at: T0 + 400 * MIN, refresh_token: '' } },
      { op: 'updateTokens', now: T0 + 202 * MIN, id: 'account:nope', patch: { access_token: 'x', expires_at: 1 } },
      { op: 'test', now: T0 + 210 * MIN, id: '$G1', fetch: OK },
      { op: 'test', now: T0 + 211 * MIN, id: '$G2', fetch: GRANT_GONE },
      { op: 'test', now: T0 + 211 * MIN, id: 'account:wallet-s3' },
      { op: 'test', now: T0 + 211 * MIN, id: 'account:nope' },
      { op: 'list', now: T0 + 211 * MIN },
      { op: 'revoke', now: T0 + 220 * MIN, id: '$G1', fetch: { status: 400, body: { error: 'invalid_token' } } },
      { op: 'revoke', now: T0 + 221 * MIN, id: 'account:wallet-s3' },
      { op: 'delete', now: T0 + 222 * MIN, id: '$G2' },
      { op: 'list', now: T0 + 222 * MIN },
    ],
  },
];

export async function build() {
  const env = installEnv('cloud-pkce-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const realFetch = globalThis.fetch;
  let answer: { status: number; body: unknown } = { status: 503, body: {} };
  const calls: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(JSON.stringify({ url, method: init?.method ?? 'GET', body: String(init?.body ?? '') }));
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const pk = await import('../../../src/app/lib/cloud-oauth-pkce');
    const idx = await import('../../../src/app/lib/cloud-index-sync');
    const engine = await import('../../../src/app/lib/sync-engine');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: string[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async (e: unknown) => {
      const ev = e as Record<string, unknown>;
      sent.push(JSON.stringify({ op: ev.op, pot: ev.pot, id: ev.id, item: ev.item, updatedAt: ev.updatedAt }));
    };
    engine.initSyncEngine();
    await idx.initCloudIndexSync();

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const guarded = async (fn: () => unknown) => {
      try { return await fn(); } catch (e) { return (e as Error).name === 'TypeError' ? { throws: 'TypeError' } : { throws: (e as Error).name, message: (e as Error).message }; }
    };
    const parse = (text: string) => {
      try {
        const u = new URL(text);
        return { protocol: u.protocol, host: u.host, hostname: u.hostname, pathname: u.pathname };
      } catch { return null; }
    };
    const ids: Record<string, string> = {};
    const named = (v: unknown) => (typeof v === 'string' && v.startsWith('$') ? ids[v] ?? v : v) as string;
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      clock = sc.steps[0].now;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        sent.length = 0;
        calls.length = 0;
        answer = (step.fetch as typeof answer | undefined) ?? { status: 503, body: {} };
        const s = step as Record<string, never>;
        let ret: unknown;
        let parsed: unknown;
        switch (step.op) {
          case 'verifier': ret = pk.generateCodeVerifier(); break;
          case 'state': ret = pk.generateState(); break;
          case 'challenge': ret = await Promise.all((s.values as string[]).map((v) => pk.deriveCodeChallenge(v))); break;
          case 'authorizeUrl': ret = pk.buildGoogleAuthorizeUrl(s.params); break;
          case 'redirectUsable':
            parsed = (s.values as string[]).map(parse);
            ret = (s.values as string[]).map((v) => pk.isGoogleRedirectOriginUsable(v));
            break;
          case 'remember': ret = pk.rememberPendingPkce(JSON.parse(s.pending)); break;
          case 'consume': ret = JSON.stringify(pk.consumePendingPkce(s.state, clock) ?? null); break;
          case 'clear': ret = pk.clearPendingPkce(); break;
          case 'list': ret = await guarded(() => JSON.stringify(pk.listLocalPkceAccounts())); break;
          case 'add': {
            const rec = pk.saveLocalPkceAccount({ owner: 'dev-1', label: s.label, tokens: JSON.parse(s.tokens), clientId: s.clientId });
            ids[`$G${Object.keys(ids).length + 1}`] = rec.id;
            ret = JSON.stringify(rec);
            break;
          }
          case 'chainRef': ret = await guarded(() => idx.saveAndBroadcastRecord('providerAccountRef', JSON.parse(s.record))); break;
          case 'token': ret = await guarded(async () => JSON.stringify(await pk.getValidPkceAccessToken(named(s.id)))); break;
          case 'updateTokens': ret = await guarded(() => pk.updateLocalPkceTokens(named(s.id), s.patch)); break;
          case 'test': ret = await guarded(async () => JSON.stringify(await pk.testLocalPkceAccount(named(s.id)))); break;
          case 'revoke': ret = await guarded(async () => JSON.stringify(await pk.revokeAndDeleteLocalPkceAccount(named(s.id)))); break;
          case 'delete': ret = await guarded(() => pk.deleteLocalPkceAccount(named(s.id))); break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`cloud-pkce vectors: no op ${step.op}`);
        }
        out.push({ ...step, ...(parsed === undefined ? {} : { parsed }), ids: { ...ids }, ret: ret === undefined ? null : ret, events: [...events], sent: [...sent], calls: [...calls], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    clock = T0;
    return { about: 'the Google Drive PKCE login of the user cloud: its local rules (3835i, card 10)', scenarios };
  } finally {
    restoreClock();
    Storage.prototype.setItem = realSet;
    globalThis.fetch = realFetch;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-pkce: a scenario is missing');
  const p = doc.scenarios.find((s) => s.name === 'pending-login');
  if (!p?.steps.some((s) => s.op === 'consume' && s.ret === 'null' && (s.after as Record<string, unknown>)[PENDING_KEY] === null)) problems.push('cloud-pkce: an expired login was never dropped');
  const a = doc.scenarios.find((s) => s.name === 'accounts');
  if (a?.steps.some((s) => s.op === 'list' && typeof s.ret === 'string' && s.ret.includes('rt-'))) problems.push('cloud-pkce: the wallet list carries a token');
  return problems;
}
