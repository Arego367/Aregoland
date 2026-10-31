/**
 * Guardian outbox vectors (N2, 3642o, card 2 guardian side part 2a, 3900q):
 * the guardian's hold-and-pull outbox (483h) as the web app runs it — written
 * by the web app's own code in `src/app/lib/guardian-delivery-outbox.ts`
 * before it ran on the core:
 *
 *   * the held packages `aregoland_pending_guardian_deliveries`: one per child
 *     device and key (a newer state replaces the older), read from every shape,
 *     removed, superseded by time, cleared for a child; the questions the
 *     family tab asks (waiting after the 15 s grace, refused, held, any);
 *   * the package as it goes out (`delivery_at`), the pull resend's gap;
 *   * the child's signed receipt and its signed refusal, and the guardian's
 *     checks of both (no signature, unknown package, a key that is not the
 *     child's, a bad signature, another package, a replay, a contradicted
 *     refusal) with what they leave held;
 *   * a flush with a genuine, a stale and an unsigned held package and a
 *     retired kind; a pressed „Erneut senden".
 *
 * After every step: the answer, whether it threw, the packages relayed (first
 * send of each line) and the stored outbox. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_account_guardian_outbox.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 9, 31, 12, 0, 0);
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

/** The relay's line: the first text each line sends is what went out. */
const relayed: unknown[] = [];
/** Let the relay's timer send. */
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
function installSocket(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.WebSocket;
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 1;
    private sent = false;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    constructor() {
      setTimeout(() => this.onopen?.(), 0);
    }
    addEventListener() {}
    removeEventListener() {}
    send(text: string) {
      const frame = JSON.parse(text) as { type?: string };
      if (this.sent || frame.type === 'join') return;
      this.sent = true;
      relayed.push(frame);
    }
    close() { this.readyState = 3; }
  }
  g.WebSocket = FakeSocket;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  return () => {
    g.WebSocket = had;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
  };
}

