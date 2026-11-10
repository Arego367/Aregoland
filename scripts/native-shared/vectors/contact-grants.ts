/**
 * Contact grants vectors (cover 4456, piece 4456f): a guardian's contact
 * releases for a child and the revokes held until the child acknowledges
 * them (`contact-grants.ts`, card 2.5.8; 454, 1707, 2943 D9/D11), written by
 * the web app's own code before it ran on the core:
 *
 *   * approving a contact (the server accepts, limits with and without a
 *     time, refuses): only an accepted one is recorded and clears a held
 *     revoke; the minutes a limit names;
 *   * the grants store from every shape; a reported grant adopted (newer,
 *     older, the same, a revoke report, over a deletion note, bad times and
 *     ids); removed; all of a contact's; all of some children's;
 *   * the own devices' pot: an upsert (newer, older) and a removal;
 *   * revoking: each pair once, held, relayed; the child's acknowledgement —
 *     stamped (the right revoke, another one), unstamped (older, newer, a
 *     stamp that does not read), unsigned, a foreign key, a bad signature,
 *     nothing held; the delivery stamp's form.
 *
 * After every step: the answer, what the web checked itself (the key's
 * binding and the signature, `checks`), the `Date.parse` answers of the
 * step's inputs and both stores. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_contact_grants.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 12, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('contact-grants-vectors-4456f');
  const RealDate = Date;
  const realParse = RealDate.parse.bind(RealDate);
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as Record<string, unknown>;
  const realFetch = g.fetch;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const S = await import('../../../src/app/auth/signing-key');
    const L = await import('../../../src/app/lib/learned-identity-keys');
    const SE = await import('../../../src/app/lib/sync-engine');
    const G = await import('../../../src/app/lib/contact-grants');
    const T = await import('../../../src/app/lib/device-sync-tombstones');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof g.Event !== 'function') g.Event = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof g.CustomEvent !== 'function') g.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    type Answer = { status: number; body?: unknown; header?: string };
    const answers: Answer[] = [];
    g.fetch = async (url: unknown) => {
      if (!String(url).includes('/child-settings/approve-contact')) return { ok: false, status: 404, json: async () => ({}), headers: { get: () => null } };
      const a = answers.shift() ?? { status: 500 };
      return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body ?? null, headers: { get: (h: string) => (h === 'Retry-After' ? a.header ?? null : null) } };
    };

    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk, privateKeyJwk, displayName: name, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Papa');
    const kid = await make('Mia');
    const stranger = await make('Fremd');
    localStorage.setItem('aregoland_identity', JSON.stringify(guardian));
    G.initCallGrantSync((child) => child === kid.deviceId || child === 'K2');

    const GRANTS = 'aregoland_call_grants';
    const PENDING = 'aregoland_pending_contact_revokes';
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const serve = (a: Answer) => st({ op: 'serve', answer: a }, () => { answers.push(a); });
    const K = kid.deviceId;

    // ── Approving ──
    const approve = (label: string, contact: string, name: string) => st({ op: 'approve', label, child: K, contact, name }, () => G.approveContactForChild({ signingKey: S.getSigningKey(guardian as never), guardianId: guardian.deviceId, childId: K, contactDeviceId: contact, contactDisplayName: name as never, contactPublicKeyJwk: { kty: 'EC', x: contact } as JsonWebKey }));
    serve({ status: 200, body: {} });
    approve('accepted', 'C1', 'Oma');
    clock(1000);
    serve({ status: 429, body: { retry_after: 125 } });
    approve('limited, 125 s', 'C2', 'Opa');
    serve({ status: 429, body: null, header: '30' });
    approve('limited, header 30 s', 'C2', 'Opa');
    serve({ status: 429, body: { retry_after: 'bald' } });
    approve('limited, no time', 'C2', 'Opa');
    serve({ status: 500 });
    approve('refused', 'C2', 'Opa');
    st({ op: 'minutes', label: 'minutes of 61 s', sec: 61 }, () => new G.ApprovalRateLimited(61).minutes);
    st({ op: 'minutes', label: 'minutes of 1 s', sec: 1 }, () => new G.ApprovalRateLimited(1).minutes);
    st({ op: 'minutes', label: 'minutes unknown', sec: null }, () => new G.ApprovalRateLimited(null).minutes);

    // ── The grants store ──
    st({ op: 'grants', label: 'after approving' }, () => G.loadCallGrants());
    const adopt = (label: string, report: Record<string, unknown>) => st({ op: 'adopt', label, report: JSON.stringify(report) }, () => G.adoptReportedGrant(report as never));
    clock(1000);
    adopt('a newer report', { childId: K, contactId: 'C1', granted: true, atMs: now, contactDisplayName: '' });
    adopt('an older report', { childId: K, contactId: 'C1', granted: true, atMs: now - 5000 });
    adopt('the same again', { childId: K, contactId: 'C1', granted: true, atMs: now });
    adopt('a new pair with a key', { childId: K, contactId: 'C3', granted: true, atMs: now, contactDisplayName: 'Tante', contactPublicKeyJwk: { kty: 'EC', x: 'c3' } });
    adopt('a revoke older than the grant', { childId: K, contactId: 'C3', granted: false, atMs: now - 1 });
    clock(1000);
    adopt('a revoke', { childId: K, contactId: 'C3', granted: false, atMs: now });
    adopt('a grant over the deletion note', { childId: K, contactId: 'C3', granted: true, atMs: now - 1 });
    adopt('a grant after the deletion note', { childId: K, contactId: 'C3', granted: true, atMs: now + 1 });
    adopt('a revoke of nothing', { childId: K, contactId: 'C9', granted: false, atMs: now });
    for (const [label, r] of [
      ['no child', { childId: '', contactId: 'C1', granted: true, atMs: now }],
      ['a time as text', { childId: K, contactId: 'C1', granted: true, atMs: String(now + 99) }],
      ['time 0', { childId: K, contactId: 'C1', granted: true, atMs: 0 }],
      ['a numeric child id', { childId: 5, contactId: 'C1', granted: true, atMs: now + 50 }],
    ] as const) adopt(label, r as Record<string, unknown>);
    for (const shape of [null, 'kaputt', '{}', JSON.stringify([{ childId: K, contactId: 'X', issuedAt: 1 }, 5])]) {
      raw(GRANTS, shape);
      st({ op: 'grants', label: `shape ${String(shape).slice(0, 12)}` }, () => G.loadCallGrants());
    }
    raw(GRANTS, JSON.stringify([{ childId: K, contactId: 'C1', issuedAt: 5 }, { childId: K, contactId: 'C2', issuedAt: 5 }, { childId: 'K2', contactId: 'C1', issuedAt: 5 }, { childId: 'K3', contactId: 'C4', issuedAt: 5 }]));
    st({ op: 'removeForContact', label: 'all of C1', contact: 'C1' }, () => G.removeCallGrantsForContact('C1'));
    st({ op: 'removeForContact', label: 'nobody', contact: 'nope' }, () => G.removeCallGrantsForContact('nope'));
    st({ op: 'removeForContact', label: 'no id', contact: '' }, () => G.removeCallGrantsForContact(''));
    st({ op: 'dropForChildren', label: 'K3 and K9', children: ['K3', 'K9'] }, () => G.dropCallGrantsForChildren((c) => c === 'K3' || c === 'K9'));
    st({ op: 'dropForChildren', label: 'nobody', children: [] }, () => G.dropCallGrantsForChildren(() => false));
    st({ op: 'remove', label: 'one pair', child: K, contact: 'C2' }, () => G.removeCallGrant(K, 'C2'));
    raw(GRANTS, JSON.stringify([null]));
    st({ op: 'removeForContact', label: 'on a null entry', contact: 'C1' }, () => G.removeCallGrantsForContact('C1'));
    raw(GRANTS, null);

    // ── The own devices' pot ──
    const potUp = (label: string, grant: Record<string, unknown>) => st({ op: 'potUpsert', label, grant: JSON.stringify(grant) }, async () => { await SE.applySyncState({ type: 'sync_state', full: false, maxSeq: 1, pots: { call_grant: [grant] } } as never); return null; });
    potUp('a grant of my child', { childId: K, contactId: 'P1', issuedAt: now });
    potUp('an older one', { childId: K, contactId: 'P1', issuedAt: now - 10, contactDisplayName: 'alt' });
    potUp('a newer one', { childId: K, contactId: 'P1', issuedAt: now + 10, contactDisplayName: 'neu' });
    potUp('not my child', { childId: 'K7', contactId: 'P1', issuedAt: now });
    st({ op: 'potRemove', label: 'a removal', id: `${K}|P1` }, async () => { await SE.applySyncState({ type: 'sync_state', full: false, maxSeq: 2, pots: {}, removes: { call_grant: [{ id: `${K}|P1`, at: now + 20 }] } } as never); return null; });

    // ── Revoking and the acknowledgement ──
    st({ op: 'revoke', label: 'three pairs, one twice, one empty', grants: [{ childId: K, contactId: 'R1' }, { childId: K, contactId: 'R1' }, { childId: K, contactId: 'R2' }, { childId: K }, { childId: 'K2', contactId: 'R1' }] }, () => G.notifyContactRevoked([{ childId: K, contactId: 'R1' }, { childId: K, contactId: 'R1' }, { childId: K, contactId: 'R2' }, { childId: K }, { childId: 'K2', contactId: 'R1' }]));
    clock(1000);
    st({ op: 'revoke', label: 'R1 again: stays the first', grants: [{ childId: K, contactId: 'R1' }] }, () => G.notifyContactRevoked([{ childId: K, contactId: 'R1' }]));
    st({ op: 'has', label: 'held' }, () => G.hasPendingContactRevokes());
    st({ op: 'flush', label: 'only K2', child: 'K2' }, () => G.flushPendingContactRevokes('K2'));
    const held = () => (JSON.parse(localStorage.getItem(PENDING) ?? '[]') as Array<{ childId: string; contactId: string; createdAt: number }>);
    const ack = (label: string, build: () => Promise<Record<string, unknown>>) => st({ op: 'ack', label }, async () => {
      const msg = await build();
      return msg;
    });
    const sign = (who: typeof kid, contact: string, ts: string, at: string) => C.signData(S.getSigningKey(who as never), G.contactRevokeAckSignedData(who.deviceId, contact, ts, at));
    const stamped = async (contact: string, at: string, who = kid, ts = '2026-11-10T12:00:05.000Z') => ({ child_id: K, contact_device_id: contact, child_public_key_jwk: who.publicKeyJwk, signature: await sign(who === kid ? kid : { ...kid, privateKeyJwk: who.privateKeyJwk } as typeof kid, contact, ts, at), timestamp: ts, ...(at ? { delivery_at: at } : {}) });
    ack('unsigned', async () => ({ child_id: K, contact_device_id: 'R1' }));
    ack('nothing held', async () => stamped('R9', ''));
    ack('a foreign key', async () => stamped('R1', String(held().find((h) => h.contactId === 'R1')?.createdAt), stranger));
    ack('a bad signature', async () => ({ ...(await stamped('R1', String(held().find((h) => h.contactId === 'R1')?.createdAt))), signature: 'AAAA' }));
    ack('stamped for another revoke', async () => stamped('R1', '12345'));
    ack('a stamp that is no number', async () => stamped('R1', '12x'));
    ack('stamped, the right one', async () => stamped('R1', String(held().find((h) => h.contactId === 'R1')?.createdAt)));
    ack('unstamped, older', async () => stamped('R2', '', kid, '2026-11-10T11:00:00.000Z'));
    ack('unstamped, a stamp that does not read', async () => stamped('R2', '', kid, 'bald'));
    st({ op: 'revoke', label: 'R3', grants: [{ childId: K, contactId: 'R3' }] }, () => G.notifyContactRevoked([{ childId: K, contactId: 'R3' }]));
    ack('unstamped, newer', async () => stamped('R3', '', kid, '2026-11-11T00:00:00.000Z'));
    for (const v of ['1794312005000', '', '01', 'x1', '12345678901234567', 7, null]) st({ op: 'deliveryAt', label: `form ${JSON.stringify(v)}`, raw: v }, () => G.revokeDeliveryAt(v));
    serve({ status: 200, body: {} });
    approve('a re-approval clears the held revoke', 'R2', 'Wieder');

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      const parsed: Record<string, number | null> = {};
      try {
        if (step.op === 'adopt') {
          // The deletion note, as the web's tombstones answer it (handed in).
          const r = JSON.parse(step.report as string) as { childId?: unknown; contactId?: unknown; atMs?: unknown };
          const id = r.childId && r.contactId ? `${r.childId}|${r.contactId}` : '';
          step.resurrected = !!id && typeof r.atMs === 'number' && Number.isFinite(r.atMs) && T.isResurrection('call_grant', id, r.atMs);
        }
        if (step.op === 'ack') {
          // The message, then the web's own checks of it, then the handler.
          const msg = (await run()) as Record<string, unknown>;
          step.msg = msg;
          const jwk = msg.child_public_key_jwk as JsonWebKey | undefined;
          const ts = typeof msg.timestamp === 'string' ? msg.timestamp : '';
          const at = G.revokeDeliveryAt(msg.delivery_at);
          step.checks = jwk && typeof msg.signature === 'string'
            ? { key: await L.isKeySelfCertifying(K, jwk), sig: await C.verifyAnyIdentitySignature(jwk, msg.signature, G.contactRevokeAckSignedData(K, String(msg.contact_device_id), ts, at)) }
            : null;
          const ms = realParse(ts);
          parsed[ts] = Number.isNaN(ms) ? null : ms;
          await G.handleContactRevokedAck(msg as never);
          ret = null;
        } else {
          ret = (await run()) ?? null;
        }
      } catch (e) { error = e instanceof G.ApprovalRateLimited ? `limited ${e.retryAfterSec}` : (e as Error)?.message ?? 'threw'; }
      out.push({ ...step, now, error, ret, dateParse: parsed, stores: { grants: localStorage.getItem(GRANTS), pending: localStorage.getItem(PENDING) } });
    }
    localStorage.clear();
    return { about: 'a guardian\'s contact releases for a child and the held revokes (cover 4456, 4456f)', ids: { kid: K, guardian: guardian.deviceId }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    g.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; stores: { pending: string | null; grants: string | null } }>;
  if (!steps.some((s) => s.op === 'adopt')) problems.push('contact-grants: nothing adopted');
  if (!steps.some((s) => (s.error ?? '').startsWith('limited'))) problems.push('contact-grants: no limit');
  if (!steps.some((s) => s.op === 'ack' && s.label === 'stamped, the right one')) problems.push('contact-grants: no acknowledgement');
  return problems;
}
