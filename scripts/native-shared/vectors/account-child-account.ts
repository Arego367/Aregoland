/**
 * Child account vectors (N2, 3642o, card 2 guardian side part 3c, 3900af):
 * the child account seen from the guardian side — written by the web app's
 * own code in `child-notice-signing.ts`, `child-account-anchor.ts`,
 * `child-account-sync.ts` and `child-profile-sync.ts` before they ran on the
 * core:
 *
 *   * a child's notice: which kinds are signed, the canonical form it signs
 *     (keys sorted, nested values, numbers and texts as JSON writes them, its
 *     own signature fields left out), the signed payload and whether it still
 *     fits, the check of an arriving notice — unsigned, a broken signature
 *     field, the known key, a carried key that certifies the child, one that
 *     does not;
 *   * the account anchor's request body and how the server's answer is read
 *     (created, read, an error, no anchor, no JSON) — the server faked;
 *   * the account check's throttle (a minute, five seconds when forced) and
 *     whether the local state is looser than the server's;
 *   * a reported profile's guard.
 *
 * Keys and signatures are fresh in every run (the replay checks them with the
 * core). After every step: the answer, the calls to the server with their
 * bodies. Built in a process of its own (`isolated.ts`). The committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_account_child_account.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 22, 0, 0);

export async function build() {
  const env = installEnv('account-child-account-vectors-3900af');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realFetch = globalThis.fetch;
  let answer: { status: number; body: string } = { status: 200, body: '{}' };
  const calls: Array<{ url: string; body: string }> = [];
  (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: String(init?.body ?? '') });
    return new Response(answer.body, { status: answer.status });
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const S = await import('../../../src/app/auth/signing-key');
    const N = await import('../../../src/app/lib/child-notice-signing');
    const A = await import('../../../src/app/lib/child-account-anchor');
    const Y = await import('../../../src/app/lib/child-account-sync');
    const L = await import('../../../src/app/lib/child-lock');
    const PS = await import('../../../src/app/lib/child-profile-sync');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    const make = async () => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk, privateKeyJwk, displayName: 'x', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const me = await make();
    const kid = await make();
    const stranger = await make();
    const sign = (who: typeof me, data: string) => C.signData(S.getSigningKey(who as never), data);
    localStorage.setItem('aregoland_identity', JSON.stringify(me));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });

    // ── The signed notice ─────────────────────────────────────────────────
    for (const t of ['child_cloud_service_added', 'fsk_request', '', 'CHILD_CLOUD_SERVICE_ADDED']) st({ op: 'kind', t }, () => N.SIGNED_NOTICE_KINDS.has(t));
    const payloads: Array<Record<string, unknown>> = [
      { t: 'child_cloud_service_added', provider: 'nest', at: '2026-11-01T22:00:00.000Z' },
      { z: 1, a: [3, { y: 'ü', b: null }], B: true, 'ä': 1e21, '😀': -0.5, notice_sig: 'x', notice_jwk: { kty: 'EC' } },
      { t: 'x', n: 1.5e-7, s: 'line\nbreak "quoted"  ', nested: { k: [[], {}] } },
      {},
    ];
    for (const p of payloads) st({ op: 'data', payload: JSON.stringify(p) }, () => N.childNoticeSignedData(p));
    const signStep = (label: string, who: typeof me, p: Record<string, unknown>) => { const step: Step = { op: 'sign', label, payload: JSON.stringify(p) }; steps.push({ step, run: async () => { const out = await N.signChildNotice(who as never, p); step.outText = JSON.stringify(out); return out === p ? 'unchanged' : 'signed'; } }); };
    signStep('a cloud service', kid, payloads[0]);
    signStep('a kind not signed', kid, { t: 'fsk_request', level: 12 });
    signStep('too big when signed', kid, { t: 'child_cloud_service_added', pad: 'x'.repeat(1700) });
    signStep('no key', { ...kid, publicKeyJwk: undefined } as never, payloads[0]);
    const notice = async (o: { by?: typeof me; carry?: typeof me | null; forge?: boolean; sig?: unknown } = {}) => {
      const p: Record<string, unknown> = { t: 'child_cloud_service_added', provider: 'nest', at: '2026-11-01T22:00:00.000Z' };
      const data = N.childNoticeSignedData(p);
      p.notice_sig = 'sig' in o ? o.sig : await sign(o.by ?? kid, o.forge ? `x${data}` : data);
      if (o.carry !== null) p.notice_jwk = (o.carry ?? o.by ?? kid).publicKeyJwk;
      return p;
    };
    const check = (label: string, make: () => Promise<Record<string, unknown>>, known: typeof me | null) => { const step: Step = { op: 'check', label, known: known ? 'yes' : 'no' }; steps.push({ step, run: async () => { const inner = await make(); step.inner = JSON.stringify(inner); step.knownKey = known ? known.publicKeyJwk : null; return N.checkChildNotice(kid.deviceId, inner, known ? (known.publicKeyJwk as JsonWebKey) : null); } }); };
    check('unsigned', async () => ({ t: 'child_cloud_service_added' }), null);
    check('an empty signature', () => notice({ sig: '' }), null);
    check('a signature that is no text', () => notice({ sig: 5 }), null);
    check('the carried key of the child', () => notice(), null);
    check('the known key', () => notice({ carry: null }), kid);
    check('the known key wins over a carried one', () => notice({ by: stranger, carry: stranger }), kid);
    check('a carried key that is not the child', () => notice({ by: stranger, carry: stranger }), null);
    check('no key at all', () => notice({ carry: null }), null);
    check('over something else', () => notice({ forge: true }), null);

    // ── The account anchor ────────────────────────────────────────────────
    const anchor = (label: string, a: { status: number; body: string }, createIfMissing = false) => st({ op: 'anchor', label, status: a.status, answer: a.body, create: createIfMissing }, async () => {
      answer = a;
      const r = await A.fetchChildAccountAnchor(kid.deviceId, { createIfMissing });
      return r;
    });
    anchor('read', { status: 200, body: JSON.stringify({ child_id: kid.deviceId, account_anchor: 'ANCHOR-1', fsk_level: '6', al_id: 'AL-9', minted: false, guardian_1: me.deviceId, guardian_2: '' }) });
    anchor('created', { status: 200, body: JSON.stringify({ account_anchor: 'ANCHOR-2', fsk_level: null, minted: 1, guardian_1: 5, guardian_2: stranger.deviceId }) }, true);
    anchor('no anchor', { status: 200, body: JSON.stringify({ account_anchor: '' }) });
    anchor('not JSON', { status: 200, body: 'kaputt' });
    anchor('refused', { status: 403, body: JSON.stringify({ error: 'not_guardian' }) });
    anchor('refused, no JSON', { status: 500, body: 'x' });
    anchor('no child', { status: 200, body: '{}' });

    // ── The account check's throttle ──────────────────────────────────────
    const sync = (label: string, force: boolean) => st({ op: 'sync', label, force }, async () => { answer = { status: 500, body: '{}' }; await Y.syncAccountFromServer(me as never, { force }); return null; });
    st({ op: 'reset' }, () => Y.resetAccountSyncThrottle());
    sync('first', false);
    clock(3000);
    sync('3 s later', false);
    sync('3 s later, forced', true);
    clock(3000);
    sync('6 s later, forced', true);
    clock(30_000);
    sync('36 s later', false);
    clock(30_000);
    sync('66 s later', false);
    st({ op: 'reset', label: 'again' }, () => Y.resetAccountSyncThrottle());
    sync('after a reset', false);
    // Whether the local state is looser than the server's.
    for (const [label, server, local] of [
      ['server unknown', {}, {}],
      ['server child, local not', { level: 6, isChild: true }, { fsk: 6, child: false }],
      ['local higher', { level: 6, isChild: false }, { fsk: 12, child: false }],
      ['the same', { level: 6, isChild: true }, { fsk: 6, child: true }],
      ['local lower', { level: 12, isChild: true }, { fsk: 6, child: true }],
    ] as Array<[string, { level?: number; isChild?: boolean }, { fsk?: number; child?: boolean }]>) {
      const step: Step = { op: 'looser', label };
      steps.push({ step, run: () => {
        L.noteServerAccountState({ level: server.level ?? null, isChild: server.isChild ?? null } as never);
        localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, ...(local.child ? { is_child: true, guardians: ['G'] } : {}), ...(local.fsk !== undefined ? { fsk_level: local.fsk } : {}) }));
        step.serverLevel = L.serverAccountState().level; step.serverIsChild = L.serverAccountState().isChild;
        step.localLevel = L.localFskLevel() ?? null; step.localIsChild = L.localIsChildAccount();
        const r = Y.localLooserThanServer();
        localStorage.setItem('aregoland_identity', JSON.stringify(me));
        return r;
      } });
    }
    // ── A reported profile's guard ────────────────────────────────────────
    for (const [label, child, key, profile] of [
      ['no child', '', 'K', { updatedAt: 'x' }], ['no store key', 'C', '', { updatedAt: 'x' }], ['no stamp', 'C', 'K', {}], ['an empty stamp', 'C', 'K', { updatedAt: '' }],
    ] as Array<[string, string, string, Record<string, unknown>]>) {
      st({ op: 'profile', label, child, key, profile }, () => PS.adoptReportedChildProfile(child, profile as never, key));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, error, ret, calls: calls.splice(0) });
    }
    localStorage.clear();
    return { ids: { me: me.deviceId, kid: kid.deviceId, stranger: stranger.deviceId }, keys: { me: me.publicKeyJwk }, about: 'the child account seen from the guardian side (card 2 guardian side part 3c, 3900af)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push('account-child-account: a step threw');
  if (!steps.some((s) => s.op === 'check' && s.ret === 'signed')) problems.push('account-child-account: no notice was signed');
  if (!steps.some((s) => s.op === 'anchor' && (s.ret as { ok?: boolean })?.ok)) problems.push('account-child-account: no anchor was read');
  return problems;
}
