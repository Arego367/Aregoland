/**
 * Small leftover vectors (cover 4458, piece 4458af; card 4 bans 2943/EUDI,
 * 343c the stranger switch): written by the web app's own code before these
 * rules ran on the core —
 *
 *   * a server ban (`contact-bans.ts`): never myself, the signed form
 *     `contact-ban-<op>|me|target|ts` and its endpoint, success only 2xx, a
 *     success sends the other waiting wishes, the retry run stops at the first
 *     network error and settles what is final;
 *   * the stranger switch at the server (`contact-request-policy.ts`): `allow`
 *     posts `accept: true`, the signed forms of the post and of the fetch;
 *   * the figures that stood as copies beside the core's (the declined
 *     window, the sweep's windows).
 *
 * A fixed key signs (`people-pairing.ts`'s), so each step records whether a
 * signature holds over the form the server checks. The committed file is the
 * web app's behaviour from before the switch (`core/tests/vectors_people_small_left.rs`).
 */
import { type Scenario, type Step, j, nowMs, play, text, withRig } from './people';
import { KEYS } from './people-pairing';

const ME = KEYS.ME.id;
const T = KEYS.K1.id;
const U = KEYS.K2.id;
const ok = (status: number) => ({ status });

const SCENARIOS: Scenario[] = [
  {
    name: 'bans',
    steps: [
      { op: 'ban', op2: 'set', target: ME, answers: [] },
      { op: 'ban', op2: 'set', target: '', answers: [] },
      { op: 'ban', op2: 'set', target: T, answers: [ok(503)] },
      { op: 'ban', op2: 'revoke', target: U, answers: [ok(201), ok(500)] },
      { op: 'retry', answers: [null, ok(201)] },
      { op: 'retry', answers: [ok(400), ok(204)] },
      { op: 'ban', op2: 'revoke', target: ME, answers: [ok(200)] },
      { op: 'retry', answers: [] },
    ],
  },
  {
    name: 'policy',
    steps: [
      { op: 'policy', p: 'allow', answers: [ok(200)] },
      { op: 'policy', p: 'block', answers: [ok(500)] },
      { op: 'fetch', answers: [{ status: 200, json: { accept: false } }] },
      { op: 'tables' },
    ],
  },
];

export async function build() {
  return withRig('people-small-left-vectors-4458af', ['aregoland_contact_ban_pending', 'aregoland_contact_request_policy'], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const crypto = await import('../../../src/app/auth/crypto');
    const bans = await import('../../../src/app/lib/contact-bans');
    const policy = await import('../../../src/app/lib/contact-request-policy');
    const requests = await import('../../../src/app/lib/contact-requests');
    const prune = await import('../../../src/app/lib/contact-tombstone-prune');
    const realFetch = globalThis.fetch;
    let answers: ({ status: number; json?: unknown } | null)[] = [];
    const sent: Promise<unknown>[] = [];
    const verify = (sig: unknown, canonical: string) => (typeof sig === 'string' ? crypto.verifyData(KEYS.ME.publicKeyJwk, sig, canonical).catch(() => false) : Promise.resolve(false));
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      const h = (init?.headers ?? {}) as Record<string, string>;
      const ts = body?.timestamp ?? h['x-aregoland-timestamp'];
      // The forms the server checks, as it builds them.
      const forms = [
        `contact-ban-set|${ME}|${body?.target_id}|${ts}`, `contact-ban-revoke|${ME}|${body?.target_id}|${ts}`,
        `contact-request-policy|${ME}|${body?.accept ? 1 : 0}|${ts}`, `contact-request-policy|${ME}|${ts}`,
      ];
      const sig = body?.signature ?? h['x-aregoland-signature'];
      sent.push(Promise.all(forms.map((f) => verify(sig, f))).then((r) => ({
        method: init?.method ?? 'GET', path, target: body?.target_id ?? null, accept: body?.accept ?? null,
        signs: ['ban-set', 'ban-revoke', 'policy-post', 'policy-fetch'].filter((_, i) => r[i]), timestamp: Number(ts) === nowMs(),
      })));
      const a = answers.shift();
      if (!a) throw new TypeError('offline');
      return new Response(a.json === undefined ? null : JSON.stringify(a.json), { status: a.status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    try {
      const scenarios = await play(rig, SCENARIOS, () => false, async (step: Step) => {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: KEYS.ME.publicKeyJwk, privateKeyJwk: KEYS.ME.privateKeyJwk, keyType: 'jwk' }));
        answers = [...((step.answers as ({ status: number; json?: unknown } | null)[] | undefined) ?? [])];
        sent.length = 0;
        let ret: unknown;
        switch (step.op) {
          case 'ban': ret = step.op2 === 'set' ? await bans.registerContactBan(step.target as string) : await bans.revokeContactBan(step.target as string); break;
          case 'retry': await bans.retryPendingContactBans(); ret = null; break;
          case 'policy': ret = await policy.setContactRequestPolicy(step.p as never); break;
          case 'fetch': ret = await policy.fetchContactRequestPolicy(); break;
          case 'tables': {
            const r = requests as unknown as Record<string, unknown> & { contactRequestsTables?: () => { declinedMs: number } };
            const p = prune as unknown as Record<string, unknown> & { sweepTables?: () => { sweepIntervalMs: number; heardRecentlyMs: number } };
            ret = {
              declinedMs: r.contactRequestsTables ? r.contactRequestsTables().declinedMs : r.CONTACT_REQUEST_DECLINED_MS,
              sweepIntervalMs: p.sweepTables ? p.sweepTables().sweepIntervalMs : p.SWEEP_INTERVAL_MS,
              heardRecentlyMs: p.sweepTables ? p.sweepTables().heardRecentlyMs : p.HEARD_RECENTLY_MS,
            };
            break;
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
        for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0));
        return { ret: text(ret), extra: { sent: await Promise.all(sent) } };
      });
      return { about: 'a server ban\'s wish and retry, the stranger switch at the server, the figures held twice (card 4; cover 4458 piece af)', scenarios: JSON.parse(j(scenarios).split(ME).join('@ME').split(T).join('@T').split(U).join('@U')) };
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const sent = steps.flatMap((s) => (s.sent as Array<{ signs: string[] }> | undefined) ?? []);
  return sent.length && sent.every((x) => x.signs.length === 1) ? [] : ['people-small-left: a request is not signed in exactly one form'];
}
