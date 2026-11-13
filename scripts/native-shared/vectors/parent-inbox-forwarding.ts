/**
 * Parent inbox vectors, part 2 (cover 4456, piece 4456aa): what the child's
 * device sends to its guardians in `parent-inbox.ts` (card 2 2.5; 302, 812,
 * 873s, 1349e, 1885, 2158, 590b), written by the web app's own code before it
 * ran on the core:
 *
 *   * a stranger's request forwarded (the stub that waits and the full form
 *     that is sealed — no guardian key here, so only the stub waits; a
 *     contact request once a day per stranger, the mark forgotten when the
 *     request never got into the queue);
 *   * a child's own contact scan, a child's cloud service (only a child under
 *     12), every report silent where the tier says none (but the stranger's
 *     request and the child's own ask for a house above its level);
 *   * whether a sent report waits, and the reason the child reads.
 *
 * After every step: the answer, what the web handed in (the tier, the child
 * status, the level, the store failure), and the relay queue as payloads
 * (without the random relay ids). Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_parent_inbox_forwarding.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-forwarding-vectors-4456aa');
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
    await core.whenCards();
    const I = await import('../../../src/app/lib/parent-inbox');
    const L = await import('../../../src/app/lib/child-lock');
    const T = await import('../../../src/app/lib/guardian-notify-tier');
    const S = await import('../../../src/app/lib/local-store');
    const O = await import('../../../src/app/lib/guardian-relay-outbox');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'KID', displayName: 'Kind', publicKeyJwk: {}, privateKeyJwk: {} }));
    const RELAYS = 'aregoland_pending_guardian_relays';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const account = (label: string, level: number, isChild: boolean) => st({ op: 'account', label, level, isChild }, () => { L.noteServerAccountState({ level, isChild }); });
    const settle = () => new Promise((r) => setTimeout(r, 30));
    const stranger = (label: string, req: Record<string, unknown>, at?: number) => st({ op: 'stranger', label, req: JSON.stringify(req), at: at ?? null }, async () => { I.forwardStrangerRequestToGuardians(req as never, at); await settle(); return null; });
    const scan = (label: string, req: Record<string, unknown>) => st({ op: 'scan', label, req: JSON.stringify(req) }, () => I.requestContactApproval(req as never));
    const cloud = (label: string, provider: unknown, label2: unknown) => st({ op: 'cloud', label, provider: JSON.stringify(provider ?? null), name: JSON.stringify(label2 ?? null) }, () => I.notifyGuardiansIfChildCloudService(provider as string, label2 as string));
    const clear = () => st({ op: 'clear' }, () => { localStorage.removeItem(RELAYS); });

    // ── Whether a report waits, and the reason ──
    for (const sent of ['stored', 'shelved', 'refused', 'nowhere', 'silent']) {
      st({ op: 'waits', label: sent, sent }, () => I.guardianRelayWaits(sent as never));
      st({ op: 'reason', label: sent, sent, key: O.GUARDIAN_RELAY_STORE_KEY }, () => I.guardianAskReasonKey(sent as never));
    }

    // ── A child under 12 ──
    account('a child of 6', 6, true);
    const req = (from: string, extra: Record<string, unknown> = {}) => ({ fromDeviceId: from, fromDisplayName: `Fremd ${from}`, kind: 'connect', ...extra });
    stranger('a contact request', req('S1'));
    stranger('the same again at once', req('S1'));
    clock(23 * 3600_000);
    stranger('the same after 23 hours', req('S1'));
    clock(3600_000);
    stranger('the same after a day', req('S1'));
    stranger('a message with a preview', req('S2', { kind: 'message', preview: 'p'.repeat(120), fromDisplayName: 'n'.repeat(120), fromPublicKeyJwk: { kty: 'EC' } }));
    stranger('a message again at once', req('S2', { kind: 'message', preview: 'zwei' }));
    stranger('a call', req('S3', { kind: 'call', preview: 'nicht' }));
    stranger('a long id', req('x'.repeat(100)));
    stranger('a name that is no text', req('S4', { fromDisplayName: 7 }));
    stranger('an own time', req('S5'), now - 1000);
    stranger('a key too big for the envelope', req('S6', { fromPublicKeyJwk: { x: 'k'.repeat(9000) } }));
    stranger('S6 again at once, its mark forgotten', req('S6'));
    clear();
    scan('a contact scan', { fromDeviceId: 'C1', fromDisplayName: 'Lea', fromPublicKeyJwk: { kty: 'EC' } });
    scan('a scan without a key', { fromDeviceId: 'C2'.repeat(40), fromDisplayName: null });
    cloud('a cloud service', 'nextcloud-very-long-provider-name-here', 'Meine Wolke');
    cloud('a cloud service without a name', 'gdrive', undefined);
    clear();

    // ── A child of 12, an adult ──
    account('a child of 12', 12, true);
    scan('a scan at 12', { fromDeviceId: 'C3', fromDisplayName: 'Ben' });
    cloud('a cloud service at 12', 'gdrive', 'x');
    stranger('a stranger at 12', req('S7'));
    account('an adult', 18, false);
    cloud('a cloud service of an adult', 'gdrive', 'x');
    scan('a scan of an adult', { fromDeviceId: 'C4', fromDisplayName: 'Max' });

    const strings = (v: unknown): unknown => v;
    void strings;
    const relays = () => {
      const items = S.readLocalList<Record<string, unknown>>(S.localKey(RELAYS, { travels: 'pot', pot: 'guardian_relay_pending' }));
      return items.map((i) => ({ key: i.key, payload: i.payload, createdAt: i.createdAt, sealed: Array.isArray(i.sealed) ? i.sealed.length : null }));
    };
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      step.tier = T.guardianNotifyTier();
      step.child = L.isChildAccount();
      step.fsk = L.loadFskLevel();
      if (typeof step.key === 'string') step.failure = S.localWriteFailure(O.GUARDIAN_RELAY_STORE_KEY) ?? null;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, now, error, ret, relays: relays() });
    }
    localStorage.clear();
    return { about: 'what the child sends to its guardians (cover 4456, 4456aa)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; relays: unknown[] }>;
  if (!steps.some((s) => s.op === 'stranger' && s.relays.length > 0)) problems.push('parent-inbox-forwarding: no stranger request ever waited');
  if (!steps.some((s) => s.op === 'cloud' && s.ret === 'silent') || !steps.some((s) => s.op === 'cloud' && s.ret !== 'silent')) problems.push('parent-inbox-forwarding: the cloud notice never both went and stayed silent');
  return problems;
}
