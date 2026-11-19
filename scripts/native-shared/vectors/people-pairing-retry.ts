/**
 * Pairing retry and drain vectors (cover 4458, piece 4458z; card 4 4.17,
 * 371c, 448bw, 1377f, 2955bw, 456): the timing rules of
 * `src/app/lib/contact-pairing.ts`, written by the web app's own code before
 * they ran on the core —
 *
 *   * a post: 2xx ends it (`delivered` only when a boolean), 4xx ends it with
 *     the server's `error`, 5xx and no answer try again after 0.5 / 1.5 s,
 *     three times;
 *   * a pairing's background resend: its gaps, and what ends it (handed live,
 *     a final refusal, 429, 408, the job gone, the minute's posts spent);
 *   * the drain: as many posts per endpoint as the minute allows, the rest
 *     held (never a contact request, never for a touch account) and sent
 *     again when a slot frees;
 *   * the timed resend: the kinds it carries, offline it looks again later,
 *     its timer floor; none for a touch account;
 *   * an answer and a peer in the pair room end the pairing and the request;
 *     the peer's recommendations go again (not for a touch account).
 *
 * Every timer the code asks for is recorded (its delay) and fires at once, at
 * most a few per step; the clock stands still within a step. Fixed key pairs
 * as in `people-pairing.ts`. The committed file is the web app's behaviour
 * from before the switch (`core/tests/vectors_people_pairing_retry.rs`).
 */
import { T0, type Scenario, type Step, j, nowMs, play, text, withRig } from './people';
import { KEYS, readPost } from './people-pairing';

const ID = (n: string) => KEYS[n].id;
const ok = (delivered: unknown) => ({ status: 202, json: { delivered } });
const sym = (n: string) => ({ kind: 'sym-pairing', targetDeviceId: ID(n), queuedAt: T0, recipientPublicKeyJwk: KEYS[n].publicKeyJwk });
const req = (n: string) => ({ kind: 'contact-request', targetDeviceId: ID(n), queuedAt: T0 });
const share = (n: string, rec: string) => ({ kind: 'contact-share', targetDeviceId: ID(n), queuedAt: T0, recommended: { deviceId: ID(rec), displayName: 'Empfohlen', publicKeyJwk: KEYS[rec].publicKeyJwk } });
const BASE: Step[] = [{ op: 'verified' }, { op: 'contacts', list: ['K1', 'K2', 'K3', 'K4', 'KR'] }];

