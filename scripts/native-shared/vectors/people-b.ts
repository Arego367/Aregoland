/**
 * People vectors, part 2 (N2, 3882b; card 4): contact requests and pairing
 * offers as the web app keeps them, written by the web app's own functions,
 * one file per stored form —
 *
 *   * `people-requests.json` — incoming requests `aregoland_contact_requests`
 *     and the declined marks `aregoland_contact_requests_declined`
 *     (`contact-requests.ts`);
 *   * `people-policy.json` — the switch „Kontakt-Anfragen von Unbekannten"
 *     `aregoland_contact_request_policy` with its push mark and the one-time
 *     default-off marker (`contact-request-policy.ts`), under the server's
 *     answers;
 *   * `people-resend.json` — the timed resend's schedule
 *     (`contact-request-resend.ts`, pure, with its random draws);
 *   * `people-outbox.json` — the sender outbox `aregoland_contact_outbox`
 *     (`contact-outbox.ts`) and the pairing's record rules of
 *     `contact-pairing.ts` (what a post's answer does to a job, which jobs go
 *     at a connect, the answer and the pair room ending them), with the
 *     requests sent;
 *   * `people-offers.json` — the pairing evidence `aregoland_pairing_offers`
 *     (`pairing-offers.ts`): issued and redeemed code secrets, asked
 *     contacts, the proof and the verdict.
 *
 * Same harness as `people.ts`: each step records what the adapter hands the
 * core from other cards (`in`), records and answers as JSON text. Since 3882b
 * these functions are adapters over the core, so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch.
 */
import {
  C1, C2, C3, C4, DAY, ME, MIN, T0, type Scenario, type Step,
  commonOps, give, iso, j, nowMs, play, problemsOf, text, throws, withRig,
} from './people';

const S1 = 'a'.repeat(64);
const S2 = 'b'.repeat(64);

