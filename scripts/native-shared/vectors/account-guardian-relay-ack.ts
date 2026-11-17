/**
 * Guardian relay receipt vectors (N2, 3642o, card 2 guardian side part 2b-2,
 * 3900v): how a child device takes the signed receipt of a guardian device —
 * written by the web app's own code in `src/app/lib/guardian-relay-outbox.ts`
 * before it ran on the core:
 *
 *   * the receipt's check — this child, one of the anchored guardian devices
 *     with THE key the entry was sealed for, the signature, the account-size
 *     section (whole, forged, half, or missing from a device that spoke it
 *     before), the state still waiting; an entry without its relay id given
 *     one where the old check read the list;
 *   * the account sizes `aregoland_guardian_account_sizes` — booked first,
 *     replacing the previous number, tidied to today's guardian devices, read
 *     from every stored shape;
 *   * the re-delivery mark, and after it: done (every device it is measured
 *     against has it and the rosters are complete), held (with its reason) or
 *     still waiting — a sealed entry on its frozen devices, an open one on the
 *     live ones.
 *
 * After every step: the answer, the stored packages, the stored sizes and the
 * diagnosis lines. What the web hands the core (child, keyed guardian devices,
 * the guardians with their devices, today's guardian devices) is recorded
 * with each receipt. Built in a process of its own (`isolated.ts`). The
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_account_guardian_relay_ack.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 9, 0, 0);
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

export async function build() {
  const env = installEnv('account-guardian-relay-ack-vectors-3900v');
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const S = await import('../../../src/app/auth/signing-key');
    const I = await import('../../../src/app/auth/identity');
    const R = await import('../../../src/app/lib/contact-device-rosters');
    const RO = await import('../../../src/app/lib/guardian-relay-outbox');
    const RC = await import('../../../src/app/lib/guardian-relay-crypto');
    const G = await import('../../../src/app/lib/diagnostics');
    const RS = await import('../../../src/app/lib/device-roster-share');
    const { attestedAccount } = await import('../../../tests/harness/attested-roster.mjs');
    await core.whenCards();
    // 4456bc: the reports go only to PROVEN guardian devices — the guardian's two
    // devices are a really attested account (the harness clears the store).
    const account = await attestedAccount();
    localStorage.clear();
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await D.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const phone = { deviceId: account.main.deviceId, displayName: 'Phone', publicKeyJwk: account.main.publicKeyJwk, privateKeyJwk: account.main.privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    const pc = { deviceId: account.second.deviceId, displayName: 'PC', publicKeyJwk: account.second.publicKeyJwk, privateKeyJwk: account.second.privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    const child = await make('Kid');
    const stranger = await make('Stranger');
    const KEY = 'aregoland_pending_guardian_relays';
    const SIZES = 'aregoland_guardian_account_sizes';
    const asChild = (identity: Record<string, unknown> = {}) => localStorage.setItem('aregoland_identity', JSON.stringify({ ...child, is_child: true, guardians: [phone.deviceId], guardian_confirmed: true, ...identity }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{ id: phone.deviceId, deviceId: phone.deviceId, displayName: 'Parent', publicKeyJwk: phone.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' }]));
    asChild();
    G.setProbeEnabled('guardian', true);
    G.clearProbe('guardian');

    const T = 'guardian_relay_ack';
    const sign = (who: typeof phone, data: string) => C.signData(S.getSigningKey(who as never), data);
    /** The receipt as the guardian device builds it (`buildGuardianRelayAck`), by hand. */
    const receipt = async (who: typeof phone, relayId: string, o: { size?: number; sizeSigned?: number; half?: 'number' | 'signature'; forge?: boolean; childId?: string; drop?: string } = {}) => {
      const childId = o.childId ?? child.deviceId;
      const msg: Record<string, unknown> = {
        type: T, child_id: childId, device_id: who.deviceId, relay_id: relayId,
        signature: await sign(who, o.forge ? `x${who.deviceId}${T}${childId}${relayId}` : `${who.deviceId}${T}${childId}${relayId}`),
      };
      if (o.size !== undefined) {
        const signed = o.sizeSigned ?? o.size;
        if (o.half !== 'signature') msg.devices = o.size;
        if (o.half !== 'number') msg.devices_signature = await sign(who, `${who.deviceId}${T}:devices${childId}${relayId}:${signed}`);
      }
      if (o.drop) delete msg[o.drop];
      return msg;
    };
    const relayIdOf = (key: string) => RO.loadGuardianRelays().find((i) => i.key === key)?.relayId ?? 'none';

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    /** A receipt handed to the child: built when the step runs (the relay id is the store's). */
    const ack = (label: string, make: () => Promise<Record<string, unknown>>) => {
      const step: Step = { op: 'ack', label };
      steps.push({
        step,
        run: async () => {
          const message = await make();
          const identity = I.loadIdentity();
          step.message = message;
          step.child = String(identity?.deviceId ?? '');
          step.recipients = RC.guardianRecipients();
          step.guardians = I.getVerwalter().map((g) => ({ id: String(g ?? ''), devices: R.getContactDevices(g).map((d) => String(d?.deviceId ?? '')) }));
          return RO.handleGuardianRelayAck(message as never);
        },
      });
    };
    const queue = (payload: Record<string, unknown>) => st({ op: 'queue', payload }, () => RO.queueGuardianRelay(payload));
    const sealed = (stub: Record<string, unknown>, full: Record<string, unknown>) => st({ op: 'sealed', stub }, () => RO.enqueueSealedGuardianRelay(stub, full));
    const scan = { t: 'contact_scan_request', from_device_id: 'd1' };
    const fsk = { t: 'fsk_request', level: 12 };

    // An open entry and a sealed one, the guardian with one device known.
    queue(scan);
    sealed({ t: 'space_join_request', space_id: 's1' }, { t: 'space_join_request', space_id: 's1', space_name: 'Schule' });
    // Refused before anything is booked.
    ack('another child', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { childId: stranger.deviceId }));
    ack('not a guardian device', () => receipt(stranger, relayIdOf('contact_scan_request:d1')));
    ack('a state that is not waiting', () => receipt(phone, 'r-unknown'));
    ack('signature over something else', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { forge: true }));
    ack('no signature', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { drop: 'signature' }));
    ack('no relay id', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { drop: 'relay_id' }));
    ack('half a section: number only', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { size: 1, half: 'number' }));
    ack('half a section: signature only', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { size: 1, half: 'signature' }));
    ack('the size turned', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { size: 1, sizeSigned: 2 }));
    ack('a size that is no count', () => receipt(phone, relayIdOf('contact_scan_request:d1'), { size: 1.5 }));
    // Without a number: marked, the open entry held (no account size).
    ack('open, no size yet', () => receipt(phone, relayIdOf('contact_scan_request:d1')));
    ack('the same again', () => receipt(phone, relayIdOf('contact_scan_request:d1')));
    // The sealed entry completes on its frozen device; the size is booked first.
    ack('sealed, with size 1', () => receipt(phone, relayIdOf('space_join_request:s1'), { size: 1 }));
    // Who spoke the size once does not fall silent.
    queue(fsk);
    ack('silent after speaking', () => receipt(phone, relayIdOf('fsk_request')));
    // A second device turns up; the guardian says two.
    st({ op: 'roster' }, () => RS.handleIncomingDeviceRoster(phone.deviceId, account.msg));
    ack('the second device, size 2', () => receipt(pc, relayIdOf('fsk_request'), { size: 2 }));
    ack('the first device, size 2', () => receipt(phone, relayIdOf('fsk_request'), { size: 2 }));
    ack('the open one, now complete', () => receipt(pc, relayIdOf('contact_scan_request:d1'), { size: 2 }));
    // Three said, two known: held with the devices missing.
    st({ op: 'clock', ms: 1000 }, () => { now += 1000; });
    queue({ t: 'group_join_request', group_id: 'g1' });
    ack('three said, phone', () => receipt(phone, relayIdOf('group_join_request:g1'), { size: 3 }));
    ack('three said, pc', () => receipt(pc, relayIdOf('group_join_request:g1'), { size: 3 }));
    // A smaller number later releases it.
    ack('two again, pc', () => receipt(pc, relayIdOf('group_join_request:g1'), { size: 2 }));
    // The stored sizes from every shape; a device no longer a guardian's is tidied away.
    for (const shape of ['kaputt', '[3]', '5', 'null', '', `{"${phone.deviceId}":0,"old-device":4}`]) {
      raw(SIZES, shape);
      queue({ t: 'group_create_request', request_id: `r-${shape.length}` });
      ack(`stored sizes ${shape.slice(0, 12)}`, () => receipt(phone, relayIdOf(`group_create_request:r-${shape.length}`), { size: 2 }));
    }
    // An entry without its relay id gets one where the check reads the list.
    queue({ t: 'stranger_request', from_device_id: 'x1' });
    st({ op: 'stripId' }, () => {
      const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Array<Record<string, unknown>>;
      list.push({ key: 'fsk_request:old', payload: { t: 'fsk_request' }, createdAt: 5 });
      localStorage.setItem(KEY, JSON.stringify(list));
    });
    ack('a migration on the way', () => receipt(phone, relayIdOf('stranger_request:x1'), { size: 2 }));
    // The child without an identity takes nothing.
    st({ op: 'noIdentity' }, () => localStorage.removeItem('aregoland_identity'));
    ack('no identity', () => receipt(phone, 'r-unknown'));
    st({ op: 'child' }, () => asChild());
    // The size is per device: a stranger's number is never booked.
    ack('a stranger with a size', () => receipt(stranger, relayIdOf('stranger_request:x1'), { size: 1 }));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const probe = G.getProbeText('guardian', 'Guardian').split('\n').filter((l) => l.includes('child→guardian')).map((l) => l.replace(/^.*?child→guardian /, ''));
      G.clearProbe('guardian');
      out.push({ ...step, now, ret, error, store: localStorage.getItem(KEY), sizes: localStorage.getItem(SIZES), probe });
    }
    localStorage.clear();
    return {
      about: 'how a child device takes the signed receipt of a guardian device (card 2 guardian side part 2b-2, 3900v)',
      phone: { id: phone.deviceId }, pc: { id: pc.deviceId }, child: { id: child.deviceId }, stranger: { id: stranger.deviceId },
      steps: out,
    };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; probe: string[] }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-relay-ack: a step threw');
  if (!steps.some((s) => s.op === 'ack' && s.ret === true)) problems.push('account-guardian-relay-ack: no receipt was taken');
  if (!steps.some((s) => s.probe.some((l) => l.includes('done')))) problems.push('account-guardian-relay-ack: no entry was done');
  if (!steps.some((s) => s.probe.some((l) => l.includes('held_devices_missing')))) problems.push('account-guardian-relay-ack: no entry was held');
  return problems;
}
