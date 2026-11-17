/**
 * Child link pending vectors (N2, 3642o, card 2 guardian side part 3b,
 * 3900ae): a child's request to be linked to a guardian, on both sides —
 * written by the web app's own code in `src/app/lib/child-link-pending.ts`
 * and `src/app/lib/child-link-requests.ts` before they ran on the core:
 *
 *   * the child's side `aregoland_child_link_pending` from every shape: saved
 *     (one per guardian), the frames it resends (the request with its ticket,
 *     a consent it carries, the questions to the guardians the account
 *     already has — not once a consent or a decline is in), declined, expired
 *     (its scan anchor released once), a consent and a decline attached only
 *     for exactly this request, cleared one by one and all;
 *   * the guardian's side `aregoland_child_link_requests`: an incoming request
 *     checked (for this device, not from it, fresh, not my child already, not
 *     confirmed in this run, the child's key certifying its id, the signature
 *     over the request with its ticket, the ticket claimed by this child), the
 *     existing guardian's yes checked and carried or left out, one request per
 *     child; confirmed at `/child-link` (the server's answer faked; some
 *     answers drop the request, a success remembers it for this run),
 *     declined with this device's signature, read with the expired ones gone;
 *   * a decline arriving at the child checked.
 *
 * The line (what each relay sends to whom) and `/child-link` are faked. Keys,
 * signatures and tickets are fresh in every run: the replay checks the
 * signatures with the core. After every step: the answer, both stores, the
 * ticket store, the frames sent, the calls to `/child-link` and the events.
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch
 * (`core/tests/vectors_account_child_link_pending.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 20, 0, 0);

export async function build() {
  const env = installEnv('account-child-link-pending-vectors-3900ae');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  // The line: each relay opens a socket, joins the target's inbox, sends its frame.
  const g = globalThis as Record<string, unknown>;
  const hadWs = g.WebSocket;
  const relayed: Array<{ target: string; message: Record<string, unknown> }> = [];
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 1;
    private target = '';
    private sent = false;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    constructor() { setTimeout(() => this.onopen?.(), 0); }
    addEventListener() {}
    removeEventListener() {}
    send(text: string) {
      const f = JSON.parse(text) as Record<string, unknown>;
      if (f.type === 'join') { this.target = String(f.roomId ?? '').replace(/^inbox:/, ''); return; }
      if (this.sent) return;
      this.sent = true;
      relayed.push({ target: this.target, message: f });
    }
    close() { this.readyState = 3; }
  }
  g.WebSocket = FakeSocket;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  const realFetch = globalThis.fetch;
  let answer: { status: number; error?: string } = { status: 200 };
  const posts: string[] = [];
  (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown, init?: { body?: unknown }) => {
    const b = JSON.parse(String(init?.body ?? '{}'));
    posts.push(`${String(url)} ${Object.keys(b).sort().join(',')}`);
    return new Response(JSON.stringify(answer.error ? { error: answer.error } : {}), { status: answer.status });
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const S = await import('../../../src/app/auth/signing-key');
    const P = await import('../../../src/app/lib/child-link-pending');
    const Q = await import('../../../src/app/lib/child-link-requests');
    const T = await import('../../../src/app/lib/child-link-tickets');
    await core.whenCards();
    localStorage.clear();
    const events: string[] = [];
    const win = g.window as Record<string, unknown>;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof g.CustomEvent !== 'function') g.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof g.Event !== 'function') g.Event = class { type: string; constructor(t: string) { this.type = t; } };
    const make = async () => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk, privateKeyJwk, displayName: 'x', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const me = await make();
    const kid = await make();
    const eg = await make();
    const stranger = await make();
    const sign = (who: typeof me, data: string) => C.signData(S.getSigningKey(who as never), data);
    const iso = (ms: number) => new Date(ms).toISOString();
    const TTL = 24 * 60 * 60 * 1000; // the request's lifetime (the core's since 4456as)
    const PEND = 'aregoland_child_link_pending';
    const REQS = 'aregoland_child_link_requests';
    const TICKETS = 'aregoland_child_link_tickets';
    const asMe = () => localStorage.setItem('aregoland_identity', JSON.stringify(me));
    const asKid = () => localStorage.setItem('aregoland_identity', JSON.stringify(kid));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

    // ── The child's side ──────────────────────────────────────────────────
    st({ op: 'beKid' }, asKid);
    for (const shape of [null, '', 'kaputt', '{}', '[5, {"parentId":"P","timestamp":"2026-11-01T20:00:00.000Z"}]']) {
      raw(PEND, shape);
      st({ op: 'frames', label: `shape ${String(shape).slice(0, 10)}` }, async () => { P.flushChildLinkRequests(); await settle(); });
    }
    raw(PEND, null);
    const entry = async (parentId: string, o: { asks?: Array<typeof me>; ts?: string } = {}) => {
      const timestamp = o.ts ?? iso(now);
      const ticket = 'abcdef012345';
      return {
        parentId, childId: kid.deviceId, publicKeyJwk: kid.publicKeyJwk, timestamp, ticket,
        signature: await sign(kid, P.childLinkSignedData(kid.deviceId, parentId, timestamp, ticket)),
        ...(o.asks ? { consentRequests: await Promise.all(o.asks.map(async (a) => ({ guardianId: a.deviceId, signature: await sign(kid, P.childLinkConsentRequestSignedData(kid.deviceId, a.deviceId, parentId, timestamp)) }))) } : {}),
      };
    };
    const save = (label: string, make: () => Promise<Record<string, unknown>>) => { const step: Step = { op: 'save', label }; steps.push({ step, run: async () => { const e = await make(); step.entry = JSON.stringify(e); return P.savePendingChildLink(e as never); } }); };
    save('to me, asking the existing guardian', () => entry(me.deviceId, { asks: [eg] }));
    save('to a stranger', () => entry(stranger.deviceId));
    st({ op: 'frames', label: 'two open' }, async () => { P.flushChildLinkRequests(); await settle(); });
    save('to me again (replaces)', () => entry(me.deviceId, { asks: [eg] }));
    st({ op: 'markDeclined', parent: 'stranger' }, () => P.markPendingChildLinkDeclined(stranger.deviceId));
    st({ op: 'markDeclined', parent: 'stranger', label: 'again' }, () => P.markPendingChildLinkDeclined(stranger.deviceId));
    st({ op: 'frames', label: 'the declined one stays quiet' }, async () => { P.flushChildLinkRequests(); await settle(); });
    // A consent and a decline attached only for exactly this request.
    const consent = async (by: typeof me, childTs: string) => { const ts = iso(now); return { guardianId: by.deviceId, publicKeyJwk: by.publicKeyJwk, signature: await sign(by, P.childLinkConsentSignedData(by.deviceId, kid.deviceId, me.deviceId, childTs, ts)), timestamp: ts }; };
    const pendingTs = () => (P.loadPendingChildLinks().find((e) => e.parentId === me.deviceId)?.timestamp ?? '');
    const attach = (label: string, make: () => Promise<[string, Record<string, unknown>, string | undefined]>) => { const step: Step = { op: 'attach', label }; steps.push({ step, run: async () => { const [parent, c, ts] = await make(); step.parent = parent; step.consent = JSON.stringify(c); if (ts !== undefined) step.childTs = ts; return P.attachChildLinkConsent(parent, c as never, ts); } }); };
    attach('no such request', async () => ['NOBODY', await consent(eg, pendingTs()), pendingTs()]);
    attach('a guardian never asked', async () => [me.deviceId, await consent(stranger, pendingTs()), pendingTs()]);
    attach('another request time', async () => [me.deviceId, await consent(eg, 'x'), 'x']);
    st({ op: 'consentDeclined', label: 'another request time' }, () => P.markChildLinkConsentDeclined(me.deviceId, eg.deviceId, 'x'));
    st({ op: 'consentDeclined', label: 'the asked one declines' }, () => { const ts = pendingTs(); return P.markChildLinkConsentDeclined(me.deviceId, eg.deviceId, ts); });
    st({ op: 'frames', label: 'declined: no more questions' }, async () => { P.flushChildLinkRequests(); await settle(); });
    attach('the asked one, after all', async () => [me.deviceId, await consent(eg, pendingTs()), pendingTs()]);
    attach('a second consent', async () => [me.deviceId, await consent(eg, pendingTs()), undefined]);
    st({ op: 'frames', label: 'with the consent' }, async () => { P.flushChildLinkRequests(); await settle(); });
    st({ op: 'expired', label: 'fresh' }, () => P.isChildLinkExpired(P.loadPendingChildLinks()[0]));
    // After 24 hours: nothing goes, the anchor is released once.
    localStorage.setItem('aregoland_guardian_anchors', JSON.stringify([{ id: me.deviceId }, { id: stranger.deviceId }]));
    clock(TTL + 1000);
    st({ op: 'expired', label: 'old' }, () => P.isChildLinkExpired(P.loadPendingChildLinks()[0]));
    st({ op: 'frames', label: 'expired: nothing' }, async () => { P.flushChildLinkRequests(); await settle(); });
    st({ op: 'release' }, () => P.releaseExpiredChildLinkAnchors());
    st({ op: 'release', label: 'again' }, () => P.releaseExpiredChildLinkAnchors());
    st({ op: 'clear', parent: 'nobody' }, () => P.clearPendingChildLink('NOBODY'));
    st({ op: 'clear', parent: 'stranger' }, () => P.clearPendingChildLink(stranger.deviceId));
    st({ op: 'clearAll' }, () => P.clearAllPendingChildLinks());
    st({ op: 'clearAll', label: 'again' }, () => P.clearAllPendingChildLinks());

    // ── The guardian's side ───────────────────────────────────────────────
    st({ op: 'beMe' }, asMe);
    const tickets: string[] = [];
    st({ op: 'issue' }, () => { tickets.push(T.issueChildLinkTicket().ticket); return true; });
    const linkMsg = async (o: { child?: typeof me; parent?: string; ts?: string; ticket?: string; by?: typeof me; forge?: boolean; consentBy?: typeof me; consentFor?: string } = {}) => {
      const child = o.child ?? kid;
      const parent = o.parent ?? me.deviceId;
      const ts = o.ts ?? iso(now);
      const ticket = o.ticket ?? tickets[tickets.length - 1];
      const data = P.childLinkSignedData(child.deviceId, parent, ts, ticket);
      const m: Record<string, unknown> = { type: 'child_link_request', parent_id: parent, child_id: child.deviceId, child_public_key_jwk: child.publicKeyJwk, signature: await sign(o.by ?? child, o.forge ? `x${data}` : data), timestamp: ts, link_ticket: ticket };
      if (o.consentBy) {
        const cts = iso(now);
        m.existing_guardian_id = o.consentBy.deviceId;
        m.existing_guardian_public_key_jwk = o.consentBy.publicKeyJwk;
        m.existing_guardian_signature = await sign(o.consentBy, P.childLinkConsentSignedData(o.consentBy.deviceId, child.deviceId, o.consentFor ?? parent, ts, cts));
        m.existing_guardian_timestamp = cts;
      }
      return m;
    };
    const accept = (label: string, make: () => Promise<Record<string, unknown>>) => { const step: Step = { op: 'accept', label }; steps.push({ step, run: async () => { const m = await make(); step.msgText = JSON.stringify(m); return Q.acceptIncomingChildLinkRequest(me.deviceId, m); } }); };
    accept('for another guardian', () => linkMsg({ parent: stranger.deviceId }));
    accept('from me', () => linkMsg({ child: me }));
    accept('long past', () => linkMsg({ ts: iso(now - TTL - 1) }));
    accept('a key that is not the child', () => linkMsg({ by: stranger }));
    accept('over something else', () => linkMsg({ forge: true }));
    accept('a ticket never issued', () => linkMsg({ ticket: '000000000000' }));
    accept('no ticket', async () => { const m = await linkMsg(); delete m.link_ticket; return m; });
    accept('good, with a forged consent (left out)', () => linkMsg({ consentBy: eg, consentFor: stranger.deviceId }));
    accept('the same child again, with a good consent', () => linkMsg({ consentBy: eg }));
    accept('the ticket by another child', () => linkMsg({ child: stranger }));
    st({ op: 'load' }, () => Q.loadIncomingChildLinkRequests().length);
    // Confirmed at the server: some answers drop it, a success remembers it for this run.
    const confirm = (label: string, a: { status: number; error?: string }) => st({ op: 'confirm', label, status: a.status, ...(a.error ? { error_code: a.error } : {}) }, async () => {
      answer = a;
      const req = Q.loadIncomingChildLinkRequests()[0];
      if (!req) return 'none';
      const r = await Q.confirmChildLinkRequest(me as never, req);
      return `${r.ok}:${r.status}:${r.errorCode}`;
    });
    confirm('a refusal that keeps it', { status: 409, error: 'existing_guardian_consent_required' });
    confirm('a success', { status: 200 });
    accept('the confirmed one again', async () => { const s = steps.find((x) => x.step.label === 'the same child again, with a good consent'); return JSON.parse(String(s?.step.msgText)); });
    st({ op: 'issue', label: 'second' }, () => { tickets.push(T.issueChildLinkTicket().ticket); return true; });
    clock(1000);
    accept('a new request', () => linkMsg());
    confirm('spent', { status: 409, error: 'link_request_spent' });
    st({ op: 'issue', label: 'third' }, () => { tickets.push(T.issueChildLinkTicket().ticket); return true; });
    clock(1000);
    accept('another new request', () => linkMsg());
    st({ op: 'decline' }, async () => { const req = Q.loadIncomingChildLinkRequests()[0]; if (!req) return 'none'; await Q.declineChildLinkRequest(me as never, req); await settle(); return 'declined'; });
    st({ op: 'issue', label: 'fourth' }, () => { tickets.push(T.issueChildLinkTicket().ticket); return true; });
    clock(1000);
    accept('one more', () => linkMsg());
    clock(TTL + 1000);
    st({ op: 'load', label: 'expired' }, () => Q.loadIncomingChildLinkRequests().length);
    st({ op: 'remove', label: 'nobody' }, () => Q.removeIncomingChildLinkRequest('NOBODY'));
    for (const shape of ['kaputt', '{}', '[5, "x", {"timestamp": 7}]']) {
      raw(REQS, shape);
      st({ op: 'load', label: `shape ${shape}` }, () => Q.loadIncomingChildLinkRequests().length);
    }
    raw(REQS, null);

    // ── A decline at the child ────────────────────────────────────────────
    st({ op: 'beKid', label: 'again' }, asKid);
    const declineMsg = async (o: { by?: typeof me; key?: typeof me; child?: string; ts?: string; forge?: boolean } = {}) => {
      const by = o.by ?? me;
      const ts = o.ts ?? iso(now);
      const child = o.child ?? kid.deviceId;
      const data = `${by.deviceId}child_link_declined${child}${ts}`;
      return { type: 'child_link_declined', parent_id: by.deviceId, child_id: child, guardian_public_key_jwk: (o.key ?? by).publicKeyJwk, signature: await sign(o.key ?? by, o.forge ? `x${data}` : data), timestamp: ts };
    };
    for (const [label, o] of [['good', {}], ['for another child', { child: stranger.deviceId }], ['long past', { ts: iso(now - TTL - 1) }], ['a key that is not the guardian', { key: stranger }], ['over something else', { forge: true }]] as Array<[string, Record<string, unknown>]>) {
      const step: Step = { op: 'verifyDecline', label };
      steps.push({ step, run: async () => { const m = await declineMsg(o as never); step.msg = m; const r = await Q.verifyChildLinkDecline(kid.deviceId, m); return r === me.deviceId ? 'me' : r; } });
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      await settle();
      out.push({
        ...step, now, error, ret,
        pending: localStorage.getItem(PEND), requests: localStorage.getItem(REQS), tickets: localStorage.getItem(TICKETS),
        relayed: relayed.splice(0), posts: posts.splice(0),
        events: events.splice(0).filter((e) => e.startsWith('aregoland-child-link')),
      });
    }
    localStorage.clear();
    return {
      ids: { me: me.deviceId, kid: kid.deviceId, eg: eg.deviceId, stranger: stranger.deviceId },
      about: "a child's request to be linked to a guardian, on both sides (card 2 guardian side part 3b, 3900ae)",
      steps: out,
    };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    g.WebSocket = hadWs;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; relayed: unknown[] }>;
  if (steps.some((s) => s.error)) problems.push('account-child-link-pending: a step threw');
  if (!steps.some((s) => s.op === 'accept' && s.ret === true)) problems.push('account-child-link-pending: no request was taken');
  if (!steps.some((s) => s.relayed.length > 0)) problems.push('account-child-link-pending: nothing was sent');
  return problems;
}
