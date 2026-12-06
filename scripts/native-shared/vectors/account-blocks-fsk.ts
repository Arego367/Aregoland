/**
 * Soft block and age-level action vectors (N2, cover 4455 piece s, card 2 /
 * card 6.65): the web app's own code (`soft-blocks.ts`, `fsk-actions.ts`)
 * before its rules ran on the core:
 *
 *   * soft blocks: setting (a reason, none, on oneself, on the caller, the
 *     server refusing, the network failing), listing (one's own with sealed
 *     and plain reasons, another's, a house's stage, refused), a house's list,
 *     revoking, the active block over lists (the scope, the target, revoked,
 *     expired, an expiry that is no time, a `null` entry that throws), the
 *     self-block rule, and the blocks set from reports over every store shape;
 *   * age-level actions: a level that is none of the five, a self-set agreed,
 *     refused with and without an error body, offline; a guardian link request
 *     with and without guardians already on the account; a child account's
 *     anchor for an account that is no child's (the decision's other ways are
 *     the attack test's: `core/tests/attack_account_blocks_fsk.rs`).
 *
 * `fetch` is a stand-in that records every request (address, method, body)
 * and answers what the step sets; keys and signatures are fixed. After every
 * step: the answer, the requests, and every store the step changed. Built in a
 * process of its own (`isolated.ts`); the core
 * (`core/tests/vectors_account_blocks_fsk.rs`) gives the same.
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };
type Answer = { status: number; body?: unknown } | 'throw';

const now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  const env = installEnv('account-blocks-fsk-vectors-4455s');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as { fetch: unknown; location?: unknown };
  const realFetch = g.fetch;
  const requests: unknown[] = [];
  let answers: Answer[] = [];
  g.fetch = async (url: unknown, init?: { method?: string; body?: unknown; headers?: unknown }) => {
    requests.push({ url: String(url), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : null });
    const a = answers.shift() ?? { status: 200, body: {} };
    if (a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(a.body === undefined ? 'kein json' : JSON.stringify(a.body), { status: a.status });
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const B = await import('../../../src/app/lib/soft-blocks');
    const F = await import('../../../src/app/lib/fsk-actions');
    const C = await import('../../../src/app/auth/crypto');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    win.addEventListener = () => {};
    if (!(globalThis as { location?: unknown }).location) Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });

    const k = p256FromScalar(pattern(32, 61));
    const ME = await C.deriveDeviceIdFromJwk(k.publicJwk);
    const signer = { keyType: 'jwk', privateKeyJwk: k.privateJwk } as never;
    const auth = { callerId: ME, signingKey: signer, publicKeyJwk: k.publicJwk };
    const identity = { deviceId: ME, displayName: 'Ich', publicKeyJwk: k.publicJwk, privateKeyJwk: k.privateJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const answer = (...a: Answer[]) => st({ op: 'answers', answers: a }, () => { answers = [...a]; });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const block = (id: string, over: Record<string, unknown> = {}) => ({ id, device_id: 'T1', scope: 'space-post', scope_target: 'h1', reason: '', reason_sealed: null, set_by: ME, set_at: iso(now - 3_600_000), expires_at: iso(now + 86_400_000), status: 'active', ...over });

    // ── Soft blocks ─────────────────────────────────────────────────────────
    const set = (label: string, input: Record<string, unknown>) => st({ op: 'set', label, input }, () => B.setSoftBlock(input as never, auth));
    answer({ status: 200, body: { block: block('b1', { reason: '' }) } });
    set('a block with a reason', { device_id: 'T1', scope: 'space-post', scope_target: 'h1', reason: '  Spam  ', duration_days: 1, set_by: ME });
    answer({ status: 200, body: { block: block('b2') } });
    set('no reason, three days', { device_id: 'T2', scope: 'space-call', scope_target: 'h1', duration_days: 3, set_by: ME });
    set('on oneself: nothing goes out', { device_id: ME, scope: 'space-post', scope_target: 'h1', duration_days: 1, set_by: 'X' });
    set('on its setter: nothing', { device_id: 'S1', scope: 'space-post', scope_target: 'h1', duration_days: 1, set_by: 'S1' });
    answer({ status: 403, body: { error: 'not_moderator' } });
    set('refused', { device_id: 'T3', scope: 'space-post', scope_target: 'h1', duration_days: 7, set_by: ME });
    answer('throw');
    set('offline', { device_id: 'T3', scope: 'space-post', scope_target: 'h1', duration_days: 7, set_by: ME });
    answer({ status: 200, body: {} });
    set('no block in the answer', { device_id: 'T4', scope: 'space-post', scope_target: 'h1', duration_days: '2', set_by: ME });
    const list = (label: string, device: string, opts: Record<string, unknown> = {}) => st({ op: 'list', label, device, opts }, () => B.listSoftBlocks(device, auth, opts as never));
    answer({ status: 200, body: { blocks: [block('o1', { device_id: ME, reason_sealed: 'enc:pw1:kaputt' }), block('o2', { device_id: ME, reason: 'Server' })], suggestion: { stage: 2, days: 3, count30: 1, count90: 2 } } });
    list('my own: reasons opened (a broken seal reads empty)', ME);
    answer({ status: 200, body: { blocks: [block('x1', { reason: 'fremd' })], suggestion: { stage: 1, days: 1, count30: 0, count90: 0 } } });
    list('another device: as it came', 'T1', { includeInactive: true, spaceId: 'h1' });
    answer({ status: 500 });
    list('refused: failed', 'T1');
    answer({ status: 200, body: { blocks: [block('s1')] } });
    st({ op: 'listSpace', label: 'a house list' }, () => B.listSpaceSoftBlocks('T1', 'h1', auth));
    answer({ status: 200, body: { blocks: 'x' } });
    st({ op: 'listSpace', label: 'no list in the answer' }, () => B.listSpaceSoftBlocks('T1', 'h1', auth));
    answer({ status: 200, body: {} }, { status: 404 });
    st({ op: 'revoke', label: 'revoked' }, () => B.revokeSoftBlock('b/1', ME, auth));
    st({ op: 'revoke', label: 'refused' }, () => B.revokeSoftBlock('b2', ME, auth));
    const lists: Array<[string, unknown[]]> = [
      ['empty', []],
      ['the one', [block('a1', { scope: 'space-call' }), block('a2'), block('a3')]],
      ['revoked and expired first', [block('r1', { status: 'revoked' }), block('e1', { expires_at: iso(now - 1) }), block('e2', { expires_at: iso(now) }), block('a4')]],
      ['another target', [block('t1', { scope_target: 'h2' })]],
      ['an expiry that is no time stands', [block('n1', { expires_at: 'bald' })]],
      ['a null entry throws', [null, block('a5')]],
      ['a primitive entry is skipped', [5, block('a6')]],
    ];
    for (const [label, l] of lists) st({ op: 'active', label, blocks: JSON.stringify(l), scope: 'space-post', target: 'h1', at: now }, () => B.findActiveBlock(l as never, 'space-post', 'h1', now));
    for (const [t, s, c] of [['A', 'A', undefined], ['A', 'B', 'A'], ['A', 'B', 'C'], ['', '', ''], [undefined, 'B', 'B'], ['A', undefined, undefined]] as Array<[string | undefined, string | undefined, string | undefined]>) {
      st({ op: 'selfTarget', target: t ?? null, setBy: s ?? null, caller: c ?? null }, () => B.isSelfBlockTarget(t, s, c));
    }
    const KEY = 'aregoland_soft_blocks_set_from_reports';
    const reports = { r1: block('b1'), r2: block('b2', { status: 'revoked' }), r3: block('b3', { device_id: ME, set_by: ME }), r4: block('b4', { expires_at: iso(now - 1) }), r5: block('b5', { expires_at: 'bald' }), r6: null, r7: { status: 'active' }, 10: block('b10'), 2: block('b20') };
    st({ op: 'saveReports', label: 'saved through the filter', map: JSON.stringify(reports), at: now }, () => B.saveBlocksSetFromReports(reports as never, now));
    st({ op: 'loadReports', label: 'read back', at: now }, () => B.loadBlocksSetFromReports(now));
    st({ op: 'loadReports', label: 'a day later: expired', at: now + 2 * 86_400_000 }, () => B.loadBlocksSetFromReports(now + 2 * 86_400_000));
    for (const shape of [null, 'kaputt', '[]', '5', JSON.stringify(reports)]) {
      raw(KEY, shape);
      st({ op: 'loadReports', label: `shape ${String(shape).slice(0, 8)}`, at: now }, () => B.loadBlocksSetFromReports(now));
    }
    st({ op: 'saveReports', label: 'a list is no map', map: '[1]', at: now }, () => B.saveBlocksSetFromReports([1] as never, now));

    // ── Age-level actions ───────────────────────────────────────────────────
    const self = (label: string, level: unknown) => st({ op: 'selfSet', label, level }, () => F.setOwnFskLevel(identity as never, level as never));
    self('a level that is none of the five', 7);
    self('a level as text', '16');
    answer({ status: 200, body: { ok: true } });
    self('agreed', 16);
    answer({ status: 403, body: { error: 'eudi_required' } });
    self('refused with a reason', 18);
    answer({ status: 500 });
    self('refused without a body', 12);
    answer({ status: 400, body: { error: 7 } });
    self('an error that is no text', 12);
    answer({ status: 400, body: { error: null } });
    self('an error that is null', 12);
    answer('throw');
    self('offline', 12);
    const link = (label: string) => st({ op: 'link', label }, () => F.requestGuardianLink(identity as never, 'P1', 'ticket-1'));
    answer({ status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: {} });
    link('no guardian yet');
    st({ op: 'guardians', label: 'two guardians on the account, one is the parent' }, () => {
      localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, guardians: ['G1', '', 'P1', 'G2'] }));
    });
    answer({ status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: {} });
    link('the others are asked');
    const anchor = (label: string) => st({ op: 'anchor', label }, () => F.ensureChildAccountAnchor());
    raw('aregoland_identity', JSON.stringify(identity));
    anchor('no child account: nothing');

    const out: unknown[] = [];
    let before = new Map<string, string>();
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      const after = new Map<string, string>();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) as string;
        after.set(key, localStorage.getItem(key) as string);
      }
      const changed: Record<string, string | null> = {};
      for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) if (before.get(key) !== after.get(key)) changed[key] = after.get(key) ?? null;
      before = after;
      out.push({ ...step, now, error, ret: JSON.parse(JSON.stringify(ret ?? null)), requests: requests.splice(0), changed });
    }
    localStorage.clear();
    return { about: 'soft blocks and the age-level actions (card 2 / card 6.65, cover 4455 piece s)', ids: { me: ME }, steps: out };
  } finally {
    g.fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; requests: unknown[] }>;
  if (!steps.some((s) => s.op === 'set' && s.requests.length)) problems.push('account-blocks-fsk: no block was sent');
  if (steps.filter((s) => s.error).length !== 1) problems.push('account-blocks-fsk: expected one throwing step');
  return problems;
}
