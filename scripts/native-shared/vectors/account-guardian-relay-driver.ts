/**
 * Guardian relay driver vectors (N2, 3642o, card 2 guardian side part 2b-3,
 * 3900z): how a child device drives what it holds for its guardians — written
 * by the web app's own code in `src/app/lib/guardian-relay-outbox.ts` before
 * the driver ran on the core:
 *
 *   * the guardians' presence (a snapshot, a reconnect forgetting what was in
 *     flight), the flush (an entry whose object is gone dropped first, a sealed
 *     one whose devices are all gone dropped, open entries sealed for every
 *     keyed guardian device, sent only to the missing and reachable ones, a
 *     device whose receipt may still come not served again, a seal that could
 *     not reach a device holding the whole entry back);
 *   * the receipt wait running out and the device being woken, once per entry
 *     and device; a sign-on (served once per `pull_id`, one run per gap, a
 *     trailing run armed);
 *   * the pulls to every guardian device and to the proven devices of a roster;
 *   * the live profile edit; the end of the guardianship.
 *
 * The world around is faked where it reaches out: the line (`__aregolandWs`,
 * which frames go out), the clock and its timers (run when a step says so),
 * the wake call (`fetch`). The envelopes are random: what is recorded is how
 * many went and in which frame, not their bytes.
 *
 * After every step: the answer, the stored packages, the frames sent, the
 * pulls handed out, the wake calls, the timers armed and the diagnosis lines.
 * Built in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch
 * (`core/tests/vectors_account_guardian_relay_driver.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 16, 0, 0);

export async function build() {
  const env = installEnv('account-guardian-relay-driver-vectors-3900z');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  // Timers: armed with their delay, run when a step says so.
  const realSetTimeout = globalThis.setTimeout;
  let timers: Array<{ delay: number; fn: () => void }> = [];
  (globalThis as unknown as { setTimeout: unknown }).setTimeout = ((fn: () => void, delay?: number) => { timers.push({ delay: delay ?? 0, fn }); return timers.length as unknown as ReturnType<typeof setTimeout>; });
  const realFetch = globalThis.fetch;
  const wakes: string[] = [];
  (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown, init?: { body?: unknown }) => {
    let target = '?';
    try { const b = JSON.parse(String(init?.body ?? '{}')); target = String(b.target_device_id ?? b.targetDeviceId ?? b.to ?? '?'); } catch { /* not JSON */ }
    wakes.push(`${String(url).replace(/^https?:\/\/[^/]+/, '')} → ${target}`);
    return new Response('{}', { status: 200 });
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const RO = await import('../../../src/app/lib/guardian-relay-outbox');
    const B = await import('../../../src/app/lib/guardian-bitten');
    const RC = await import('../../../src/app/lib/guardian-relay-crypto');
    const I = await import('../../../src/app/auth/identity');
    const R = await import('../../../src/app/lib/contact-device-rosters');
    const G = await import('../../../src/app/lib/diagnostics');
    const RS = await import('../../../src/app/lib/device-roster-share');
    const { attestedAccount } = await import('../../../tests/harness/attested-roster.mjs');
    await core.whenCards();
    // 4456bc: the reports go only to PROVEN guardian devices — the guardian's two
    // devices are a really attested account (the harness clears the store).
    const account = await attestedAccount();
    localStorage.clear();
    const make = async () => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, publicKeyJwk, privateKeyJwk };
    };
    const phone = { deviceId: account.main.deviceId, publicKeyJwk: account.main.publicKeyJwk, privateKeyJwk: account.main.privateKeyJwk };
    const pc = { deviceId: account.second.deviceId, publicKeyJwk: account.second.publicKeyJwk, privateKeyJwk: account.second.privateKeyJwk };
    const child = await make();
    const KEY = 'aregoland_pending_guardian_relays';
    const LOST = 'G-LOST';
    const asChild = (fsk = 0, guardians: string[] = [phone.deviceId]) => {
      localStorage.setItem('aregoland_identity', JSON.stringify({ ...child, displayName: 'Kid', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z', is_child: true, guardians, guardian_confirmed: true, fsk_level: fsk }));
    };
    asChild();
    const contacts = (extra: Array<{ deviceId: string; publicKeyJwk: unknown }> = []) => localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk }, ...extra].map((c) => ({ id: c.deviceId, deviceId: c.deviceId, displayName: 'Parent', publicKeyJwk: c.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' }))));
    contacts();
    /** The guardian's proven list arrives (both devices, attested). */
    const proven = () => RS.handleIncomingDeviceRoster(phone.deviceId, account.msg);
    // The line.
    const frames: string[] = [];
    let open = true;
    let broken: string[] = [];
    (globalThis as unknown as { window: Record<string, unknown> }).window.__aregolandWs = { get readyState() { return open ? 1 : 3; }, send: (t: string) => { const f = JSON.parse(t); frames.push(`${f.type}:${Array.isArray(f.sealed) ? f.sealed.length : '-'}`); } };
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    if (typeof win.dispatchEvent !== 'function') win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { WebSocket?: unknown }).WebSocket === 'undefined') (globalThis as unknown as { WebSocket: unknown }).WebSocket = { OPEN: 1 };
    G.setProbeEnabled('guardian', true);
    G.clearProbe('guardian');
    RO.resetGuardianRelayOnlineState();

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    // Let the running flush finish: sealing is WebCrypto, which resolves off the main thread.
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => realSetTimeout(r, 15)); };
    const flush = (label: string, anyBack = false) => st({ op: 'flush', label, anyBack }, async () => { await RO.flushGuardianRelayOutbox(anyBack ? { anyGuardianBack: true } : {}); await settle(); });
    const named = (id: string) => (id === phone.deviceId ? '<phone>' : id === pc.deviceId ? '<pc>' : id);
    const presence = (online: string[], reconnected = false) => st({ op: 'presence', online: online.map(named), reconnected }, async () => { RO.noteGuardianPresence(online, { reconnected }); await settle(); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const runTimers = (label: string) => st({ op: 'timers', label }, async () => { const due = timers; timers = []; for (const t of due) t.fn(); await settle(); });
    const pulls: string[] = [];
    const relay = (target: string, m: Record<string, unknown>) => { pulls.push(`${target === phone.deviceId ? 'phone' : target === pc.deviceId ? 'pc' : target} ${String(m.type)}`); };

    // Nothing held: nothing happens.
    flush('empty');
    // Held, nobody online: nothing goes, the guardian is woken.
    st({ op: 'queue', label: 'open entry' }, () => RO.queueGuardianRelay({ t: 'contact_scan_request', from_device_id: 'D-1' }));
    st({ op: 'queue', label: 'level request' }, () => RO.queueGuardianRelay({ t: 'fsk_request', level: 12 }));
    flush('nobody online');
    // The guardian comes online: one envelope per keyed device goes, the receipt is awaited.
    presence([phone.deviceId]);
    flush('in flight: not again');
    // The wait runs out: the device is woken (once per entry).
    clock(13_000);
    runTimers('receipt wait over');
    flush('after the wait: again');
    runTimers('second wait over (already woken)');
    // A reconnect forgets what was in flight.
    presence([phone.deviceId], true);
    // A sign-on: served once per pull id, one run per gap, a trailing run armed.
    st({ op: 'returned', label: 'sign-on' }, async () => { RO.noteGuardianReturned({ child_id: child.deviceId, pull_id: 'p1' }); await settle(); });
    st({ op: 'returned', label: 'same sign-on again' }, async () => { RO.noteGuardianReturned({ child_id: child.deviceId, pull_id: 'p1' }); await settle(); });
    st({ op: 'returned', label: 'another child' }, async () => { RO.noteGuardianReturned({ child_id: 'X', pull_id: 'p2' }); await settle(); });
    st({ op: 'returned', label: 'second device within the gap' }, async () => { RO.noteGuardianReturned({ child_id: child.deviceId, pull_id: 'p3' }); await settle(); });
    st({ op: 'returned', label: 'third within the gap (folded)' }, async () => { RO.noteGuardianReturned({ child_id: child.deviceId }); await settle(); });
    clock(2_500);
    runTimers('trailing run');
    // A second device turns up; a sealed entry for a device that is gone.
    st({ op: 'roster', label: 'pc too' }, () => proven());
    st({ op: 'sealedGone', label: 'sealed for a gone device' }, () => {
      const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      list.push({ key: 'space_join_request:s9', payload: { t: 'space_join_request', space_id: 's9' }, createdAt: now, relayId: 'r-gone', deliveredTo: [], sealed: ['x'], sealedFor: ['GONE-DEVICE'] });
      localStorage.setItem(KEY, JSON.stringify(list));
    });
    // A withdrawn request: its object is gone.
    st({ op: 'withdrawn', label: 'the scan request withdrawn' }, () => { B.addGuardianBitte({ kind: 'contact', deviceId: 'D-1', displayName: '', relayId: 'x', askedAt: now }); B.withdrawGuardianBitte('contact:D-1'); });
    presence([phone.deviceId, pc.deviceId]);
    // A device whose key cannot be sealed for: the whole entry holds back.
    // 4456bc: a proven list carries only keys that are their devices' own — the device that
    // cannot be sealed for is a second guardian known by a key that is not his.
    st({ op: 'roster', label: 'a guardian with a broken key' }, () => { broken = [LOST]; asChild(0, [phone.deviceId, LOST]); contacts([{ deviceId: LOST, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA' } }]); });
    st({ op: 'queue', label: 'join request' }, () => RO.queueGuardianRelay({ t: 'group_join_request', group_id: 'g1' }));
    flush('one key broken', true);
    st({ op: 'roster', label: 'the broken guardian gone' }, () => { broken = []; asChild(); contacts(); });
    flush('all keys good', true);
    // The line closed: nothing goes, nothing is awaited.
    st({ op: 'line', label: 'closed' }, () => { open = false; });
    clock(13_000);
    runTimers('waits over');
    flush('line closed', true);
    st({ op: 'line', label: 'open' }, () => { open = true; });
    // Pulls.
    st({ op: 'pulls' }, () => RO.pullFromGuardians(child.deviceId, relay));
    st({ op: 'pulls', label: 'no child' }, () => RO.pullFromGuardians('', relay));
    st({ op: 'proven', label: 'the guardian\'s roster' }, () => RO.pullFromProvenGuardianDevices(child.deviceId, { contactDeviceId: phone.deviceId, added: [pc.deviceId, '', 5, child.deviceId, 'NEW'] }, relay));
    st({ op: 'proven', label: 'a stranger\'s roster' }, () => RO.pullFromProvenGuardianDevices(child.deviceId, { contactDeviceId: 'STRANGER', added: ['NEW'] }, relay));
    st({ op: 'proven', label: 'no detail' }, () => RO.pullFromProvenGuardianDevices(child.deviceId, null, relay));
    // The live profile edit.
    st({ op: 'profileEdit', label: 'short' }, () => RO.sendChildProfileEditLive('Emma'));
    st({ op: 'profileEdit', label: 'long' }, () => RO.sendChildProfileEditLive('😀'.repeat(40) + 'x'.repeat(30)));
    st({ op: 'line', label: 'closed again' }, () => { open = false; });
    st({ op: 'profileEdit', label: 'line closed' }, () => RO.sendChildProfileEditLive('Emma'));
    st({ op: 'line', label: 'open again' }, () => { open = true; });
    // The guardianship ends.
    st({ op: 'ended' }, () => RO.dropGuardianRelaysGuardianshipEnded());
    flush('after the end');

    const out: unknown[] = [];
    const nameOf = (id: string) => (id === phone.deviceId ? '<phone>' : id === pc.deviceId ? '<pc>' : id === child.deviceId ? '<child>' : id);
    for (const { step, run } of steps) {
      // What the web hands the core in this step (as the step starts).
      step.recipients = RC.guardianRecipients().map((r) => nameOf(r.deviceId));
      const current: string[] = [];
      for (const g of I.getVerwalter()) {
        if (!g) continue;
        if (!current.includes(nameOf(g))) current.push(nameOf(g));
        for (const d of R.getContactDevices(g)) if (d?.deviceId && !current.includes(nameOf(d.deviceId))) current.push(nameOf(d.deviceId));
      }
      step.current = current;
      step.guardians = I.getVerwalter().map((g) => ({ id: nameOf(String(g ?? '')), devices: R.getContactDevices(g).map((d) => nameOf(String(d?.deviceId ?? ''))) }));
      step.gone = RO.loadGuardianRelays().map((i) => RO.relayObjectGone(i.payload));
      step.broken = [...broken];
      step.open = open;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const probe = G.getProbeText('guardian', 'Guardian').split('\n').filter((l) => l.includes('child→guardian')).map((l) => l.replace(/^.*?child→guardian /, ''));
      G.clearProbe('guardian');
      const name = (id: string) => (id === phone.deviceId ? 'phone' : id === pc.deviceId ? 'pc' : id === child.deviceId ? 'child' : id);
      const store = (localStorage.getItem(KEY) ?? 'null').split(phone.deviceId).join('<phone>').split(pc.deviceId).join('<pc>').split(child.deviceId).join('<child>');
      out.push({
        ...step, now, error, store,
        ret: Array.isArray(ret) ? ret.map((x) => (typeof x === 'string' ? name(x) : x)) : ret,
        frames: frames.splice(0), pulls: pulls.splice(0), wakes: wakes.splice(0).map((w) => w.split(phone.deviceId).join('<phone>').split(pc.deviceId).join('<pc>')),
        timers: timers.map((t) => t.delay), probe,
      });
    }
    localStorage.clear();
    return { about: 'how a child device drives what it holds for its guardians (card 2 guardian side part 2b-3, 3900z)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = realSetTimeout;
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; frames: string[]; wakes: string[] }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-relay-driver: a step threw');
  if (!steps.some((s) => s.frames.length > 0)) problems.push('account-guardian-relay-driver: nothing was sent');
  if (!steps.some((s) => s.wakes.length > 0)) problems.push('account-guardian-relay-driver: nobody was woken');
  return problems;
}