const SCENARIOS: Scenario[] = [
  {
    name: 'post',
    steps: [
      ...BASE,
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 500 }, { status: 503 }, ok(true)] },
      { op: 'sym', target: 'K1', retry: false, answers: [] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 502 }, { status: 404, json: { error: 'x' } }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 202 }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 200, json: { delivered: 'yes' } }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 403, json: { error: 5 } }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 500 }, { status: 500 }, { status: 500 }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 302 }, null, { status: 599 }] },
      { op: 'sym', target: 'K1', retry: false, answers: [{ status: 299, json: [1] }] },
    ],
  },
  {
    name: 'resend-loop',
    steps: [
      ...BASE,
      { op: 'sym', target: 'K1', retry: true, answers: [ok(false), ok(false), { status: 429 }] },
      { op: 'sym', target: 'K2', retry: true, answers: [ok(false), { status: 404, json: { error: 'invalid' } }] },
      { op: 'sym', target: 'K3', retry: true, answers: [ok(false), { status: 408 }] },
      { op: 'sym', target: 'K4', retry: true, answers: [ok(false), ok(false), ok(false), ok(false), ok(false), ok(false)] },
      { op: 'sym', target: 'K1', retry: true, answers: [ok(null), ok(null), ok(true)] },
      { op: 'sym', target: 'K2', retry: true, answers: [ok(false), ok(false)], drop: true },
      { op: 'sym', target: 'K3', retry: true, answers: [ok(false), { status: 500 }, { status: 500 }, { status: 500 }, ok(true)] },
    ],
  },
  {
    name: 'drain',
    steps: [
      ...BASE,
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([sym('K1'), sym('K2'), sym('K3'), sym('K4'), sym('KR'), req('K1'), req('K2'), req('K3'), req('K4'), req('KR'), share('K1', 'KR')]) },
      { op: 'flush', answers: Array.from({ length: 20 }, () => ok(false)) },
      { op: 'flush', answers: Array.from({ length: 20 }, () => ok(true)) },
    ],
  },
  {
    name: 'drain-touch',
    steps: [
      ...BASE,
      { op: 'touch' },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([sym('K1'), sym('K2'), sym('K3'), sym('K4'), sym('KR'), share('K1', 'KR')]) },
      { op: 'flush', answers: Array.from({ length: 20 }, () => ok(false)) },
      { op: 'resends', answers: [ok(true)] },
    ],
  },
  {
    name: 'resend-tick',
    steps: [
      ...BASE,
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([req('K1'), sym('K2')]) },
      { op: 'resends', answers: [ok(false), ok(false), ok(false)] },
      { op: 'stop' },
      { op: 'offline' },
      { op: 'resends', answers: [ok(true)] },
      { op: 'stop' },
    ],
  },
  {
    name: 'answers',
    steps: [
      ...BASE,
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([sym('K1'), req('K1'), share('K1', 'KR'), sym('K2'), req('K2'), { ...sym('K3'), fromIdentityId: 'P1' }]) },
      { op: 'answered', target: 'K1' },
      { op: 'answered', target: 'K3', from: 'P1' },
      { op: 'answered', target: '' },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([sym('K1'), req('K1'), share('K1', 'KR'), share('K1', 'K2'), sym('K2')]) },
      { op: 'present', target: 'K1', answers: [ok(true), ok(true)] },
      { op: 'present', target: 'K4', answers: [] },
      { op: 'touch' },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([sym('K1'), share('K1', 'KR')]) },
      { op: 'present', target: 'K1', answers: [ok(true)] },
    ],
  },
];

