/**
 * Pairing send vectors (cover 4458, piece 4458y; card 4 4.17 pairing, 343a
 * request, 343b recommendation, 366x/374 sealed names, 1859 pairing proof,
 * 3711 the asked-for-key window): the send paths of
 * `src/app/lib/contact-pairing.ts`, written by the web app's own code before
 * their rules ran on the core —
 *
 *   * a contact request: the unverified-account wall and the guardian's
 *     exception, which key seals it (learned, handed, saved — each checked
 *     against the target id), the house it comes from (or the queued job's),
 *     queued without a key, the wake, the answer (`requests_disabled`);
 *   * a recommendation: a locked child, the target's key, my name only when
 *     the target may see it, the recommended key (handed, contact, learned)
 *     and AL-ID;
 *   * a pairing: the saved contact's key when the job has none, the proof of
 *     a redeemed code, the background resend after `delivered:false`/`null`;
 *   * what goes out: the server sees no name (payload stripped), the sealed
 *     content (decrypted here with the recipient's key), the house, a 24-hour
 *     payload; the outbox after each step.
 *
 * Fixed key pairs (made once with WebCrypto), so the ids are fixed; a
 * signature is recorded as whether it holds, a sealed blob as whom it opens
 * for and what it says. Each step also records the facts the core is handed
 * (`facts`). The committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_people_pairing.rs`).
 */
import { T0, type Scenario, type Step, j, nowMs, play, text, withRig } from './people';