export async function build() {
  const env = installEnv('account-guardian-outbox-vectors-3900q');
  const restoreClock = installClock();
  const restoreSocket = installSocket();
  try {
    const C = await import('../../../src/app/auth/crypto');
    const ID = await import('../../../src/app/auth/identity');
    const GS = await import('../../../src/app/lib/guardian-grant-signing');
    const OB = await import('../../../src/app/lib/guardian-delivery-outbox');
    localStorage.clear();
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Parent');
    const child = await make('Kid');
    const other = await make('Other');
    const K = child.deviceId;
    const K2 = other.deviceId;
    const asGuardian = () => localStorage.setItem('aregoland_identity', JSON.stringify(guardian));
    const asChild = () => localStorage.setItem('aregoland_identity', JSON.stringify({ ...child, is_child: true, guardians: [guardian.deviceId], guardian_confirmed: true }));
    asGuardian();
    const sign = (who: typeof guardian, data: string) => C.signData(ID.getSigningKey(who as never), data);
    const settingMsg = async (kategorie: string, ts: string, payload = 'cipher', by = guardian) => ({
      type: 'child_settings_update', guardian_id: guardian.deviceId, child_id: K, kategorie, aktion: 'update', payload_encrypted: payload,
      signature: await sign(by, GS.guardianSettingSignedData(K, kategorie, ts, '', payload)), timestamp: ts,
    });

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const raw = (value: string | null) => st({ op: 'raw', value }, () => { if (value === null) localStorage.removeItem('aregoland_pending_guardian_deliveries'); else localStorage.setItem('aregoland_pending_guardian_deliveries', value); });
    const q = (label: string) => {
      st({ op: 'load', label }, () => OB.loadGuardianDeliveries());
      st({ op: 'waiting', label }, () => { const w = OB.waitingGuardianDeliveries([K, K2], ''); return { devices: [...w.devices].sort(), next: w.nextChangeInMs }; });
      st({ op: 'waitingKeys', label }, () => [...OB.waitingDeliveryKeys([K], 'setting:')].sort());
      st({ op: 'refusedKeys', label }, () => [...OB.refusedDeliveryKeys([K, K2])].sort());
      st({ op: 'heldKeys', label }, () => [...OB.heldDeliveryKeys([K], 'contact:')].sort());
      st({ op: 'has', label }, () => OB.hasGuardianDeliveries());
    };

    // Every stored shape.
    for (const shape of [null, '', 'kaputt', '{}', '[1,null,"x"]',
      `[{"childId":"${K}","key":"setting:world","message":{"type":"x"},"createdAt":5},{"childId":5,"key":"k","message":{}},{"childId":"${K}","key":"k2","message":null},{"childId":"${K}","key":"k3","message":{},"createdAt":"x","refusedAt":1}]`]) {
      raw(shape);
      q(`shape ${String(shape).slice(0, 20)}`);
    }
    raw(null);
    // Enqueue, dedupe, the grace, remove.
    st({ op: 'enqueue', childId: K, key: 'setting:world' }, async () => OB.enqueueGuardianDelivery(K, 'setting:world', await settingMsg('world', new Date(now).toISOString())));
    st({ op: 'enqueue', childId: K, key: 'contact:c1' }, () => OB.enqueueGuardianDelivery(K, 'contact:c1', { type: 'child_contact_approved', contact_device_id: 'c1' }));
    st({ op: 'enqueue', childId: K2, key: 'setting:world' }, () => OB.enqueueGuardianDelivery(K2, 'setting:world', { type: 'child_settings_update', kategorie: 'world' }));
    st({ op: 'enqueue', childId: '', key: 'x' }, () => OB.enqueueGuardianDelivery('', 'x', {}));
    st({ op: 'enqueue', childId: K, key: '' }, () => OB.enqueueGuardianDelivery(K, '', {}));
    q('just queued');
    st({ op: 'clock', ms: 14_999 }, () => { now += 14_999; });
    q('one ms before the grace');
    st({ op: 'clock', ms: 2 }, () => { now += 2; });
    q('past the grace');
    st({ op: 'send', childId: K, key: 'setting:world' }, async () => OB.sendGuardianDelivery(K, 'setting:world', await settingMsg('world', new Date(now).toISOString(), 'cipher2')));
    st({ op: 'remove', childId: K2, key: 'setting:world' }, () => OB.removeGuardianDelivery(K2, 'setting:world'));
    st({ op: 'remove', childId: K2, key: 'setting:world' }, () => OB.removeGuardianDelivery(K2, 'setting:world'));
    // Superseded by time.
    st({ op: 'clock', ms: 1000 }, () => { now += 1000; });
    st({ op: 'enqueue', childId: K, key: 'setting:fsk' }, () => OB.enqueueGuardianDelivery(K, 'setting:fsk', { type: 'child_settings_update', timestamp: '2026-10-31T11:00:00.000Z' }));
    st({ op: 'supersede', at: '2026-10-31T10:59:59.999Z' }, () => OB.dropSupersededGuardianDelivery(K, 'setting:fsk', '2026-10-31T10:59:59.999Z'));
    st({ op: 'supersede', at: 'gestern' }, () => OB.dropSupersededGuardianDelivery(K, 'setting:fsk', 'gestern'));
    st({ op: 'supersede', at: '2026-10-31T11:00:00.000Z' }, () => OB.dropSupersededGuardianDelivery(K, 'setting:fsk', '2026-10-31T11:00:00.000Z'));
    q('after supersede');
    // The gap and the keys.
    for (const n of [0, 1, 2, 3, 4, 5, 6, 20]) st({ op: 'gap', n }, () => OB.pullResendGapMs(n));
    st({ op: 'keys' }, () => [OB.settingDeliveryKey('world'), OB.contactDeliveryKey('c'), OB.spaceJoinDeliveryKey('s'), OB.groupJoinDeliveryKey('g'), OB.groupCreateDeliveryKey('r'), OB.childProfileDeliveryKey('k'), OB.childProfileReportDeliveryKey('k')]);
    st({ op: 'ackData' }, () => [OB.guardianDeliveryAckSignedData('k', 'setting:world', 't', ''), OB.guardianDeliveryAckSignedData('k', 'setting:world', 't', '123')]);
    st({ op: 'refusalData' }, () => OB.guardianDeliveryRefusalSignedData('k', 'contact:c', 't', '123', 'unsigned'));

    // The child's receipt, and the guardian's checks of it.
    const heldAt = () => (OB.loadGuardianDeliveries().find((i) => i.childId === K && i.key === 'setting:world')?.createdAt ?? 0);
    const ack = (label: string, mutate: (m: Record<string, unknown>) => Record<string, unknown>, deliveryAt: () => unknown = () => String(heldAt())) =>
      st({ op: 'ack', label }, async () => {
        relayed.length = 0;
        await OB.sendGuardianDeliveryAck(child as never, guardian.deviceId, 'setting:world', deliveryAt());
        await settle();
        const m = relayed.pop() as Record<string, unknown> | undefined;
        if (!m) return 'no receipt sent';
        const handled = mutate(m);
        await OB.handleGuardianDeliveryAck(handled as never);
        return { sent: m, handled };
      });
    ack('unsigned', (m) => ({ ...m, signature: undefined }));
    ack('another child key', (m) => ({ ...m, child_public_key_jwk: other.publicKeyJwk }));
    ack('a bad signature', (m) => ({ ...m, key: 'setting:world', timestamp: '2026-10-31T13:00:00.000Z' }));
    ack('for another package', (m) => m, () => '1');
    ack('an unknown package', (m) => ({ ...m, key: 'setting:nope' }));
    ack('a broken delivery stamp sends the old form', (m) => m, () => 'x');
    q('after the receipts');
    st({ op: 'enqueue', childId: K, key: 'setting:world' }, async () => OB.enqueueGuardianDelivery(K, 'setting:world', await settingMsg('world', new Date(now).toISOString(), 'cipher3')));
    st({ op: 'clock', ms: -5000 }, () => { now -= 5000; });
    ack('old form, older than the package: a replay', (m) => m, () => undefined);
    st({ op: 'clock', ms: 10000 }, () => { now += 10000; });
    ack('genuine, this package', (m) => m);
    q('after the genuine receipt');

    // The child's refusal, and the guardian's checks of it.
    st({ op: 'enqueue', childId: K, key: 'contact:c2' }, () => OB.enqueueGuardianDelivery(K, 'contact:c2', { type: 'child_contact_approved', contact_device_id: 'c2' }));
    st({ op: 'enqueue', childId: K, key: 'setting:allow_links' }, async () => OB.enqueueGuardianDelivery(K, 'setting:allow_links', await settingMsg('allow_links', new Date(now).toISOString())));
    const refuse = (label: string, key: string, reason: string, mutate: (m: Record<string, unknown>) => Record<string, unknown> = (m) => m, deliveryAt?: string) =>
      st({ op: 'refuse', label, key, reason }, async () => {
        relayed.length = 0;
        if (!label.startsWith('the same again')) now += 61_000; // the child's one-minute repeat brake
        asChild();
        const at = deliveryAt ?? String(OB.loadGuardianDeliveries().find((i) => i.childId === K && i.key === key)?.createdAt ?? 0);
        const sent = await OB.refuseGuardianDelivery(child as never, { guardianId: guardian.deviceId, key, deliveryAt: at, reason: reason as never });
        asGuardian();
        await settle();
        const m = relayed.pop() as Record<string, unknown> | undefined;
        if (!m) return { sent, verdict: null };
        const handled = mutate(m);
        return { sent, verdict: await OB.handleGuardianDeliveryRefusal(handled as never), message: m, handled };
      });
    refuse('unknown reason', 'contact:c2', 'unsigned', (m) => ({ ...m, reason: 'bored' }));
    refuse('another child key', 'contact:c2', 'unsigned', (m) => ({ ...m, child_public_key_jwk: other.publicKeyJwk }));
    refuse('for another package', 'contact:c2', 'unsigned', (m) => ({ ...m, delivery_at: '7' }));
    st({ op: 'clock', ms: 61_000 }, () => { now += 61_000; });
    refuse('unsigned, and it is unsigned', 'contact:c2', 'unsigned');
    refuse('the same again within a minute', 'contact:c2', 'unsigned');
    refuse('unsigned, but it is signed', 'setting:allow_links', 'unsigned');
    st({ op: 'clock', ms: 61_000 }, () => { now += 61_000; });
    refuse('unreadable, a setting', 'setting:allow_links', 'unreadable');
    refuse('not my guardian without proof', 'contact:c2', 'not_my_guardian');
    q('after the refusals');

    // A flush: genuine, stale, unsigned, retired.
    st({ op: 'enqueue', childId: K, key: 'setting:language' }, async () => OB.enqueueGuardianDelivery(K, 'setting:language', { ...(await settingMsg('language', new Date(now).toISOString())), payload_encrypted: 'swapped' }));
    st({ op: 'enqueue', childId: K, key: 'calendar:s1' }, () => OB.enqueueGuardianDelivery(K, 'calendar:s1', { type: 'child_calendar_sub_approved' }));
    st({ op: 'enqueue', childId: K, key: 'spacejoin:s2' }, () => OB.enqueueGuardianDelivery(K, 'spacejoin:s2', { type: 'child_space_join_approved', space_id: 's2' }));
    st({ op: 'enqueue', childId: K, key: 'setting:world' }, async () => OB.enqueueGuardianDelivery(K, 'setting:world', await settingMsg('world', new Date(now).toISOString(), 'cipher4')));
    st({ op: 'flush' }, async () => { relayed.length = 0; OB.resetPullResendsForTests(); await OB.flushGuardianDeliveries(); await settle(); return relayed.map((m) => [(m as Record<string, unknown>).type, (m as Record<string, unknown>).kategorie ?? (m as Record<string, unknown>).contact_device_id ?? null]); });
    st({ op: 'flushChild' }, async () => { relayed.length = 0; await OB.flushGuardianDeliveries(K); await settle(); return relayed.length; });
    st({ op: 'flushChild again (gap)' }, async () => { relayed.length = 0; await OB.flushGuardianDeliveries(K); await settle(); return relayed.length; });
    q('after the flush');
    // „Erneut senden" on a refused package of a kind that is not resealed.
    st({ op: 'resend', key: 'contact:c2' }, async () => { relayed.length = 0; const n = await OB.resendRefusedGuardianDelivery([K], 'contact:c2'); await settle(); return { n, relayed: relayed.length }; });
    q('after the resend');
    st({ op: 'clear', childId: K }, () => OB.clearGuardianDeliveriesForChild(K));
    st({ op: 'clear', childId: '' }, () => OB.clearGuardianDeliveriesForChild(''));
    q('cleared');

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      const before = relayed.length;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      // The relay sends on a timer: let its first send happen in its step.
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      out.push({ ...step, now, ret, error, relayed: relayed.slice(before), store: localStorage.getItem('aregoland_pending_guardian_deliveries') });
    }
    localStorage.clear();
    return { about: 'the guardian hold-and-pull outbox (card 2 guardian side part 2a, 3900q)', guardian: { id: guardian.deviceId, key: guardian.publicKeyJwk }, child: { id: K, key: child.publicKeyJwk }, other: { id: K2, key: other.publicKeyJwk }, steps: out };
  } finally {
    restoreSocket();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-outbox: a step threw');
  return problems;
}
