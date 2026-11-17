/**
 * Child link consent vectors (N2, 3642o, card 2 guardian side part 3a,
 * 3900c): the first guardian's yes to a second one, the link's error texts
 * and the one-time part of a guardian's code — written by the web app's own
 * code in `src/app/lib/child-link-consent.ts`, `child-link-error.ts` and
 * `child-link-tickets.ts` before they ran on the core:
 *
 *   * every server error code and the text it names;
 *   * the tickets `aregoland_child_link_tickets`: issued (at most 64 kept, the
 *     expired ones gone), claimed by one child — again by the same child,
 *     never by another —, a wrong shape, an unknown or expired ticket, every
 *     stored shape;
 *   * the consent requests a guardian device holds
 *     `aregoland_child_link_consent_requests`: an incoming request checked
 *     (this guardian, one of my children, not the guardian or the child as
 *     the new one, fresh, the child's key certifying its id, the child's
 *     signature), held once, a decided one answered again from its record;
 *     granted and declined with this device's signature; the live, undecided
 *     ones read, the expired ones written away;
 *   * a consent and a decline arriving at the child checked (its own id,
 *     the guardian's key certifying the guardian, the guardian's signature
 *     over exactly this request), the consent fields read from a code.
 *
 * After every step: the answer, both stores and the events. Built in a
 * process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_account_child_consent.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 18, 0, 0);

export async function build() {
  const env = installEnv('account-child-consent-vectors-3900c');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const S = await import('../../../src/app/auth/signing-key');
    const E = await import('../../../src/app/lib/child-link-error');
    const T = await import('../../../src/app/lib/child-link-tickets');
    const K = await import('../../../src/app/lib/child-link-consent');
    const P = await import('../../../src/app/lib/child-link-pending');
    await core.whenCards();
    localStorage.clear();
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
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
    const second = await make();
    const stranger = await make();
    const name = (t: string) => t.split(me.deviceId).join('<me>').split(kid.deviceId).join('<kid>').split(second.deviceId).join('<second>').split(stranger.deviceId).join('<stranger>');
    const sign = (who: typeof me, data: string) => C.signData(S.getSigningKey(who as never), data);
    const iso = (ms: number) => new Date(ms).toISOString();
    const TTL = 24 * 60 * 60 * 1000; // the request's lifetime (the core's since 4456as)
    const TICKETS = 'aregoland_child_link_tickets';
    const REQS = 'aregoland_child_link_consent_requests';
    localStorage.setItem('aregoland_identity', JSON.stringify(me));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([{ childId: kid.deviceId, displayName: 'Emma', alId: 'AL-64', groupId: kid.deviceId, fsk_stufe: 0 }]));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });

    // The error codes.
    const t = (k: string, o?: Record<string, unknown>) => (o ? `${k}(${JSON.stringify(o)})` : k);
    for (const code of ['max_parents', 'timestamp_expired', 'guardian_timestamp_expired', 'invalid_signature', 'invalid_guardian_signature', 'key_id_mismatch', 'guardian_confirmation_required', 'child_is_adult', 'link_request_spent', 'link_ticket_required', 'account_deleted', 'existing_guardian_consent_required', 'existing_guardian_not_guardian', 'existing_guardian_is_self', 'existing_guardian_timestamp_expired', 'invalid_existing_guardian_signature', 'nope', '']) {
      st({ op: 'error', code }, () => E.childLinkErrorMessage(t, 409, code));
    }
    // The tickets, from every shape; issued and claimed.
    for (const shape of [null, '', 'kaputt', '{}', '[5, {"ticket":"aaaaaaaaaaaa","issuedAt":"1"}]']) {
      raw(TICKETS, shape);
      st({ op: 'claim', label: `shape ${String(shape).slice(0, 10)}`, ticket: 'aaaaaaaaaaaa', child: '<kid>' }, () => T.claimChildLinkTicket('aaaaaaaaaaaa', kid.deviceId));
    }
    raw(TICKETS, null);
    const issued: string[] = [];
    st({ op: 'issue' }, () => { const r = T.issueChildLinkTicket(); issued.push(r.ticket); return r.stored; });
    st({ op: 'claim', label: 'by the kid', which: 0 }, () => T.claimChildLinkTicket(issued[0], kid.deviceId));
    st({ op: 'claim', label: 'again by the kid', which: 0 }, () => T.claimChildLinkTicket(issued[0], kid.deviceId));
    st({ op: 'claim', label: 'by another child', which: 0 }, () => T.claimChildLinkTicket(issued[0], stranger.deviceId));
    st({ op: 'claim', label: 'no child', which: 0 }, () => T.claimChildLinkTicket(issued[0], ''));
    st({ op: 'claim', label: 'wrong shape', ticket: 'XYZ' }, () => T.claimChildLinkTicket('XYZ', kid.deviceId));
    st({ op: 'claim', label: 'unknown', ticket: 'bbbbbbbbbbbb' }, () => T.claimChildLinkTicket('bbbbbbbbbbbb', kid.deviceId));
    st({ op: 'issue', label: 'second' }, () => { const r = T.issueChildLinkTicket(); issued.push(r.ticket); return r.stored; });
    clock(TTL + 1000);
    st({ op: 'claim', label: 'expired', which: 1 }, () => T.claimChildLinkTicket(issued[1], kid.deviceId));
    st({ op: 'issue', label: 'after the expiry' }, () => { const r = T.issueChildLinkTicket(); issued.push(r.ticket); return r.stored; });
    st({ op: 'issue', label: '70 more (64 kept)' }, () => { for (let n = 0; n < 70; n++) { now += 1; issued.push(T.issueChildLinkTicket().ticket); } return true; });

    // The consent requests at this guardian device.
    const request = async (o: { childTs?: string; guardian?: string; parent?: string; by?: typeof me; key?: typeof me; child?: string; forge?: boolean } = {}) => {
      const child = o.child ?? kid.deviceId;
      const childTs = o.childTs ?? iso(now);
      const guardian = o.guardian ?? me.deviceId;
      const parent = o.parent ?? second.deviceId;
      const data = P.childLinkConsentRequestSignedData(child, guardian, parent, childTs);
      return { type: 'child_link_consent_request', guardian_id: guardian, child_id: child, parent_id: parent, child_timestamp: childTs, signature: await sign(o.by ?? kid, o.forge ? `x${data}` : data), child_public_key_jwk: (o.key ?? kid).publicKeyJwk };
    };
    const accept = (label: string, make: () => Promise<Record<string, unknown>>) => { const step: Step = { op: 'accept', label }; steps.push({ step, run: async () => { const m = await make(); step.msg = m; step.msgText = JSON.stringify(m); return K.acceptIncomingConsentRequest(me.deviceId, m); } }); };
    accept('another guardian', () => request({ guardian: stranger.deviceId }));
    accept('not my child', () => request({ child: stranger.deviceId, by: stranger, key: stranger }));
    accept('me as the new one', () => request({ parent: me.deviceId }));
    accept('the child as the new one', () => request({ parent: kid.deviceId }));
    accept('expired', () => request({ childTs: iso(now - TTL - 1) }));
    accept('unreadable time', () => request({ childTs: 'gestern' }));
    accept('a key that is not the child', () => request({ by: stranger, key: stranger }));
    accept('signature over something else', () => request({ forge: true }));
    accept('missing key', async () => { const m = await request(); delete (m as Record<string, unknown>).child_public_key_jwk; return m; });
    let held = '';
    { const step: Step = { op: 'accept', label: 'good' }; steps.push({ step, run: async () => { const m = await request(); step.msg = m; step.msgText = JSON.stringify(m); held = m.child_timestamp as string; return K.acceptIncomingConsentRequest(me.deviceId, m); } }); }
    accept('the same again', () => request({ childTs: held }));
    st({ op: 'load' }, () => K.loadIncomingConsentRequests().length);
    clock(1000);
    accept('a second request', () => request());
    st({ op: 'grant', label: 'the first' }, async () => { const r = K.loadIncomingConsentRequests().find((x) => x.childTimestamp === held); return r ? K.grantChildLinkConsent(me as never, r) : 'none'; });
    st({ op: 'load', label: 'one left' }, () => K.loadIncomingConsentRequests().length);
    accept('the decided one again', () => request({ childTs: held }));
    st({ op: 'decline', label: 'the second' }, async () => { const r = K.loadIncomingConsentRequests()[0]; return r ? K.declineChildLinkConsent(me as never, r) : 'none'; });
    st({ op: 'load', label: 'none left' }, () => K.loadIncomingConsentRequests().length);
    clock(TTL + 1000);
    st({ op: 'load', label: 'all expired' }, () => K.loadIncomingConsentRequests().length);
    for (const shape of ['kaputt', '{}', '[5, "x", {"childTimestamp": 7}]', '[null]']) {
      raw(REQS, shape);
      st({ op: 'load', label: `shape ${shape}` }, () => K.loadIncomingConsentRequests().length);
    }
    raw(REQS, null);

    // At the child: a consent and a decline, checked.
    st({ op: 'beKid' }, () => localStorage.setItem('aregoland_identity', JSON.stringify(kid)));
    const answer = async (o: { type: string; by?: typeof me; key?: typeof me; childTs?: string; child?: string; guardian?: string; forge?: boolean; drop?: string } = { type: 'child_link_consent' }) => {
      const childTs = o.childTs ?? iso(now);
      const ts = iso(now);
      const guardian = o.guardian ?? (o.by ?? me).deviceId;
      const child = o.child ?? kid.deviceId;
      const data = o.type === 'child_link_consent'
        ? P.childLinkConsentSignedData(guardian, child, second.deviceId, childTs, ts)
        : `${guardian}child_link_consent_declined${child}${second.deviceId}${childTs}${ts}`;
      const m: Record<string, unknown> = { type: o.type, child_id: child, parent_id: second.deviceId, child_timestamp: childTs, guardian_id: guardian, guardian_public_key_jwk: (o.key ?? o.by ?? me).publicKeyJwk, signature: await sign(o.by ?? me, o.forge ? `x${data}` : data), timestamp: ts };
      if (o.drop) delete m[o.drop];
      return m;
    };
    for (const type of ['child_link_consent', 'child_link_consent_declined']) {
      const fn = type === 'child_link_consent' ? K.applyIncomingChildLinkConsent : K.applyIncomingChildLinkConsentDecline;
      for (const [label, o] of [
        ['good', {}], ['for another child', { child: stranger.deviceId }], ['expired request', { childTs: iso(now - TTL - 1) }],
        ['a key that is not the guardian', { key: stranger }], ['signed by another', { by: stranger, key: me, guardian: me.deviceId }],
        ['over something else', { forge: true }], ['no timestamp', { drop: 'timestamp' }], ['no key', { drop: 'guardian_public_key_jwk' }],
        ['the new one as guardian', { guardian: second.deviceId, by: second }],
      ] as Array<[string, Record<string, unknown>]>) {
        const step: Step = { op: 'incoming', type, label };
        steps.push({ step, run: async () => { const m = await answer({ type, ...(o as object) } as never); step.msg = m; return fn(kid.deviceId, m); } });
      }
    }
    // The consent fields of a code, and a consent checked directly.
    for (const [label, msg] of [
      ['whole', { existing_guardian_id: 'G', existing_guardian_signature: 's', existing_guardian_timestamp: 't', existing_guardian_public_key_jwk: { kty: 'EC' } }],
      ['no key', { existing_guardian_id: 'G', existing_guardian_signature: 's', existing_guardian_timestamp: 't' }],
      ['key not an object', { existing_guardian_id: 'G', existing_guardian_signature: 's', existing_guardian_timestamp: 't', existing_guardian_public_key_jwk: 'k' }],
      ['empty', {}],
    ] as Array<[string, Record<string, unknown>]>) {
      st({ op: 'readConsent', label, msg }, () => K.readConsentFields(msg));
    }
    { const step: Step = { op: 'verify', label: 'a good consent' }; steps.push({ step, run: async () => {
      const childTs = iso(now); const ts = iso(now);
      const c = { guardianId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signature: await sign(me, P.childLinkConsentSignedData(me.deviceId, kid.deviceId, second.deviceId, childTs, ts)), timestamp: ts };
      step.consent = c; step.childTs = childTs;
      return (await K.verifyChildLinkConsent(kid.deviceId, second.deviceId, childTs, c)) ? 'kept' : 'refused';
    } }); }
    st({ op: 'verify', label: 'no consent' }, async () => ((await K.verifyChildLinkConsent(kid.deviceId, second.deviceId, iso(now), null)) ? 'kept' : 'refused'));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({
        ...step, now, error,
        ret,
        tickets: localStorage.getItem(TICKETS),
        requests: localStorage.getItem(REQS),
        events: events.splice(0).filter((e) => e.startsWith('aregoland-child-link')),
      });
    }
    localStorage.clear();
    void name;
    return { ids: { me: me.deviceId, kid: kid.deviceId, second: second.deviceId, stranger: stranger.deviceId }, about: "the first guardian's yes to a second one, the link's error texts and the one-time part of a guardian's code (card 2 guardian side part 3a, 3900c)", steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error && !(s.op === 'load' && s.label === 'shape [null]'))) problems.push('account-child-consent: a step threw');
  if (!steps.some((s) => s.op === 'accept' && s.label === 'good' && s.ret === true)) problems.push('account-child-consent: no request was held');
  if (!steps.some((s) => s.op === 'incoming' && s.ret === true)) problems.push('account-child-consent: no answer was taken');
  return problems;
}