/** A fetch stand-in: answers in order, past them the device is offline; every request is noted. */
function stubFetch(sent: string[], answers: () => unknown[]) {
  return (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    const what = body && 'accept' in body ? ` accept=${String(body.accept)}` : '';
    sent.push(`${init?.method ?? 'GET'} ${String(url).replace(/^https?:\/\/[^/]+/, '')}${what}`);
    const a = answers().shift() as { status: number; json?: unknown } | null | undefined;
    if (!a) throw new TypeError('offline');
    return new Response(a.json === undefined ? null : JSON.stringify(a.json), { status: a.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

const settle = async () => { for (let n = 0; n < 30; n++) await new Promise((r) => setTimeout(r, 0)); };

// ── people-requests.json ────────────────────────────────────────────────────

const req = (id: string, over: Record<string, unknown> = {}) => j({
  deviceId: id, displayName: `R ${id.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, receivedAt: T0, ...over,
});

const REQUESTS: Scenario[] = [
  {
    name: 'requests',
    steps: [
      { op: 'rLoad' },
      { op: 'rAdd', req: req(C1, { alId: 'AL-1', accountKeyJwk: { kty: 'EC' }, accountKeyCert: 'c', accountKeySignature: 's' }) },
      { op: 'rAdd', req: req(C1, { identityId: 'p1', z: 1 }) },
      { op: 'rAdd', req: req(C2) },
      { op: 'rAdd', req: req(C1, { displayName: 'Neu', receivedAt: T0 + MIN }) },
      { op: 'rLoad' },
      { op: 'rGet', id: C1 },
      { op: 'rGet', id: `${C1}@p1` },
      { op: 'rGet', id: `${C1}@` },
      { op: 'rGet', id: '@p1' },
      { op: 'rGet', id: 'nope' },
      { op: 'entryId', req: req(C1) },
      { op: 'entryId', req: req(C1, { identityId: 'p1' }) },
      { op: 'entryId', req: req(C1, { identityId: '' }) },
      { op: 'rRemove', id: C1, identityId: 'p1' },
      { op: 'rRemove', id: C1, identityId: 'p1' },
      { op: 'rRemove', id: C2 },
      { op: 'rLoad' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '', '{}', '5', 'null', '[null]', '[1,"x",{"deviceId":"c3c3c3c3c3c3"},{"deviceId":"c3c3c3c3c3c3","identityId":null}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_requests', value },
        { op: 'rLoad' },
        { op: 'rGet', id: C1 },
        { op: 'rAdd', req: req(C2) },
        { op: 'raw', key: 'aregoland_contact_requests', value },
        { op: 'rRemove', id: C1 },
      ]),
    ],
  },
  {
    name: 'declined',
    steps: [
      { op: 'declined', id: C1 },
      { op: 'decline', id: C1 },
      { op: 'declined', id: C1 },
      { op: 'decline', id: '' },
      { op: 'declined', id: C1, now: T0 + 30 * DAY },
      { op: 'declined', id: C1, now: T0 + 30 * DAY + 1 },
      { op: 'decline', id: C2, now: T0 + 31 * DAY },
      { op: 'declined', id: C2, now: T0 + 31 * DAY + MIN },
      ...['kaputt', '[]', 'null', '{"c3c3c3c3c3c3":"x","d4d4d4d4d4d4d4d4d4d4d4d4":1792584000000}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_requests_declined', value },
        { op: 'declined', id: C2 },
        { op: 'decline', id: C3 },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'rAdd', req: req(C1) },
      { op: 'full', on: true },
      { op: 'rAdd', req: req(C2) },
      { op: 'rLoad' },
      { op: 'rRemove', id: C1 },
      { op: 'decline', id: C4 },
      { op: 'declined', id: C4 },
      { op: 'full', on: false },
      { op: 'rLoad' },
    ],
  },
];

export const requests = {
  async build() {
    return withRig('people-requests-3882b', ['aregoland_contact_requests', 'aregoland_contact_requests_declined'], async (rig) => {
      const r = await import('../../../src/app/lib/contact-requests');
      const scenarios = await play(rig, REQUESTS, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'rLoad': return { ret: text(r.loadContactRequests()) };
          case 'rGet': return { ret: text(r.getContactRequest(step.id as string)) };
          case 'rAdd': return { ret: text(r.addContactRequest(JSON.parse(step.req as string))) };
          case 'rRemove': return { ret: text(step.identityId === undefined ? r.removeContactRequest(step.id as string) : r.removeContactRequest(step.id as string, step.identityId as string)) };
          case 'entryId': return { ret: text(r.contactRequestEntryId(JSON.parse(step.req as string))) };
          case 'decline': return { ret: text(r.markContactRequestDeclined(step.id as string)) };
          case 'declined': return { ret: text(r.isContactRequestDeclined(step.id as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: incoming contact requests and the declined marks (3882b)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof requests.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-requests', [['no step throws', throws], ['no request was declined', (s) => s.op === 'declined' && s.ret === 'true']]);
  },
};

// ── people-policy.json ──────────────────────────────────────────────────────

const POLICY_KEYS = [
  'aregoland_contact_request_policy',
  'aregoland_contact_request_policy_push_pending',
  'aregoland_contact_request_default_off_v1',
  'aregoland_app_setting_at_contact_request_policy',
] as const;

const fsk = (level: number) => ({ op: 'raw', key: 'aregoland_fsk', value: j({ level, verified: true, method: 'eudi' }) });

const POLICY: Scenario[] = [
  {
    name: 'switch',
    steps: [
      { op: 'identity', deviceId: ME },
      fsk(18),
      { op: 'pRead' },
      { op: 'pLoad' },
      fsk(6),
      { op: 'pLoad' },
      fsk(12),
      { op: 'pSet', p: 'block', answers: [{ status: 200 }] },
      { op: 'pRead' },
      { op: 'pSet', p: 'allow', answers: [{ status: 500 }] },
      { op: 'pLoad' },
      { op: 'pPush', answers: [null] },
      { op: 'pRetry', answers: [{ status: 403 }] },
      { op: 'pRetry', answers: [{ status: 204 }] },
      { op: 'pRetry', answers: [] },
      { op: 'pFetch', answers: [{ status: 200, json: { accept: false } }, { status: 200 }] },
      { op: 'pFetch', answers: [{ status: 200, json: { accept: true } }] },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'allow' },
      { op: 'pFetch', answers: [{ status: 200, json: { accept: false } }] },
      { op: 'pFetch', answers: [{ status: 404 }] },
      { op: 'pFetch', answers: [{ status: 200, json: {} }] },
      { op: 'raw', key: 'aregoland_contact_request_policy_push_pending', value: '1' },
      { op: 'pFetch', answers: [{ status: 200, json: { accept: false } }, { status: 500 }] },
      { op: 'identity', deviceId: null },
      { op: 'pSet', p: 'block', answers: [] },
      { op: 'pPush', answers: [] },
      { op: 'pFetch', answers: [] },
    ],
  },
  {
    name: 'remote-and-migration',
    steps: [
      { op: 'pApply', value: '"block"' },
      { op: 'pApply', value: '"allow"' },
      { op: 'raw', key: 'aregoland_app_setting_at_contact_request_policy', value: '2026-10-21T12:00:00.000Z' },
      { op: 'pApply', value: '"allow"' },
      { op: 'pApply', value: '"allow"' },
      { op: 'pApply', value: '"maybe"' },
      { op: 'pApply', value: '5' },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'BLOCK' },
      { op: 'pRead' },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'allow' },
      { op: 'pDrop' },
      { op: 'pRead' },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'allow' },
      { op: 'pDrop' },
      { op: 'raw', key: 'aregoland_contact_request_default_off_v1', value: null },
      { op: 'raw', key: 'aregoland_contact_request_policy_push_pending', value: '1' },
      { op: 'pDrop' },
      { op: 'pRead' },
      { op: 'raw', key: 'aregoland_contact_request_default_off_v1', value: null },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'block' },
      { op: 'pDrop' },
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'full', on: true },
      { op: 'pApply', value: '"block"' },
      { op: 'pRead' },
      { op: 'pSet', p: 'allow', answers: [{ status: 500 }] },
      { op: 'pDrop' },
      { op: 'full', on: false },
      { op: 'pRead' },
    ],
  },
];

export const policy = {
  async build() {
    return withRig('people-policy-3882b', POLICY_KEYS, async (rig) => {
      const crypto = await import('../../../src/app/auth/crypto');
      const p = await import('../../../src/app/lib/contact-request-policy');
      const lock = await import('../../../src/app/lib/child-lock');
      const keys = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
      const realFetch = globalThis.fetch;
      let answers: unknown[] = [];
      const sent: string[] = [];
      globalThis.fetch = stubFetch(sent, () => answers);
      try {
        const scenarios = await play(rig, POLICY, commonOps(rig, () => ({ displayName: 'Ich', ...keys, createdAt: iso(T0) })), async (step) => {
          answers = [...((step.answers as unknown[] | undefined) ?? [])];
          sent.length = 0;
          const inn = give({ self: lock.isChildSelfDetermined() });
          let ret: unknown;
          switch (step.op) {
            case 'pRead': ret = p.readContactRequestPolicySetting(); break;
            case 'pLoad': ret = p.loadContactRequestPolicy(); break;
            case 'pDrop': ret = p.dropMirroredRequestDefaultOnce(); break;
            case 'pApply': ret = p.internalApplyContactRequestPolicy(JSON.parse(step.value as string)); break;
            case 'pSet': ret = await p.setContactRequestPolicy(step.p as 'allow' | 'block'); break;
            case 'pPush': ret = await p.pushContactRequestPolicyToServer(); break;
            case 'pRetry': ret = await p.retryPendingContactRequestPolicyPush(); break;
            case 'pFetch': ret = await p.fetchContactRequestPolicy(); break;
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
          await settle();
          return { in: inn, ret: text(ret), extra: { sent: [...sent] } };
        });
        return { about: 'People: the switch „Kontakt-Anfragen von Unbekannten" (3882b)', scenarios };
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof policy.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-policy', [['the push never failed', (s) => s.op === 'pSet' && s.ret === 'false']]);
  },
};

// ── people-resend.json ──────────────────────────────────────────────────────

interface PlanCase { pending: string[]; track: [string, { attempt: number; nextAt: number }][]; now: number; recent: number[]; rands: number[] }

const PLAN_CASES: PlanCase[] = [
  { pending: [], track: [], now: T0, recent: [], rands: [] },
  { pending: ['a', 'b'], track: [], now: T0, recent: [], rands: [0, 0.999] },
  { pending: ['a', 'b', 'a'], track: [['a', { attempt: 0, nextAt: T0 }], ['gone', { attempt: 3, nextAt: T0 }]], now: T0, recent: [], rands: [0.5, 0.25, 0.75] },
  { pending: ['a', 'b', 'c', 'd', 'e'], track: [['a', { attempt: 1, nextAt: T0 - 5 }], ['b', { attempt: 4, nextAt: T0 - 9 }], ['c', { attempt: 9, nextAt: T0 - 1 }], ['d', { attempt: 2, nextAt: T0 }], ['e', { attempt: 0, nextAt: T0 - 9 }]], now: T0, recent: [T0 - 59_000, T0 - 30_000], rands: [0.1, 0.2, 0.3, 0.4, 0.5] },
  { pending: ['a'], track: [['a', { attempt: 0, nextAt: T0 }]], now: T0, recent: [T0 - 10_000, T0 - 20_000, T0 - 30_000, T0 - 40_000], rands: [] },
  { pending: ['a', 'b'], track: [['a', { attempt: 2, nextAt: T0 - 1 }], ['b', { attempt: 2, nextAt: T0 - 2 }]], now: T0, recent: [T0 - 60_000, T0 - 59_999, T0 + 5, T0 - 1, T0 - 2], rands: [Number.NaN, 2] },
  { pending: ['x@p1', 'x'], track: [['x', { attempt: -3, nextAt: T0 + 1 }]], now: T0, recent: [], rands: [-1] },
];

const DELAY_CASES: [number, number][] = [[0, 0], [0, 1], [0, 0.5], [1, 0.3], [4, 0.9], [7, 0.1], [-2, 0.5], [2, Number.NaN], [3, Number.POSITIVE_INFINITY], [2.5, 0.5]];
const BUDGET_CASES: [number[], number][] = [
  [[], T0], [[T0], T0], [[T0 - 60_000, T0 - 59_999, T0 - 1, T0], T0], [[T0 + 1, T0 - 10, T0 - 20, T0 - 30, T0 - 40], T0], [[T0 - 5, T0 - 4, T0 - 3, T0 - 2, T0 - 1], T0],
];

export const resend = {
  async build() {
    return withRig('people-resend-3882b', [], async () => {
      const r = await import('../../../src/app/lib/contact-request-resend');
      return {
        about: 'People: the timed resend schedule of contact requests (3882b)',
        // 4458z: the constants are read from the core since (`contactRequestResendTables`); before, they were the file's own.
        tables: (() => { const m = r as unknown as Record<string, unknown> & { contactRequestResendTables?: () => { steps: number[]; jitter: number; maxPerMin: number } }; const t = m.contactRequestResendTables?.(); return t ? { steps: [...t.steps], jitter: t.jitter, maxPerMin: t.maxPerMin } : { steps: [...(m.CONTACT_REQUEST_RESEND_STEPS_MS as number[])], jitter: m.CONTACT_REQUEST_RESEND_JITTER, maxPerMin: m.CONTACT_REQUEST_RESEND_MAX_PER_MIN }; })(),
        delays: DELAY_CASES.map(([attempt, rand]) => ({ attempt, rand: String(rand), ms: r.contactRequestResendDelay(attempt, rand) })),
        budgets: BUDGET_CASES.map(([recent, now]) => ({ recent, now, budget: r.postBudget(recent, now), freesAt: r.postSlotFreesAt(recent, now) })),
        plans: PLAN_CASES.map((c) => {
          const rands = [...c.rands];
          let drawn = 0;
          const plan = r.planContactRequestResends(c.pending, new Map(c.track), c.now, c.recent, () => { drawn++; return rands.length ? rands.shift() as number : 0.5; });
          return { ...c, trackIn: c.track, rands: c.rands.map(String), drawn, due: plan.due, track: [...plan.track.entries()], wakeAt: plan.wakeAt };
        }),
      };
    });
  },
  async check(doc: Awaited<ReturnType<typeof resend.build>>): Promise<string[]> {
    return doc.plans.some((p) => p.due.length > 0) ? [] : ['people-resend: no plan sends anything'];
  },
};

// ── people-outbox.json ──────────────────────────────────────────────────────

const job = (kind: string, target: string, over: Record<string, unknown> = {}) => j({ kind, targetDeviceId: target, queuedAt: T0, ...over });

const OUTBOX: Scenario[] = [
  {
    name: 'store',
    steps: [
      { op: 'oLoad' },
      { op: 'oAdd', item: job('contact-request', C1, { targetDisplayName: 'Anna', spaceId: 'h1' }) },
      { op: 'oAdd', item: job('contact-request', C1, { queuedAt: T0 + MIN, spaceId: 'h2', wokeAt: 5 }) },
      { op: 'oAdd', item: job('contact-request', C1, { fromIdentityId: 'p1' }) },
      { op: 'oAdd', item: job('sym-pairing', C2, { recipientPublicKeyJwk: { kty: 'EC' }, queuedAt: 0 }) },
      { op: 'oAdd', item: job('contact-share', C3, { recommended: { deviceId: C4, displayName: 'Vier' }, triesUntil: T0 + 10 * MIN }) },
      { op: 'oLoad' },
      { op: 'oFor', target: C1 },
      { op: 'oFor', target: C1, from: 'p1' },
      { op: 'oJobKey', item: job('x', C1, { fromIdentityId: 'p1' }) },
      { op: 'oJobKey', item: job('x', C1) },
      { op: 'oSpaces' },
      { op: 'oTargets' },
      { op: 'oWake', kind: 'contact-request', target: C1 },
      { op: 'oWake', kind: 'contact-request', target: C1 },
      { op: 'oWake', kind: 'contact-request', target: C1, now: T0 + DAY + 20 * MIN },
      { op: 'oWake', kind: 'sym-pairing', target: 'nope' },
      { op: 'oWake', kind: 'contact-share', target: C3, now: T0 + 11 * MIN },
      { op: 'oRunning', now: T0 + 11 * MIN },
      { op: 'oEnded', now: T0 + 11 * MIN },
      { op: 'oEnded', now: T0 + 12 * MIN },
      { op: 'oRestart', kind: 'contact-share', target: C3 },
      { op: 'oRestart', kind: 'contact-share', target: 'nope' },
      { op: 'oDeadlines' },
      { op: 'oDeadlines', target: C1, until: T0 + 30 * MIN },
      { op: 'oDeadlines', target: C1, until: T0 + 60 * MIN },
      { op: 'oDeadlines', until: T0 + 20 * MIN },
      { op: 'oRemove', kind: 'contact-request', target: C1 },
      { op: 'oRemove', kind: 'contact-request', target: C1 },
      { op: 'oRemove', kind: 'contact-request', target: C1, from: 'p1' },
      { op: 'oLoad' },
    ],
  },
  {
    name: 'cap',
    steps: [
      { op: 'raw', key: 'aregoland_contact_outbox', value: j(Array.from({ length: 50 }, (_, i) => ({ kind: 'contact-request', targetDeviceId: `t${i}`, queuedAt: T0, triesUntil: i % 7 === 0 ? T0 - 1 : T0 + DAY }))) },
      { op: 'oAdd', item: job('sym-pairing', 'neu1') },
      { op: 'oAdd', item: job('sym-pairing', 'neu2') },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j(Array.from({ length: 51 }, (_, i) => ({ kind: 'contact-share', targetDeviceId: `s${i}`, queuedAt: T0, triesUntil: T0 + DAY }))) },
      { op: 'oAdd', item: job('sym-pairing', 'neu3') },
      { op: 'oLoad' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '{}', 'null', '[null,1,{"kind":"x"},{"targetDeviceId":5,"kind":"x"},{"targetDeviceId":"a","kind":7},{"targetDeviceId":"a","kind":"contact-request","triesUntil":"x"},{"targetDeviceId":"b","kind":"contact-request","triesUntil":null,"fromIdentityId":""}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_outbox', value },
        { op: 'oLoad' },
        { op: 'oRunning' },
        { op: 'oTargets' },
        { op: 'oDeadlines' },
        { op: 'raw', key: 'aregoland_contact_outbox', value },
        { op: 'oAdd', item: job('contact-request', 'a') },
      ]),
    ],
  },
  {
    name: 'pairing',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'pSym', target: C1, answers: [{ status: 202, json: { delivered: true } }] },
      { op: 'pSym', target: C1, answers: [{ status: 202, json: { delivered: false } }] },
      { op: 'pSym', target: C2, answers: [{ status: 202, json: { delivered: null } }] },
      { op: 'pSym', target: C2, answers: [{ status: 202 }] },
      { op: 'pSym', target: C3, answers: [{ status: 429 }] },
      { op: 'pSym', target: C3, answers: [{ status: 429 }] },
      { op: 'pSym', target: C4, answers: [{ status: 408 }] },
      { op: 'pSym', target: C4, answers: [{ status: 403, json: { error: 'requests_disabled' } }] },
      { op: 'oLoad' },
      { op: 'pSym', target: 'f6f6f6f6f6f6', answers: [{ status: 503 }, { status: 503 }, { status: 503 }] },
      { op: 'pSym', target: 'a7a7a7a7a7a7', answers: [] },
      { op: 'oLoad' },
      { op: 'pAnswered', peer: C1 },
      { op: 'pAnswered', peer: C2, from: 'p1' },
      { op: 'pAnswered', peer: '' },
      { op: 'oAdd', item: job('contact-share', C2, { recommended: { deviceId: C4, displayName: 'Vier', publicKeyJwk: null } }) },
      { op: 'pPresent', peer: C2, answers: [] },
      { op: 'pPresent', peer: 'nope', answers: [] },
      { op: 'oLoad' },
    ],
  },
  {
    name: 'drain',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([
        { kind: 'sym-pairing', targetDeviceId: C1, queuedAt: T0 - DAY, recipientPublicKeyJwk: '@PUB' },
        { kind: 'sym-pairing', targetDeviceId: C2, queuedAt: T0, ohneAuskunftAt: T0 - MIN, recipientPublicKeyJwk: '@PUB' },
        { kind: 'contact-share', targetDeviceId: C3, queuedAt: T0, ohneAuskunftAt: T0 - MIN, recommended: { deviceId: C4, displayName: 'V' } },
        { kind: 'contact-share', targetDeviceId: C4, queuedAt: T0, ohneAuskunftAt: T0 - 2 * DAY, recommended: { deviceId: C3, displayName: 'D' } },
        { kind: 'sym-pairing', targetDeviceId: 'f6f6f6f6f6f6', queuedAt: T0 - 9 * DAY, recipientPublicKeyJwk: '@PUB' },
      ]) },
      { op: 'pFlush', answers: [{ status: 202, json: { delivered: true } }, { status: 202, json: { delivered: null } }, { status: 202, json: { delivered: false } }, { status: 202, json: { delivered: false } }] },
      { op: 'oLoad' },
      { op: 'pFlush', answers: [{ status: 202, json: { delivered: true } }, { status: 202, json: { delivered: true } }, { status: 202, json: { delivered: true } }] },
      { op: 'oLoad' },
    ],
  },
];

export const outbox = {
  async build() {
    return withRig('people-outbox-3882b', ['aregoland_contact_outbox'], async (rig) => {
      const crypto = await import('../../../src/app/auth/crypto');
      const o = await import('../../../src/app/lib/contact-outbox');
      const pairing = await import('../../../src/app/lib/contact-pairing');
      const ident = await import('../../../src/app/auth/identity');
      const keys = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
      const peer = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
      const PUB = j(peer.publicKeyJwk);
      const realFetch = globalThis.fetch;
      let answers: unknown[] = [];
      const sent: string[] = [];
      globalThis.fetch = stubFetch(sent, () => answers);
      const g = globalThis as Record<string, unknown>;
      const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
      Object.defineProperty(g, 'location', { value: { protocol: 'https:', host: 'aregoland.test', origin: 'https://aregoland.test', href: 'https://aregoland.test/' }, configurable: true, writable: true });
      const sub = (t: string) => t.replace(/"@PUB"/g, PUB);
      try {
        const scenarios = await play(rig, OUTBOX, (step) => {
          if (step.op === 'raw' && typeof step.value === 'string') step = { ...step, value: sub(step.value) };
          return commonOps(rig, () => ({ displayName: 'Ich', ...keys, createdAt: iso(T0) }))(step);
        }, async (step) => {
          answers = [...((step.answers as unknown[] | undefined) ?? [])];
          sent.length = 0;
          pairing.resetPairingPostsForTests();
          const now = (step.now as number | undefined) ?? nowMs();
          let ret: unknown;
          switch (step.op) {
            case 'oLoad': ret = o.loadContactOutbox(); break;
            case 'oAdd': ret = o.addContactOutbox(JSON.parse(sub(step.item as string))); break;
            case 'oRemove': ret = o.removeContactOutbox(step.kind as never, step.target as string, step.from as string | undefined); break;
            case 'oFor': ret = o.getContactOutboxForTarget(step.target as string, step.from as string | undefined); break;
            case 'oJobKey': ret = o.contactOutboxJobKey(JSON.parse(step.item as string)); break;
            case 'oSpaces': ret = o.contactOutboxSpaces(); break;
            case 'oTargets': ret = o.contactOutboxTargets(); break;
            case 'oWake': ret = o.claimContactOutboxWake(step.kind as never, step.target as string, now, step.from as string | undefined); break;
            case 'oRunning': ret = o.laufendeContactOutbox(now); break;
            case 'oEnded': ret = o.noteEndedContactOutbox(now); break;
            case 'oRestart': ret = o.restartContactOutboxTries(step.kind as never, step.target as string, now, step.from as string | undefined); break;
            case 'oDeadlines': ret = o.setContactOutboxDeadlines(step.target as string | undefined, step.until as number | undefined, now); break;
            case 'pSym': ret = await pairing.sendSymPairing(ident.loadIdentity(), step.target as string, peer.publicKeyJwk, false); break;
            case 'pAnswered': ret = pairing.onPairingAnswered(step.peer as string, step.from as string | undefined); break;
            case 'pPresent': ret = pairing.onPairPeerPresent(ident.loadIdentity(), step.peer as string); break;
            case 'pFlush': ret = pairing.flushContactOutbox(ident.loadIdentity(), now); break;
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
          await settle();
          // The drain and the 5xx backoff run on timers of their own; let them end.
          if (step.op === 'pFlush' || step.op === 'pSym') await new Promise((r) => setTimeout(r, 7000));
          return { ret: text(ret), extra: { sent: [...sent] } };
        });
        return { about: 'People: the contact sender outbox and the pairing record rules (3882b)', peer: PUB, scenarios };
      } finally {
        globalThis.fetch = realFetch;
        if (hadLocation) Object.defineProperty(g, 'location', hadLocation);
        else delete g.location;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof outbox.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-outbox', [['no pairing was sent', (s) => s.op === 'pSym' && s.ret === 'true']]);
  },
};

// ── people-offers.json ──────────────────────────────────────────────────────

const OFFERS: Scenario[] = [
  {
    name: 'evidence',
    steps: [
      { op: 'mint' },
      { op: 'mint' },
      { op: 'redeemedFor', issuer: C1 },
      { op: 'remember', issuer: C1, k: j(S1) },
      { op: 'remember', issuer: C1, k: j(S2) },
      { op: 'remember', issuer: '', k: j(S1) },
      { op: 'remember', issuer: C2, k: j('A'.repeat(64)) },
      { op: 'remember', issuer: C2, k: '5' },
      { op: 'redeemedFor', issuer: C1 },
      { op: 'redeemedFor', issuer: '' },
      { op: 'proof', k: S1, sender: ME, target: C1 },
      { op: 'asked', target: C3 },
      { op: 'asked', target: C3, by: 'p1dev' },
      { op: 'asked', target: C3 },
      { op: 'asked', target: '' },
      { op: 'judge', sender: C3, my: ME, proof: 'null' },
      { op: 'judge', sender: C3, my: 'p1dev', proof: 'null' },
      { op: 'judge', sender: C4, my: ME, proof: 'null' },
      { op: 'judge', sender: '', my: ME, proof: 'null' },
      { op: 'judgeIssued', at: 0, sender: C4, my: ME },
      { op: 'judgeIssued', at: 0, sender: C4, my: ME },
      { op: 'judgeIssued', at: 0, sender: C2, my: ME },
      { op: 'judgeIssued', at: 1, sender: C2, my: ME },
      { op: 'judge', sender: C2, my: ME, proof: j('f'.repeat(64)) },
      { op: 'judge', sender: C2, my: ME, proof: j('F'.repeat(64)) },
      { op: 'adopt', raw: j({ asked: [{ target: C1, at: T0 }, { target: C3, at: T0 - 40 * DAY }, { target: 5, at: T0 }], issued: [{ k: 'c'.repeat(64), at: T0 }, { k: 'short', at: T0 }], redeemed: [{ issuer: C4, k: 'd'.repeat(64), at: T0 }] }), by: 'p1dev' },
      { op: 'adopt', raw: j({ asked: [{ target: C1, at: T0 }] }), by: 'p1dev' },
      { op: 'adopt', raw: 'null', by: 'p1dev' },
      { op: 'adopt', raw: '{}', by: '' },
      { op: 'judge', sender: C1, my: 'p1dev', proof: 'null' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '[]', 'null', '5', j({ issued: [{ k: S1, at: T0 }, { k: S1, at: T0 - 9 * DAY }, { k: 'x', at: T0 }, null], redeemed: [{ issuer: C1, k: S2, at: '1' }, { issuer: '', k: S2, at: T0 }], asked: 'nope', extra: 1 })].flatMap((value) => [
        { op: 'raw', key: 'aregoland_pairing_offers', value },
        { op: 'redeemedFor', issuer: C1 },
        { op: 'judge', sender: C3, my: ME, proof: 'null' },
        { op: 'asked', target: C4 },
      ]),
      { op: 'raw', key: 'aregoland_pairing_offers', value: j({ issued: Array.from({ length: 502 }, (_, i) => ({ k: (i % 16).toString(16).repeat(64), at: T0 })), redeemed: [], asked: Array.from({ length: 201 }, (_, i) => ({ target: `t${i}`, at: T0 })) }) },
      { op: 'asked', target: 'neu' },
    ],
  },
];

export const offers = {
  async build() {
    return withRig('people-offers-3882b', ['aregoland_pairing_offers'], async (rig) => {
      const o = await import('../../../src/app/lib/pairing-offers');
      const keysMod = await import('../../../src/app/lib/identities/keys');
      const minted: string[] = [];
      const scenarios = await play(rig, OFFERS, commonOps(rig, () => ({})), async (step) => {
        const now = nowMs();
        switch (step.op) {
          case 'mint': { const k = o.mintIssuedPairingKey(now); minted.push(k); return { ret: text(k) }; }
          case 'remember': return { ret: text(o.rememberRedeemedPairingKey(step.issuer as string, JSON.parse(step.k as string), now)) };
          case 'redeemedFor': return { ret: text(o.redeemedPairingKeyFor(step.issuer as string, now)) };
          case 'asked': return { ret: text(o.noteAskedContact(step.target as string, now, step.by as string | undefined)) };
          case 'adopt': return { ret: text(o.adoptAskedNotes(JSON.parse(step.raw as string), step.by as string)) };
          case 'proof': return { ret: text(await o.pairingProof(step.k as string, step.sender as string, step.target as string)) };
          case 'judge': {
            const inn = give({ further: !!keysMod.furtherIdentityOfDevice(step.my as string) });
            return { in: inn, ret: text(await o.judgePairing(step.sender as string, step.my as string, JSON.parse(step.proof as string), now)) };
          }
          case 'judgeIssued': {
            // The proof of one of my minted codes, as a redeemer computes it.
            const proof = await o.pairingProof(minted[step.at as number], step.sender as string, step.my as string);
            const inn = give({ further: !!keysMod.furtherIdentityOfDevice(step.my as string), proof });
            return { in: inn, ret: text(await o.judgePairing(step.sender as string, step.my as string, proof, now)) };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the pairing evidence aregoland_pairing_offers (3882b)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof offers.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-offers', [['no code proof was accepted', (s) => s.ret === '"code"'], ['no ask was accepted', (s) => s.ret === '"asked"']]);
  },
};

export type { Step };
