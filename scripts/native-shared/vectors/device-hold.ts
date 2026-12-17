/**
 * Device hold vectors (cover 4456, piece 4456d): a further device of a child
 * under 12 held until the guardian says yes (`device-hold.ts`, 1951b, card
 * 2.7.10), written by the web app's own code before it ran on the core:
 *
 *   * the requests (`request`, `status`, `withdraw`) with their signed
 *     strings, which answers of the server count (the five statuses; anything
 *     else, a failed request), what `pending` and `linked` do to the sent
 *     targets (`keep: false` remembers nothing);
 *   * the sent targets from every shape, one per device id, forgotten;
 *   * the waiting device: held by the server itself, its entry from every
 *     shape (another id, names that are no texts, no `since`), a notice from
 *     the reading device (sealed to this device: `v: 1`, names cut and capped,
 *     only while the server says pending or approved), a status refresh
 *     (approved, not released, no answer), cleared;
 *   * the gap between two runs of a server nudge;
 *   * the claim of the old id when pairing;
 *   * the guardian's list (forbidden, no answer, bent rows) and answer (yes,
 *     no, refused with and without a reason, the network failing).
 *
 * After every step: the answer, the requests sent (their signatures are
 * checked against the core's strings), the events and timers, the stores.
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch (`core/tests/vectors_device_hold.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 10, 0, 0);

export async function build() {
  const env = installEnv('device-hold-vectors-4456d');
  const RealDate = Date;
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
  const realTimeout = g.setTimeout;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const X = await import('../../../src/app/lib/cross-owner-crypto');
    const H = await import('../../../src/app/lib/device-hold');
    localStorage.clear();
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof g.Event !== 'function') g.Event = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof g.CustomEvent !== 'function') g.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const timers: number[] = [];
    // Never run; ids are positive as a browser's are (0 would read as „no timer").
    g.setTimeout = (_fn: unknown, ms: number) => { timers.push(ms); return timers.length + 1000; };

    // The server, as a script: each answer is taken in turn.
    type Answer = { status: number; body?: unknown; raw?: string; fail?: string };
    const answers: Answer[] = [];
    const sent: Array<{ url: string; body: unknown }> = [];
    g.fetch = async (url: unknown, init?: { body?: string }) => {
      const u = String(url);
      if (!u.includes('/identity/device-hold') && !u.includes('/child-settings/device-holds')) return { ok: false, status: 404, json: async () => ({}) };
      sent.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
      const a = answers.shift() ?? { status: 500 };
      if (a.fail) throw new Error(a.fail);
      return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => { if (a.raw !== undefined) return JSON.parse(a.raw); return a.body; } };
    };

    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk, privateKeyJwk, displayName: name, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const kid = await make('Mia');
    const fresh = await make('Neu');
    const other = await make('Andere');
    const target = (who: { deviceId: string; publicKeyJwk: JsonWebKey }) => ({ deviceId: who.deviceId, publicKeyJwk: who.publicKeyJwk });

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const be = (who: { deviceId: string } | null, _label: string) => raw('aregoland_identity', who ? JSON.stringify(who) : null);
    const serve = (...a: Answer[]) => st({ op: 'serve', answers: a }, () => { answers.push(...a); });
    const SENT = 'aregoland_device_holds_sent';
    const WAIT = 'aregoland_device_hold_waiting';

    // ── A: the child device that reads the new device's code ──
    be(kid, 'kid');
    for (const answer of [{ status: 'free' }, { status: 'approved' }, { status: 'none' }, { status: 'weird' }, { status: 5 }, {}, null]) {
      serve({ status: 200, body: answer });
      st({ op: 'request', label: `answer ${JSON.stringify(answer)}`, target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    }
    serve({ status: 500 });
    st({ op: 'request', label: 'the server fails', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    serve({ status: 200, raw: 'kaputt' });
    st({ op: 'request', label: 'an answer that does not read', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'request', label: 'pending: remembered and held', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    clock(1000);
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'request', label: 'pending again: one entry, the newest', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'request', label: 'pending for a nest: nothing remembered', target: other.deviceId, keep: false }, () => H.requestDeviceHold(target(other), { keep: false }));
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'request', label: 'pending for another', target: other.deviceId }, () => H.requestDeviceHold(target(other)));
    st({ op: 'sent', label: 'the sent targets' }, () => H.loadSentDeviceHolds().map((h) => [h.target.deviceId, h.requestedAt]));
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'query', label: 'status', target: fresh.deviceId }, () => H.queryDeviceHold(fresh.deviceId));
    serve({ status: 200, body: { status: 'linked' } });
    st({ op: 'request', label: 'linked: forgotten', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));
    serve({ status: 200, body: { status: 'none' } });
    st({ op: 'withdraw', label: 'withdrawn', target: other.deviceId }, () => H.withdrawDeviceHold(other.deviceId));
    serve({ status: 503 });
    st({ op: 'withdraw', label: 'withdraw fails: kept', target: other.deviceId }, () => H.withdrawDeviceHold(other.deviceId));
    st({ op: 'forget', label: 'forget unknown', id: 'nope' }, () => H.forgetSentDeviceHold('nope'));
    for (const shape of [null, 'kaputt', '{}', JSON.stringify([null, 5, { target: null }, { target: { deviceId: 7 } }, { target: { deviceId: 'D1', extra: [1] }, requestedAt: 3 }, { target: { deviceId: 'D2' } }])]) {
      raw(SENT, shape);
      st({ op: 'sent', label: `shape ${String(shape).slice(0, 12)}` }, () => H.loadSentDeviceHolds().map((h) => h.target.deviceId));
    }
    st({ op: 'forget', label: 'forget on the bent list', id: 'D1' }, () => H.forgetSentDeviceHold('D1'));
    raw(SENT, null);
    be(null, 'nobody');
    st({ op: 'request', label: 'no identity', target: fresh.deviceId }, () => H.requestDeviceHold(target(fresh)));

    // ── N: the waiting device ──
    be(fresh, 'fresh');
    st({ op: 'waiting', label: 'nothing' }, () => H.loadDeviceHoldWaiting());
    st({ op: 'markOwn', label: 'held by the server' }, () => H.markOwnDeviceHeld());
    st({ op: 'waiting', label: 'held, no names' }, () => H.loadDeviceHoldWaiting());
    clock(1000);
    st({ op: 'markOwn', label: 'held again: stays as it was' }, () => H.markOwnDeviceHeld());
    for (const shape of ['kaputt', '[5]', JSON.stringify([{ deviceId: 'ANDERE', guardianNames: ['x'], since: 1, approved: true }]), JSON.stringify([{ deviceId: fresh.deviceId, guardianNames: ['Tom', 5, null], approved: 'yes' }]), JSON.stringify([{ deviceId: fresh.deviceId, guardianNames: 'Tom', since: 7, approved: true, extra: 1 }])]) {
      raw(WAIT, shape);
      st({ op: 'waiting', label: `shape ${shape.slice(0, 14)}` }, () => H.loadDeviceHoldWaiting());
    }
    raw(WAIT, null);
    const seal = (label: string, plain: string, answer: Answer | null) => {
      if (answer) serve(answer);
      st({ op: 'notice', label, plain }, async () => { await H.acceptDeviceHoldNotice(await X.encryptStringForRecipient(fresh.deviceId, fresh.publicKeyJwk, plain)); return H.loadDeviceHoldWaiting(); });
    };
    seal('a notice while pending', JSON.stringify({ v: 1, guardian_names: ['Tom', '  ', 5, 'A'.repeat(100), 'Ana'] }), { status: 200, body: { status: 'pending' } });
    clock(1000);
    seal('a notice while approved', JSON.stringify({ v: 1, guardian_names: ['Ana'] }), { status: 200, body: { status: 'approved' } });
    seal('a notice the server does not back', JSON.stringify({ v: 1, guardian_names: ['Böse'] }), { status: 200, body: { status: 'none' } });
    seal('a notice without an answer', JSON.stringify({ v: 1, guardian_names: ['Böse'] }), { status: 500 });
    seal('version 2', JSON.stringify({ v: 2, guardian_names: ['Tom'] }), null);
    seal('names not a list', JSON.stringify({ v: 1, guardian_names: 'Tom' }), null);
    seal('not JSON', 'kaputt', null);
    seal('null', 'null', null);
    st({ op: 'notice', label: 'not sealed', plain: 'plain' }, async () => { await H.acceptDeviceHoldNotice('plain text'); return H.loadDeviceHoldWaiting(); });
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'refresh', label: 'approved → pending' }, () => H.refreshOwnDeviceHold());
    serve({ status: 200, body: { status: 'pending' } });
    st({ op: 'refresh', label: 'pending again: nothing written' }, () => H.refreshOwnDeviceHold());
    serve({ status: 500 });
    st({ op: 'refresh', label: 'no answer' }, () => H.refreshOwnDeviceHold());
    serve({ status: 200, body: { status: 'none' } });
    st({ op: 'refresh', label: 'not released: the notice goes' }, async () => [await H.refreshOwnDeviceHold(), H.holdEndedDeclined()]);
    st({ op: 'refresh', label: 'nothing waits' }, () => H.refreshOwnDeviceHold());
    st({ op: 'clear', label: 'clear when empty' }, () => H.clearDeviceHoldWaiting());
    st({ op: 'markOwn', label: 'held once more' }, () => H.markOwnDeviceHeld());
    st({ op: 'clear', label: 'clear' }, () => H.clearDeviceHoldWaiting());
    be(null, 'nobody');
    st({ op: 'markOwn', label: 'no identity' }, () => H.markOwnDeviceHeld());
    be(fresh, 'fresh');

    // ── The nudge ──
    clock(60_000);
    st({ op: 'nudge', label: 'first' }, () => H.onDeviceHoldChanged());
    clock(1000);
    st({ op: 'nudge', label: 'one second on: a trailing run' }, () => H.onDeviceHoldChanged());
    clock(500);
    st({ op: 'nudge', label: 'again inside the gap: still one trailing run' }, () => H.onDeviceHoldChanged());
    clock(5000);
    st({ op: 'nudge', label: 'past the gap' }, () => H.onDeviceHoldChanged());

    // ── The claim ──
    st({ op: 'claim', label: 'a new id', newId: fresh.deviceId, eudi: 'EH' }, () => H.signDeviceHoldClaim(kid as never, fresh.deviceId, 'EH', '2026-11-10T10:00:00.000Z'));
    st({ op: 'claim', label: 'the same id', newId: kid.deviceId, eudi: 'EH' }, () => H.signDeviceHoldClaim(kid as never, kid.deviceId, 'EH', '2026-11-10T10:00:00.000Z'));

    // ── The guardian ──
    const guardian = await make('Papa');
    be(guardian, 'guardian');
    // 5734p/x: below the guardian level (18) nothing is asked — no request, an empty list.
    st({ op: 'list', label: 'list below the guardian level' }, () => H.fetchChildDeviceHolds());
    // 6576: a confirmed adult from here on, so the list's reading is still walked.
    raw('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-11-01T00:00:00.000Z', method: 'eudi', setAt: '2026-11-01T00:00:00.000Z' }));
    for (const a of [
      { status: 403 } as Answer,
      { status: 500 },
      { status: 200, raw: 'kaputt' },
      { status: 200, body: { holds: 'x' } },
      { status: 200, body: { holds: [null, 5, [], { device_id: 'D1' }, { device_id: 'D1', child_id: 'K1', device_name: '  ', requested_at: 7, state: 'odd' }, { device_id: 'D2', child_id: 'K1', device_name: 'Tablet', requested_at: '2026-11-10T09:00:00.000Z', state: 'unconfirmed', extra: 1 }] } },
      { status: 200, fail: 'offline' },
    ]) {
      serve(a);
      st({ op: 'list', label: `list ${JSON.stringify(a).slice(0, 30)}` }, () => H.fetchChildDeviceHolds());
    }
    for (const [a, approve] of [[{ status: 200, body: {} }, true], [{ status: 200, body: {} }, false], [{ status: 403, body: { error: 'not_guardian' } }, true], [{ status: 409, raw: 'kaputt' }, true], [{ status: 200, fail: 'offline' }, false]] as const) {
      serve(a as Answer);
      st({ op: 'answer', label: `answer ${approve} ${JSON.stringify(a).slice(0, 30)}`, child: 'K1', device: 'D2', approve }, () => H.answerChildDeviceHold({ childId: 'K1', deviceId: 'D2' }, approve));
    }
    be(null, 'nobody');
    st({ op: 'answer', label: 'no identity', child: 'K1', device: 'D2', approve: true }, () => H.answerChildDeviceHold({ childId: 'K1', deviceId: 'D2' }, true));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // The target as the web hands it on (its key's member order), for the replay.
      if (typeof step.target === 'string') step.targetJson = JSON.stringify(target([fresh, other].find((w) => w.deviceId === step.target) as typeof fresh));
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = (e as Error)?.message ?? 'threw'; }
      // Let the fire-and-forget runs of a nudge end inside their step.
      for (let i = 0; i < 20; i++) await Promise.resolve();
      out.push({ ...step, now, error, ret, requests: sent.splice(0), events: events.splice(0), timers: timers.splice(0), stores: { sent: localStorage.getItem(SENT), waiting: localStorage.getItem(WAIT) } });
    }
    localStorage.clear();
    return { about: 'a further device of a child under 12 held until the guardian says yes (cover 4456, 4456d)', ids: { kid: kid.deviceId, fresh: fresh.deviceId, other: other.deviceId, guardian: guardian.deviceId }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    g.fetch = realFetch;
    g.setTimeout = realTimeout;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: unknown; requests: unknown[]; timers: number[]; stores: { waiting: string | null } }>;
  if (!steps.some((s) => s.error === 'device_held_for_guardian')) problems.push('device-hold: no device was held');
  if (!steps.some((s) => s.timers.length > 0)) problems.push('device-hold: the nudge gap never waited');
  if (!steps.some((s) => s.op === 'notice' && (s.stores.waiting ?? '').includes('Tom'))) problems.push('device-hold: no notice was taken');
  return problems;
}