export async function build() {
  const OUTBOX = 'aregoland_contact_outbox';
  return withRig('people-pairing-retry-vectors-4458z', [OUTBOX], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const crypto = await import('../../../src/app/auth/crypto');
    const shareMod = await import('../../../src/app/auth/share');
    const sealing = await import('../../../src/app/lib/cross-owner-crypto');
    const pairing = await import('../../../src/app/lib/contact-pairing');
    const ident = await import('../../../src/app/auth/identity');
    const outbox = await import('../../../src/app/lib/contact-outbox');
    const g = globalThis as Record<string, unknown>;
    const realFetch = globalThis.fetch;
    const realTimeout = globalThis.setTimeout;
    const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
    const hadNavigator = Object.getOwnPropertyDescriptor(g, 'navigator');
    Object.defineProperty(g, 'location', { value: { protocol: 'https:', host: 'aregoland.test', origin: 'https://aregoland.test', href: 'https://aregoland.test/' }, configurable: true, writable: true });
    let online = true;
    Object.defineProperty(g, 'navigator', { value: { userAgent: 'node', language: 'de', get onLine() { return online; } }, configurable: true, writable: true });
    let answers: ({ status: number; json?: unknown } | null)[] = [];
    const posts: Promise<unknown>[] = [];
    const sent: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      const a = answers.shift();
      posts.push(readPost(String(url), body, crypto, shareMod, sealing).then((p) => ({ ...(p as object), answer: a === undefined ? 'offline' : a })));
      sent.push(String(url).replace(/^https?:\/\/[^/]+/, ''));
      if (!a) throw new TypeError('offline');
      return new Response(a.json === undefined ? null : JSON.stringify(a.json), { status: a.status === 299 ? 200 : a.status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    // Timers: each delay is noted; it fires at once, at most FIRES per step.
    const FIRES = 12;
    let timers: number[] = [];
    let fired = 0;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      const d = Number(ms ?? 0);
      if (d > 0) {
        timers.push(d);
        if (fired >= FIRES) return 0 as never;
        fired += 1;
      }
      return realTimeout(fn, 0);
    }) as typeof setTimeout;
    const me = (over: Record<string, unknown> = {}) => ({ deviceId: ID('ME'), displayName: 'Ich', publicKeyJwk: KEYS.ME.publicKeyJwk, privateKeyJwk: KEYS.ME.privateKeyJwk, keyType: 'jwk', createdAt: new Date(T0).toISOString(), ...over });
    const settle = async () => { for (let n = 0; n < 400; n++) await new Promise((r) => realTimeout(r, 0)); };
    try {
      const scenarios = await play(rig, SCENARIOS, (step: Step) => {
        if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
        return false;
      }, async (step: Step) => {
        if (nowMs() === T0) { online = true; localStorage.setItem('aregoland_identity', JSON.stringify(me())); }
        answers = [...((step.answers as ({ status: number; json?: unknown } | null)[] | undefined) ?? [])];
        posts.length = 0;
        sent.length = 0;
        timers = [];
        fired = 0;
        pairing.resetPairingPostsForTests();
        const t = step.target ? ID(step.target as string) : '';
        const identity = ident.loadIdentity();
        let ret: unknown = null;
        switch (step.op) {
          case 'verified': localStorage.setItem('aregoland_fsk', j({ verified: true, level: 18 })); return { ret: null };
          case 'contacts':
            localStorage.setItem('aregoland_contacts', JSON.stringify((step.list as string[]).map((n) => ({ deviceId: ID(n), displayName: `Kontakt ${n}`, publicKeyJwk: KEYS[n].publicKeyJwk, addedAt: new Date(T0).toISOString() }))));
            return { ret: null };
          case 'touch': localStorage.setItem('aregoland_identity', JSON.stringify(me({ keyType: 'webauthn', credentialId: 'cred' }))); return { ret: null };
          case 'offline': online = false; return { ret: null };
          case 'sym': {
            const p = pairing.sendSymPairing(identity, t, KEYS[step.target as string].publicKeyJwk, step.retry as boolean);
            ret = await p;
            if (step.drop) outbox.removeContactOutbox('sym-pairing', t);
            break;
          }
          case 'flush': pairing.flushContactOutbox(identity, nowMs()); break;
          case 'resends': pairing.startContactRequestResends(identity); break;
          case 'stop': pairing.stopContactRequestResends(); return { ret: null };
          case 'answered': pairing.onPairingAnswered(t, step.from as string | undefined); break;
          case 'present': pairing.onPairPeerPresent(identity, t); break;
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
        await settle();
        const named = (await Promise.all(posts)).map((p) => {
          const q = p as Record<string, unknown>;
          return { path: q.path, sealedFor: q.sealedFor, answer: q.answer };
        });
        return { ret: text(ret), extra: { posts: JSON.parse(nameIds(j(named))), timers: [...timers] } };
      });
      return { about: 'the pairing\'s post retry, background resend, drain, timed resend and the answers that end jobs (card 4, 371c/448bw/1377f/2955bw/456; cover 4458 piece z)', scenarios: JSON.parse(nameIds(j(scenarios))) };
    } finally {
      pairing.stopContactRequestResends();
      globalThis.fetch = realFetch;
      globalThis.setTimeout = realTimeout;
      if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
      if (hadNavigator) Object.defineProperty(g, 'navigator', hadNavigator); else delete g.navigator;
    }
  });
}

function nameIds(t: string): string {
  let out = t;
  for (const n of Object.keys(KEYS)) {
    out = out.split(JSON.stringify(KEYS[n].publicKeyJwk)).join(`"@${n}"`);
    out = out.split(JSON.stringify(JSON.stringify(KEYS[n].publicKeyJwk)).slice(1, -1)).join(`\\"@${n}\\"`);
    out = out.split(KEYS[n].id).join(`@${n}`);
  }
  return out;
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  if (!steps.some((s) => (s.timers as number[] | undefined)?.includes(500))) problems.push('people-pairing-retry: no backoff was asked for');
  if (!steps.some((s) => s.op === 'flush' && (s.posts as unknown[]).length > 0)) problems.push('people-pairing-retry: the drain sent nothing');
  return problems;
}
