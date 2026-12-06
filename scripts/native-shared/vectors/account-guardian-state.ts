/**
 * Child guardian state vectors (N2, 3642o, card 2 guardian side part 4c,
 * 3900am): what a child device holds of its guardians and reports back, and
 * how a guardian device takes the report — written by the web app's own code
 * in `child-guardian-state.ts` before it ran on the core:
 *
 *   * the child's state `aregoland_child_guardian_state` from every shape
 *     (settings that are a list included); a profile, settings and grants
 *     recorded — newest wins, a stamp far in the future clamped, the same
 *     value again, a time that is none —, cleared;
 *   * the one-time move of what guardians set before 1707 (lock records with
 *     the value that holds here, guardian-approved grants at the ledger's
 *     time), done once;
 *   * the report: nothing when empty, sent to every guardian device, an empty
 *     answer on a pull — each sealed report opened again to record its
 *     plaintext; a pull for this device and for another;
 *   * at the guardian: a report opened and adopted (the profile, the
 *     settings, the grants, the contact's name), every refusal (not my child,
 *     no sealed text, not PWCv1, another signer, a carried key that certifies
 *     the child, one that does not, the child id in the body another one), a
 *     report without a profile and the legacy profile sent back, the pull
 *     once per line.
 *
 * Fixed keys and a deterministic environment, so the sealed texts are the
 * same in every run. After every step: the answer, the timers asked for, what
 * went out on the relay, and every key of the store. Built in a process of its
 * own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_account_guardian_state.rs`).
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 3, 11, 0, 0);
const relayed: unknown[] = [];
const timers: number[] = [];
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };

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
    constructor() { setTimeout(() => this.onopen?.(), 0); }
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
  const env = installEnv('account-guardian-state-vectors-3900am');
  const unsocket = installSocket();
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  // The send timers are recorded, never run (a step sends explicitly); the rest run.
  const realSetTimeout = globalThis.setTimeout;
  (globalThis as unknown as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number) => {
    if ((ms ?? 0) >= 1500) { timers.push(ms ?? 0); return 0 as never; }
    return realSetTimeout(fn, ms);
  }) as never;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const X = await import('../../../src/app/lib/cross-owner-crypto');
    const S = await import('../../../src/app/lib/child-guardian-state');
    const L = await import('../../../src/app/lib/child-lock');
    const SG = await import('../../../src/app/auth/signing-key');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const who = async (seed: number) => {
      const k = p256FromScalar(pattern(32, seed));
      return { ...k, id: await C.deriveDeviceIdFromJwk(k.publicJwk) };
    };
    const KID = await who(221);
    const G1 = await who(222);
    const G2 = await who(223);
    const EVIL = await who(224);
    const ident = (w: typeof KID, extra: Record<string, unknown> = {}) => JSON.stringify({ deviceId: w.id, displayName: 'x', publicKeyJwk: w.publicJwk, privateKeyJwk: w.privateJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z', ...extra });
    const contact = (w: typeof KID, name: string) => ({ deviceId: w.id, displayName: name, publicKeyJwk: w.publicJwk });
    const STATE = 'aregoland_child_guardian_state';
    const T = (m: number) => new RealDate(Date.UTC(2026, 10, 3, 10, m, 0)).toISOString();
    const FUTURE = new RealDate(now + 3_600_000).toISOString();
    const SOON = new RealDate(now + 600_000).toISOString();

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const opened: Record<string, string> = {};

    // ── The child's state ───────────────────────────────────────────────────
    raw('aregoland_identity', ident(KID, { is_child: true, guardians: [G1.id, G2.id] }));
    for (const shape of [null, '', 'kaputt', '5', '[]', JSON.stringify({ profile: 5, settings: [{ payload: 'x', at: T(1) }], contacts: null }), JSON.stringify({ profile: { data: { firstName: 'A' }, at: T(1) }, settings: { fsk: { payload: 'p', at: T(1) } }, contacts: { C1: { granted: true, at: T(1) } }, extra: 1 })]) {
      raw(STATE, shape);
      st({ op: 'state', label: `shape ${String(shape).slice(0, 12)}` }, () => S.loadChildGuardianState());
      st({ op: 'holds' }, () => S.holdsGuardianProfile());
      st({ op: 'outdated', at: T(0) }, () => S.isGuardianProfileOutdated(T(0)));
    }
    raw(STATE, JSON.stringify({ settings: [{ payload: 'x', at: T(1) }], contacts: [] }));
    st({ op: 'setting', label: 'into a list (the write is lost)', kategorie: 'fsk', payload: 'p', at: T(2) }, () => S.recordGuardianSetting('fsk', 'p', T(2)));
    st({ op: 'setting', label: 'into a list by index', kategorie: '0', payload: 'q', at: T(2) }, () => S.recordGuardianSetting('0', 'q', T(2)));
    raw(STATE, null);
    const profile = (label: string, p: unknown, at: unknown) => st({ op: 'profile', label, profile: JSON.stringify(p), at }, () => S.recordGuardianProfile(p as never, at as never));
    profile('a time that is none', { firstName: 'Mia' }, 'kaputt');
    profile('the first', { firstName: 'Mia', lastName: 'Kurz', nickname: ' M ', status: 's', avatarBase64: 'AAA', extra: 'never', addresses: [{ a: 1 }] }, T(5));
    profile('an older one', { firstName: 'Old' }, T(3));
    profile('a newer one', { firstName: 'Mila', nickname: 'Mi' }, T(6));
    profile('far in the future', { firstName: 'Zukunft' }, FUTURE);
    profile('a later real one (the future one was clamped)', { firstName: 'Echt' }, SOON);
    const setting = (label: string, k: unknown, p: unknown, at: unknown) => st({ op: 'setting', label, kategorie: k, payload: p, at }, () => S.recordGuardianSetting(k as never, p as never, at as never));
    setting('new', 'fsk', '{"level":6}', T(5));
    setting('the same again', 'fsk', '{"level":6}', T(5));
    setting('the same time, another value', 'fsk', '{"level":0}', T(5));
    setting('older', 'fsk', '{"level":12}', T(4));
    setting('newer', 'fsk', '{"level":0}', T(7));
    setting('a time that is none', 'language', 'de', 'x');
    setting('no kind', '', 'de', T(7));
    setting('a value that is no text', 'language', 5, T(7));
    setting('another kind', 'language', 'de', T(7));
    const grant = (label: string, id: string, g: boolean, at: string, extra: Record<string, unknown> = {}) => st({ op: 'contact', label, contact: id, granted: g, at, extra: JSON.stringify(extra) }, () => S.recordGuardianContact(id, g, at, extra as never));
    grant('granted with name and key', 'C1', true, T(5), { name: 'Lena', publicKeyJwk: EVIL.publicJwk });
    grant('revoked (name and key go)', 'C1', false, T(6), { name: 'Lena' });
    grant('an older grant', 'C1', true, T(4), { name: 'Old' });
    grant('granted, an empty name', 'C2', true, T(5), { name: '' });
    grant('a time that is none', 'C3', true, 'nie');
    st({ op: 'clear' }, () => S.clearChildGuardianState());

    // ── The one-time move ───────────────────────────────────────────────────
    raw(STATE, JSON.stringify({ settings: { world: { payload: 'kept', at: T(1) } }, contacts: {} }));
    raw('aregoland_guardian_locks', JSON.stringify({ language: { at: T(2) }, fsk: { at: T(3) }, world: { at: T(4) }, room_likes: { at: T(5) }, call_votes: { at: 'nie' }, notifications: { at: T(6) }, unknown_kind: { at: T(7) }, nothing: null }));
    raw('aregoland_language', 'fr');
    raw('aregoland_guardian_fsk_last', '6');
    raw('aregoland_notifications', JSON.stringify({ push: 1, messages: 0, calls: true }));
    raw('aregoland_contacts', JSON.stringify([contact(G1, 'Mama'), contact(G2, 'Papa'), { deviceId: 'C9', displayName: 'Lena', publicKeyJwk: EVIL.publicJwk }, { deviceId: 'C8', displayName: '' }]));
    st({ op: 'approve', ids: ['C9', 'C8', 'C7', 'C6'] }, () => { for (const id of ['C9', 'C8', 'C7', 'C6']) L.markVerwalterApproved(id); });
    st({ op: 'ledger' }, async () => {
      const { contactGrantSubject } = await import('../../../src/app/lib/guardian-grant-ledger');
      localStorage.setItem('aregoland_guardian_grant_ledger', JSON.stringify({ [contactGrantSubject('C9')]: Date.UTC(2026, 9, 1, 12, 0, 0), [contactGrantSubject('C8')]: 1.7e12 + 0.5, [contactGrantSubject('C7')]: 'x' }));
    });
    st({ op: 'migrate', label: 'the move' }, () => S.migrateLegacyGuardianState());
    st({ op: 'migrate', label: 'done once' }, () => S.migrateLegacyGuardianState());
    raw('aregoland_child_guardian_state_migrated', null);
    raw('aregoland_identity', ident(KID, { guardians: [G1.id] }));
    st({ op: 'migrate', label: 'not a child' }, () => S.migrateLegacyGuardianState());
    raw('aregoland_identity', ident(KID, { is_child: true, guardians: [G1.id, G2.id] }));

    // ── The report ──────────────────────────────────────────────────────────
    raw('aregoland_child_guardian_state_migrated', '1');
    raw(STATE, null);
    let lastSent: unknown[] = [];
    const send = (label: string, answerEmpty: boolean) => st({ op: 'send', label, answerEmpty }, async () => {
      const n = await S.sendChildGuardianState({ answerEmpty });
      await settle();
      lastSent = [...relayed];
      return n;
    });
    send('nothing held', false);
    send('nothing held, a pull waits', true);
    profile('a profile to report', { firstName: 'Mia', lastName: 'Kurz' }, T(8));
    setting('a setting to report', 'fsk', '{"level":6}', T(8));
    grant('a grant to report', G2.id, true, T(8), { name: 'Papa' });
    grant('a grant about the child itself', KID.id, true, T(8));
    send('the state to both guardians', false);
    st({ op: 'pull', label: 'a pull for this device', msg: JSON.stringify({ child_id: KID.id }) }, () => S.handleGuardianPullChildState({ child_id: KID.id }));
    st({ op: 'pull', label: 'a pull for another', msg: JSON.stringify({ child_id: 'X' }) }, () => S.handleGuardianPullChildState({ child_id: 'X' }));

    // A report sealed by hand (for the refusals).
    const forge = async (o: { signer: typeof KID; body: Record<string, unknown>; jwk?: unknown; to?: typeof KID }) => {
      const body = JSON.stringify(o.body);
      const sig = await C.signData(SG.getSigningKey({ keyType: 'jwk', privateKeyJwk: o.signer.privateJwk } as never), 'aregoland-child-guardian-state:v1:' + body);
      const plain = new TextEncoder().encode(JSON.stringify({ body, sig, ...(o.jwk === undefined ? {} : { jwk: o.jwk }) }));
      const to = o.to ?? G1;
      const blob = await X.encryptForRecipient(to.id, to.publicJwk, plain.buffer.slice(0) as ArrayBuffer);
      return Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64');
    };

    // ── At the guardian ─────────────────────────────────────────────────────
    raw('aregoland_identity', ident(G1));
    raw('aregoland_contacts', JSON.stringify([contact(KID, 'Kind'), contact(G2, 'Papa')]));
    raw('aregoland_linked_children', JSON.stringify([{ childId: KID.id, groupId: KID.id, displayName: 'Kind', fsk_stufe: 6 }]));
    const open = (label: string, frame: () => Promise<Record<string, unknown>>) => {
      const step: Step = { op: 'open', label };
      steps.push({ step, run: async () => {
        const msg = await frame();
        step.msg = JSON.stringify(msg);
        // The plaintext, opened with this device's key (the core takes it from here).
        if (typeof msg.sealed === 'string') {
          try {
            const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
            const plain = await X.decryptFromSender(id.privateKeyJwk, id.deviceId, new Blob([Buffer.from(msg.sealed, 'base64')]));
            step.outer = new TextDecoder().decode(plain);
          } catch { step.outer = null; }
        }
        const out = await S.openChildGuardianState(msg as never);
        if (out.ok) opened[label] = JSON.stringify(out.state);
        return out;
      } });
    };
    const bodyOf = (state: unknown, child = KID.id) => ({ child_id: child, sent_at: T(9), state });
    const full = { profile: { data: { firstName: 'Mia', lastName: 'Kurz', nickname: 'M', extra: 1 }, at: T(8) }, settings: { fsk: { payload: '{"level":6}', at: T(8) }, language: { payload: 5, at: T(8) }, world: { payload: 'x', at: 'nie' } }, contacts: { [G2.id]: { granted: true, at: T(8), name: 'Papa', publicKeyJwk: G2.publicJwk }, [KID.id]: { granted: true, at: T(8) }, C5: { granted: 'yes', at: T(8) }, C6: { granted: false, at: T(8), name: 7 } } };
    open('the report the child sent', async () => {
      // The frame sealed for this device (the frames name no recipient): the one G1's key opens.
      for (const f of lastSent as Array<Record<string, unknown>>) {
        try {
          await X.decryptFromSender(G1.privateJwk, G1.id, new Blob([Buffer.from(String(f.sealed), 'base64')]));
          return { child_id: f.child_id, sealed: f.sealed };
        } catch { /* sealed for the other guardian */ }
      }
      return {};
    });
    st({ op: 'adopt', label: 'the sent report adopted' }, () => S.adoptChildGuardianState(KID.id, JSON.parse(opened['the report the child sent']) as never));
    open('a full report', () => forge({ signer: KID, body: bodyOf(full), jwk: KID.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    st({ op: 'adopt', label: 'the full report adopted' }, () => S.adoptChildGuardianState(KID.id, JSON.parse(opened['a full report']) as never));
    open('not my child', async () => ({ child_id: 'NOT-MINE', sealed: 'x' }));
    open('no child id', async () => ({ sealed: 'x' }));
    open('no sealed text', async () => ({ child_id: KID.id, sealed: 5 }));
    open('not PWCv1', async () => ({ child_id: KID.id, sealed: Buffer.from('hello world, no blob').toString('base64') }));
    open('another signer under the child\'s name', () => forge({ signer: EVIL, body: bodyOf(full), jwk: EVIL.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    open('the child id in the body another one', () => forge({ signer: KID, body: bodyOf(full, 'OTHER'), jwk: KID.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    open('a state that is no object', () => forge({ signer: KID, body: { child_id: KID.id, state: 5 } }).then((sealed) => ({ child_id: KID.id, sealed })));
    open('a body that is no JSON', async () => {
      const body = 'kaputt';
      const sig = await C.signData(SG.getSigningKey({ keyType: 'jwk', privateKeyJwk: KID.privateJwk } as never), 'aregoland-child-guardian-state:v1:' + body);
      const blob = await X.encryptForRecipient(G1.id, G1.publicJwk, new TextEncoder().encode(JSON.stringify({ body, sig })).buffer.slice(0) as ArrayBuffer);
      return { child_id: KID.id, sealed: Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64') };
    });
    open('a state with odd members', () => forge({ signer: KID, body: bodyOf({ profile: { data: null, at: T(8) }, settings: [{ payload: 'p', at: T(8) }], contacts: 'x' }) }).then((sealed) => ({ child_id: KID.id, sealed })));
    // The child's key not known: a carried key must certify the child.
    raw('aregoland_contacts', JSON.stringify([contact(G2, 'Papa')]));
    open('no known key, the carried one certifies', () => forge({ signer: KID, body: bodyOf({ settings: {}, contacts: {} }), jwk: KID.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    open('no known key, a carried one that does not', () => forge({ signer: EVIL, body: bodyOf({ settings: {}, contacts: {} }), jwk: EVIL.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    open('no known key, none carried', () => forge({ signer: KID, body: bodyOf({ settings: {}, contacts: {} }) }).then((sealed) => ({ child_id: KID.id, sealed })));
    raw('aregoland_contacts', JSON.stringify([contact(KID, 'Kind'), contact(G2, 'Papa')]));
    // A report without a profile: the legacy profile goes back as a report.
    raw('aregoland_child_profiles', JSON.stringify({ [KID.id]: { firstName: 'Alt', lastName: '', nickname: null, status: 'hi', updatedAt: 'kaputt' } }));
    open('a report without a profile', () => forge({ signer: KID, body: bodyOf({ settings: {}, contacts: {} }), jwk: KID.publicJwk }).then((sealed) => ({ child_id: KID.id, sealed })));
    st({ op: 'adopt', label: 'no profile: the legacy one is reported back' }, () => S.adoptChildGuardianState(KID.id, JSON.parse(opened['a report without a profile']) as never));
    st({ op: 'resend', label: 'already held in the outbox' }, () => S.resendLegacyProfileForReport(KID.id));
    const line = {};
    st({ op: 'pullAll', label: 'the pull on a new line' }, () => S.pullChildGuardianStates(line));
    st({ op: 'pullAll', label: 'the same line again' }, () => S.pullChildGuardianStates(line));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 60)}`; }
      await settle();
      const store: Record<string, string | null> = {};
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; store[k] = localStorage.getItem(k); }
      out.push({ ...step, now, error, ret, state: localStorage.getItem(STATE), store, relayed: relayed.splice(0), timers: timers.splice(0) });
    }
    localStorage.clear();
    return { about: 'what a child device holds of its guardians and reports back (card 2 guardian side part 4c, 3900am)', ids: { kid: KID.id, g1: G1.id, g2: G2.id, evil: EVIL.id }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = realSetTimeout;
    unsocket();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; label?: string; ret: unknown }>;
  const thrown = steps.filter((s) => s.error).map((s) => s.label);
  if (thrown.length) problems.push(`account-guardian-state: steps threw: ${JSON.stringify(thrown)}`);
  if (!steps.some((s) => s.op === 'open' && (s.ret as { ok?: boolean })?.ok === true)) problems.push('account-guardian-state: no report admitted');
  if (!steps.some((s) => s.op === 'send' && typeof s.ret === 'number' && s.ret > 1)) problems.push('account-guardian-state: no report to both guardians');
  return problems;
}