export const KEYS = {"ME":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"OQO-Jh65anUnqjignX7HJy_mS4YLZvpILbjkcdJr6mk","y":"LvKvdiK2YKvUASdTv5l__92-W0OOXvpnYoNm9vk-5F8","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"OQO-Jh65anUnqjignX7HJy_mS4YLZvpILbjkcdJr6mk","y":"LvKvdiK2YKvUASdTv5l__92-W0OOXvpnYoNm9vk-5F8","crv":"P-256","d":"zrHL--msYCw0VZYEl414UnGYUxl1TRGmtgvGdnRcN68"},"id":"ee0f4ec7238440e6bfe50873"},"K1":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"KQ8vu0-AnOR_GNebnWcxmXVp0Y9sV5Cj0pyt8bUYrAE","y":"9W2_dliS7XTLTfGs9IPkwCGzaXvU5YpMigM368TcCHg","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"KQ8vu0-AnOR_GNebnWcxmXVp0Y9sV5Cj0pyt8bUYrAE","y":"9W2_dliS7XTLTfGs9IPkwCGzaXvU5YpMigM368TcCHg","crv":"P-256","d":"N1fFAWwEqjWRlp9CwbcovUuvCJzXesBUFkUUnhfE_qI"},"id":"d3a48f4942e57cf3e6a0edc2"},"K2":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"vXoeE2ZeSaRMkLglyAsS-PmvFxeS7QLUPImhLZH4Vns","y":"f_2KaD8seFs4HenAUiDIn0MVKcxEnHVvq6HPMnLDGA8","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"vXoeE2ZeSaRMkLglyAsS-PmvFxeS7QLUPImhLZH4Vns","y":"f_2KaD8seFs4HenAUiDIn0MVKcxEnHVvq6HPMnLDGA8","crv":"P-256","d":"mjfwLI0diK-04pGj-t6E4Fvpx59HoRp-8VDBn-VbSUA"},"id":"6b4c745aab53615386e5d23a"},"K3":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"o87t3gIyOggOSBqxQ2F6dSSH2elA61ozK6Z3APDNkZI","y":"GLbkOQ5d6fFo4gShBqtJeXpDggWgQF49hlbqNW0W4kw","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"o87t3gIyOggOSBqxQ2F6dSSH2elA61ozK6Z3APDNkZI","y":"GLbkOQ5d6fFo4gShBqtJeXpDggWgQF49hlbqNW0W4kw","crv":"P-256","d":"oZA08J2hz3T5MTRWpMPptudQGW9n4vgHD_gteRNgL0Q"},"id":"19862b65b76a8af81dce0598"},"K4":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"y3fXRtc_cjOBsmBrhdYUJXQTmx_Bt7fF73UAhFfDa8M","y":"ARL7i3QCaRU0j3Xfp1qQ-clF0Qd5FUJ1bKh9RNoR56M","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"y3fXRtc_cjOBsmBrhdYUJXQTmx_Bt7fF73UAhFfDa8M","y":"ARL7i3QCaRU0j3Xfp1qQ-clF0Qd5FUJ1bKh9RNoR56M","crv":"P-256","d":"HtTq-ztY0XFe0EP0JSokFeFlG7sGE_HzK3aLVffs1So"},"id":"acb8afb1c363f924bafa2120"},"KR":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"sUc4-Yf-7f0XVEe5A-XiS6L0yergUZRjIQZmIHRJ3UI","y":"eurqGMYM5U1FTweO8erRn4sz51pZN5_tcBLMzytKVGs","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"sUc4-Yf-7f0XVEe5A-XiS6L0yergUZRjIQZmIHRJ3UI","y":"eurqGMYM5U1FTweO8erRn4sz51pZN5_tcBLMzytKVGs","crv":"P-256","d":"H12CziX481T2GNkJX5MoHVBW-MoxLNEDWNSlFLV63oQ"},"id":"2a85af6d16dd9af0f5f8f72e"},"KX":{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"XqGud7j2L4dYqJ44eFApYv-I2gfYud67YNFmywz79w4","y":"Tjbow3VsiPDHj6n5geiOUoIGv2Eyx5oz0HkG8d90tpo","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"XqGud7j2L4dYqJ44eFApYv-I2gfYud67YNFmywz79w4","y":"Tjbow3VsiPDHj6n5geiOUoIGv2Eyx5oz0HkG8d90tpo","crv":"P-256","d":"v4T3J938jzc20XBIy2Ddu0K6SjwQexOOaPOj6K1dEm0"},"id":"c7a40414f6fedd15d1eb5d24"}} as Record<string, { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; id: string }>;
const ID = (n: string) => KEYS[n].id;
const VERIFIED = j({ verified: true, level: 18 });
const contact = (n: string, over: Record<string, unknown> = {}) => ({ deviceId: ID(n), displayName: `Kontakt ${n}`, publicKeyJwk: KEYS[n].publicKeyJwk, addedAt: new Date(T0).toISOString(), ...over });
const ok = (delivered: unknown) => ({ status: 202, json: { delivered } });

const SCENARIOS: Scenario[] = [
  {
    name: 'request',
    steps: [
      { op: 'req', target: 'K1', answers: [ok(true)] },
      { op: 'approve', target: 'K1' },
      { op: 'req', target: 'K1', answers: [ok(true)] },
      { op: 'verified' },
      { op: 'contacts', list: [['K1'], ['K4', { publicKeyJwk: {} }]] },
      { op: 'req', target: 'K1', answers: [ok(true)] },
      { op: 'req', target: 'K1', space: 'S1', answers: [ok(false), { status: 202 }] },
      { op: 'req', target: 'K1', answers: [ok(null)] },
      { op: 'req', target: 'K1', fromOutbox: true, answers: [ok(true)] },
      { op: 'learn', target: 'K2' },
      { op: 'req', target: 'K2', answers: [ok(false), { status: 202 }] },
      { op: 'req', target: 'K2', answers: [ok(false)] },
      { op: 'req', target: 'K3', handed: 'K3', answers: [{ status: 403, json: { error: 'requests_disabled' } }] },
      { op: 'req', target: 'K3', handed: 'K1', answers: [] },
      { op: 'req', target: 'K4', answers: [] },
      { op: 'req', target: 'K4', space: 'S2', answers: [] },
      { op: 'req', target: 'K4', handed: 'K4', answers: [{ status: 500 }, { status: 500 }, { status: 500 }] },
      { op: 'req', target: 'K4', handed: 'K4', answers: [{ status: 429 }] },
      { op: 'req', target: 'K4', handed: 'K4', answers: [{ status: 404, json: { error: 'invalid' } }] },
      { op: 'req', target: 'KX', answers: [] },
      { op: 'req', target: 'KX', answers: [] },
    ],
  },
  {
    name: 'share',
    steps: [
      { op: 'verified' },
      { op: 'contacts', list: [['K1'], ['KR', { alId: '  AL-123  ' }], ['K3', { publicKeyJwk: {} }]] },
      { op: 'share', target: 'K1', rec: 'KR', answers: [ok(true)] },
      { op: 'share', target: 'K1', rec: 'K2', recKey: 'K2', answers: [ok(false)] },
      { op: 'learn', target: 'K4' },
      { op: 'share', target: 'K1', rec: 'K4', answers: [ok(null)] },
      { op: 'share', target: 'K1', rec: 'KX', fromOutbox: true, answers: [ok(true)] },
      { op: 'share', target: 'K2', rec: 'KR', answers: [ok(true)] },
      { op: 'share', target: 'K3', rec: 'KR', answers: [ok(true)] },
      { op: 'categories', target: 'K1', list: ['acquaintances'] },
      { op: 'share', target: 'K1', rec: 'KR', answers: [{ status: 403, json: { error: 'x' } }] },
      { op: 'block', target: 'K1' },
      { op: 'share', target: 'K1', rec: 'KR', answers: [ok(true)] },
    ],
  },
  {
    name: 'share-child',
    steps: [
      { op: 'verified', child: true },
      { op: 'contacts', list: [['K1']] },
      { op: 'share', target: 'K1', rec: 'KR', answers: [ok(true)] },
    ],
  },
  {
    name: 'pairing',
    steps: [
      { op: 'verified' },
      { op: 'contacts', list: [['K1']] },
      { op: 'sym', target: 'K2', key: 'K2', retry: false, answers: [ok(true)] },
      { op: 'sym', target: 'K1', key: null, retry: false, answers: [ok(true)] },
      { op: 'sym', target: 'K3', key: null, retry: false, answers: [] },
      { op: 'redeem', target: 'K2' },
      { op: 'sym', target: 'K2', key: 'K2', retry: false, answers: [ok(false)] },
      { op: 'sym', target: 'K2', key: 'K2', retry: true, answers: [ok(false), ok(true)] },
      { op: 'sym', target: 'K4', key: 'K4', retry: true, answers: [ok(null), ok(true)] },
      { op: 'sym', target: 'K4', key: 'K4', retry: true, answers: [ok(true)] },
      { op: 'sym', target: 'K1', key: 'K1', retry: true, answers: [{ status: 400, json: { error: 'invalid' } }] },
    ],
  },
  {
    name: 'redeliver',
    steps: [
      { op: 'verified' },
      { op: 'contacts', list: [['K1'], ['KR']] },
      { op: 'raw', key: 'aregoland_contact_outbox', value: j([
        { kind: 'sym-pairing', targetDeviceId: ID('K2'), queuedAt: T0, recipientPublicKeyJwk: KEYS.K2.publicKeyJwk },
        { kind: 'contact-request', targetDeviceId: ID('K1'), queuedAt: T0, spaceId: 'S9' },
        { kind: 'contact-share', targetDeviceId: ID('K1'), queuedAt: T0, recommended: { deviceId: ID('KR'), displayName: 'Empfohlen', publicKeyJwk: KEYS.KR.publicKeyJwk } },
        { kind: 'contact-share', targetDeviceId: ID('K3'), queuedAt: T0 },
      ]) },
      { op: 'flush', answers: [ok(true), ok(true), ok(true), ok(true)] },
    ],
  },
];

/** What a post carried: the path, the payload the server reads, the sealed content as its recipient opens it, the signature. */
export async function readPost(url: string, body: Record<string, unknown> | null, crypto: typeof import('../../../src/app/auth/crypto'), share: typeof import('../../../src/app/auth/share'), sealing: typeof import('../../../src/app/lib/cross-owner-crypto')) {
  const path = url.replace(/^https?:\/\/[^/]+/, '');
  if (!body || typeof body.payload !== 'string') return { path, ...(body ? { members: Object.keys(body) } : {}) };
  const p = share.decodePayload(body.payload as string) as unknown as Record<string, unknown> | null;
  let sealedFor: string | null = null;
  let sealed: unknown = null;
  for (const n of Object.keys(KEYS)) {
    try {
      const t = await sealing.decryptStringFromSender(KEYS[n].privateKeyJwk, KEYS[n].id, body.sealed as string);
      sealedFor = n;
      sealed = JSON.parse(t);
      break;
    } catch { /* not this key */ }
  }
  const kind = path.split('/')[1];
  const target = decodeURIComponent(path.split('/')[2] ?? '');
  const sigOk = typeof body.signature === 'string'
    && await crypto.verifyData(KEYS.ME.publicKeyJwk, body.signature as string, `${kind}|${ID('ME')}|${target}|${String(body.timestamp)}`).catch(() => false);
  return {
    path,
    members: Object.keys(body),
    payload: p ? { deviceId: p.deviceId, displayName: p.displayName, hasAlId: 'al_id' in p, ttl: (p.exp as number) - nowMs(), members: Object.keys(p) } : null,
    sealedFor,
    sealed: sealed && typeof sealed === 'object' ? { ...(sealed as Record<string, unknown>), ...('recKey' in (sealed as object) ? { recKey: keyName((sealed as { recKey: JsonWebKey }).recKey) } : {}), ...('pairing_proof' in (sealed as object) ? { pairing_proof: typeof (sealed as { pairing_proof: unknown }).pairing_proof } : {}) } : sealed,
    signature: sigOk,
    timestamp: body.timestamp === nowMs(),
    ...(body.space_id !== undefined ? { space_id: body.space_id } : {}),
  };
}

function keyName(k: unknown): string {
  for (const n of Object.keys(KEYS)) if (JSON.stringify(k) === JSON.stringify(KEYS[n].publicKeyJwk)) return `@${n}`;
  return JSON.stringify(k);
}

/** Every id and key in a record by its name. */
function named(t: string | null): string | null {
  if (t === null) return t;
  let out = t;
  for (const n of Object.keys(KEYS)) {
    out = out.split(JSON.stringify(KEYS[n].publicKeyJwk)).join(`"@${n}"`);
    out = out.split(JSON.stringify(JSON.stringify(KEYS[n].publicKeyJwk)).slice(1, -1)).join(`\\"@${n}\\"`);
    out = out.split(KEYS[n].id).join(`@${n}`);
  }
  return out;
}

export async function build() {
  const OUTBOX = 'aregoland_contact_outbox';
  return withRig('people-pairing-vectors-4458y', [OUTBOX], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const crypto = await import('../../../src/app/auth/crypto');
    const share = await import('../../../src/app/auth/share');
    const sealing = await import('../../../src/app/lib/cross-owner-crypto');
    const pairing = await import('../../../src/app/lib/contact-pairing');
    const ident = await import('../../../src/app/auth/identity');
    const lock = await import('../../../src/app/lib/child-lock');
    const learned = await import('../../../src/app/lib/learned-identity-keys');
    const offers = await import('../../../src/app/lib/pairing-offers');
    const visible = await import('../../../src/app/lib/shared-contact-profiles');
    const contacts = await import('../../../src/app/auth/contacts');
    const outbox = await import('../../../src/app/lib/contact-outbox');
    const g = globalThis as Record<string, unknown>;
    const realFetch = globalThis.fetch;
    const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
    Object.defineProperty(g, 'location', { value: { protocol: 'https:', host: 'aregoland.test', origin: 'https://aregoland.test', href: 'https://aregoland.test/' }, configurable: true, writable: true });
    let answers: { status: number; json?: unknown }[] = [];
    const posts: Promise<unknown>[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      posts.push(readPost(String(url), body, crypto, share, sealing));
      const a = answers.shift();
      if (!a) throw new TypeError('offline');
      return new Response(a.json === undefined ? null : JSON.stringify(a.json), { status: a.status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    // 6426: timers fire at once, at most FIRES per step, as in the retry
    // vectors — the background resend, the drain and a 5xx backoff ran on wall
    // time (waits of 1.7 s and 7 s), and under load their posts fell into the
    // next steps by chance, so the file differed from run to run.
    const realTimeout = globalThis.setTimeout;
    const FIRES = 12;
    let fired = 0;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      if (Number(ms ?? 0) > 0) {
        if (fired >= FIRES) return 0 as never;
        fired += 1;
      }
      return realTimeout(fn, 0);
    }) as typeof setTimeout;
    const settle = async () => { for (let n = 0; n < 400; n++) await new Promise((r) => realTimeout(r, 0)); };
    const me = () => ({ deviceId: ID('ME'), displayName: 'Ich', publicKeyJwk: KEYS.ME.publicKeyJwk, privateKeyJwk: KEYS.ME.privateKeyJwk, keyType: 'jwk', createdAt: new Date(T0).toISOString() });
    let child = false;
    try {
      const scenarios = await play(rig, SCENARIOS, (step: Step) => {
        switch (step.op) {
          case 'raw': localStorage.setItem(step.key as string, step.value as string); return true;
          default: return false;
        }
      }, async (step: Step) => {
        if (nowMs() === T0) { child = false; localStorage.setItem('aregoland_identity', JSON.stringify(me())); }
        answers = [...((step.answers as { status: number; json?: unknown }[] | undefined) ?? [])];
        posts.length = 0;
        fired = 0;
        pairing.resetPairingPostsForTests();
        const t = step.target ? ID(step.target as string) : '';
        const identity = ident.loadIdentity();
        // What the adapter hands the core from other cards and the platform.
        const stored = contacts.loadContacts().find((c) => c.deviceId === t)?.publicKeyJwk ?? null;
        const recId = step.rec ? ID(step.rec as string) : '';
        const facts = {
          unverified: lock.isAccountUnverified(),
          approved: t ? lock.isContactVerwalterApproved(t) : false,
          locked: lock.isChildLocked(),
          touch: ident.requiresTouchToSign(identity),
          learned: t ? learned.getLearnedIdentityKey(t) !== null : false,
          handed: step.handed ? await learned.isKeySelfCertifying(t, KEYS[step.handed as string].publicKeyJwk) : null,
          stored: stored !== null,
          saved: stored ? await learned.isKeySelfCertifying(t, stored) : false,
          queuedSpace: t ? outbox.getContactOutboxForTarget(t).find((i) => i.kind === 'contact-request')?.spaceId ?? null : null,
          personal: t ? visible.profileFieldsVisibleTo({ kind: 'contact', deviceId: t }).has('personal') : null,
          recContact: recId ? contacts.loadContacts().some((c) => c.deviceId === recId && !!c.publicKeyJwk) : null,
          recLearned: recId ? learned.getLearnedIdentityKey(recId) !== null : null,
          recAlId: recId ? contacts.loadContacts().find((c) => c.deviceId === recId)?.alId ?? null : null,
          redeemed: t ? offers.redeemedPairingKeyFor(t) !== null && offers.redeemedPairingKeyFor(t) !== undefined : false,
        };
        let ret: unknown;
        switch (step.op) {
          case 'verified':
            localStorage.setItem('aregoland_fsk', step.child ? j({ verified: true, level: 6 }) : VERIFIED);
            if (step.child) { child = true; localStorage.setItem('aregoland_identity', JSON.stringify({ ...me(), is_child: true })); }
            return { ret: null, extra: { child } };
          case 'contacts':
            localStorage.setItem('aregoland_contacts', JSON.stringify((step.list as [string, Record<string, unknown>?][]).map(([n, over]) => contact(n, over))));
            return { ret: null };
          case 'approve': lock.markVerwalterApproved(t); return { ret: null };
          case 'learn': learned.storeLearnedIdentityKey(t, KEYS[step.target as string].publicKeyJwk); return { ret: null };
          case 'redeem': offers.rememberRedeemedPairingKey(t, 'c'.repeat(64)); return { ret: null };
          case 'categories': localStorage.setItem('aregoland_contact_categories', j({ [t]: step.list })); return { ret: null };
          case 'block': contacts.blockContact(t); return { ret: null };
          case 'req':
            ret = await pairing.sendContactRequest(identity, t, {
              ...(step.space ? { spaceId: step.space as string } : {}),
              ...(step.fromOutbox ? { fromOutbox: true } : {}),
              ...(step.handed ? { recipientPublicKeyJwk: KEYS[step.handed as string].publicKeyJwk } : {}),
            });
            break;
          case 'share':
            ret = await pairing.sendContactShare(identity, t, {
              deviceId: recId, displayName: 'Empfohlen' as never,
              ...(step.recKey ? { publicKeyJwk: KEYS[step.recKey as string].publicKeyJwk } : {}),
            }, !!step.fromOutbox);
            break;
          case 'sym':
            ret = await pairing.sendSymPairing(identity, t, step.key ? KEYS[step.key as string].publicKeyJwk : null, step.retry as boolean);
            break;
          case 'flush':
            ret = pairing.flushContactOutbox(identity, nowMs());
            break;
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
        // The background resend, the drain and a 5xx backoff run on timers: they fire within the step.
        await settle();
        return { in: JSON.parse(named(j(facts))!), ret: text(ret), extra: { posts: JSON.parse(named(j(await Promise.all(posts)))!) } };
      });
      return { about: 'the pairing send paths: the request wall, key and house choice, the recommendation, the pairing with its proof and resend, what the server sees and what is sealed (card 4, 343a/343b/366x/374/1859; cover 4458 piece y)', scenarios: JSON.parse(named(j(scenarios))!) };
    } finally {
      pairing.stopContactRequestResends();
      globalThis.fetch = realFetch;
      globalThis.setTimeout = realTimeout;
      if (hadLocation) Object.defineProperty(g, 'location', hadLocation);
      else delete g.location;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  const posts = steps.flatMap((s) => (s.posts as Array<Record<string, unknown>> | undefined) ?? []);
  if (!posts.some((p) => p.sealedFor && p.signature === true)) problems.push('people-pairing: nothing went out sealed and signed');
  if (posts.some((p) => p.payload && (p.payload as { displayName: string }).displayName !== '')) problems.push('people-pairing: a name reached the server');
  return problems;
}
