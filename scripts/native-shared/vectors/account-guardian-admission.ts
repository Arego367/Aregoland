/**
 * Guardian admission vectors (N2, 3642o, card 2 guardian side part 1c,
 * 3900g): the one door a guardian's setting passes on the child device, and
 * the strings a guardian signs — written by the web app's own code before it
 * ran on the core:
 *
 *   * `guardian-setting-admission.ts`: `admitGuardianSetting` with every
 *     reason — fields missing, not one of my guardians, not confirmed by the
 *     server, a bad format, no key, a forged or changed value signature, the
 *     level beside it, a newer format with its frozen head (naming this device
 *     or another, signed or forged), the replay ledger per category (older,
 *     equal, unreadable time) — with real guardian keys and signatures;
 *   * `guardian-grant-signing.ts`: the setting's signed string, its head and
 *     the level field;
 *   * `child-switches-send.ts`: the three switches' signed values and the
 *     request a guardian sends.
 *
 * After every step: the answer, whether it threw, the facts the web read
 * (my guardian, confirmed), the key the resolver gave and the stored ledger.
 * Built in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_guardian_admission.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

/** The switch request stamps `new Date()`: a fixed clock keeps the file stable. */
function installClock(at: number): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(at);
      else super(...(a as [number]));
    }
    static now() { return at; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('account-guardian-admission-vectors-3900g');
  const restoreClock = installClock(Date.UTC(2026, 9, 30, 9, 0, 0));
  const realFetch = globalThis.fetch;
  const posted: unknown[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    posted.push({ path: url.replace(/^https?:\/\/[^/]+/, ''), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const C = await import('../../../src/app/auth/crypto');
    const ID = await import('../../../src/app/auth/identity');
    const GS = await import('../../../src/app/lib/guardian-grant-signing');
    const AD = await import('../../../src/app/lib/guardian-setting-admission');
    const SW = await import('../../../src/app/lib/child-switches-send');
    const SC = await import('../../../src/app/lib/share-consent');
    localStorage.clear();
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Parent');
    const stranger = await make('Stranger');
    const child = await make('Kid');
    const sign = (who: typeof guardian, data: string) => C.signData(ID.getSigningKey(who as never), data);
    const asChild = (extra: Record<string, unknown> = {}) => localStorage.setItem('aregoland_identity', JSON.stringify({
      ...child, is_child: true, guardians: [guardian.deviceId], guardian_confirmed: true, ...extra,
    }));

    let tick = Date.UTC(2026, 9, 30, 10, 0, 0);
    const ts = (d = 1000) => new Date(tick += d).toISOString();
    type Input = Record<string, unknown>;
    const signed = async (o: { kategorie?: string; fsk?: unknown; signFsk?: unknown; timestamp?: string; by?: typeof guardian; childId?: string; payload?: string; signPayload?: string } = {}): Promise<Input> => {
      const kategorie = o.kategorie ?? 'world';
      const timestamp = o.timestamp ?? ts();
      const payloadEncrypted = o.payload ?? `cipher-${tick}`;
      const signature = await sign(o.by ?? guardian, GS.guardianSettingSignedData(
        o.childId ?? child.deviceId, kategorie, timestamp, GS.guardianSettingFskField('signFsk' in o ? o.signFsk : o.fsk), o.signPayload ?? payloadEncrypted,
      ));
      return { childDeviceId: child.deviceId, kategorie, guardianId: guardian.deviceId, signature, timestamp, payloadEncrypted, fskLevel: o.fsk, guardianKeyFallback: null };
    };
    const head = async (devices: string[], kategorie: string, timestamp: string, format = 2, by = guardian) =>
      sign(by, GS.guardianSettingHeadSignedData(devices, format, kategorie, timestamp));

    let resolverKey: 'guardian' | 'stranger' | 'none' = 'guardian';
    const resolver = async () => (resolverKey === 'guardian' ? guardian.publicKeyJwk : resolverKey === 'stranger' ? stranger.publicKeyJwk : null);

    const steps: Array<{ step: Step; input?: Input; run: () => Promise<unknown> }> = [];
    const admit = (label: string, input: Input, prepare: () => void = () => asChild()) =>
      steps.push({ step: { op: 'admit', label }, input, run: async () => { prepare(); return AD.admitGuardianSetting(input as never, resolver); } });

    // Fields missing.
    const base = await signed();
    for (const f of ['childDeviceId', 'kategorie', 'guardianId', 'signature', 'timestamp']) admit(`missing ${f}`, { ...base, [f]: '' });
    // Not mine, not confirmed.
    admit('not my guardian', { ...base, guardianId: stranger.deviceId });
    admit('confirmation missing', base, () => asChild({ guardian_confirmed: undefined }));
    admit('confirmation false', base, () => asChild({ guardian_confirmed: false }));
    admit('confirmation as text', base, () => asChild({ guardian_confirmed: 'true' }));
    // Formats.
    for (const format of ['1', 0, 1.5, -1, true, [1], {}]) admit(`format ${JSON.stringify(format)}`, { ...base, format });
    for (const format of [null, undefined, 1]) admit(`format ${String(format)} counts as 1`, { ...(await signed()), format });
    // No key, a stranger's key.
    steps.push({ step: { op: 'resolver', key: 'none' }, run: async () => { resolverKey = 'none'; } });
    admit('no key', await signed());
    steps.push({ step: { op: 'resolver', key: 'stranger' }, run: async () => { resolverKey = 'stranger'; } });
    admit('a stranger signed', await signed({ by: stranger }));
    admit('my guardian signed, the stranger\'s key resolved', await signed());
    steps.push({ step: { op: 'resolver', key: 'guardian' }, run: async () => { resolverKey = 'guardian'; } });
    // Value signatures.
    admit('genuine', await signed());
    admit('another envelope under the signature', { ...(await signed()), payloadEncrypted: 'forged' });
    admit('for another child', await signed({ childId: stranger.deviceId }));
    admit('another category under the signature', { ...(await signed({ kategorie: 'world' })), kategorie: 'allow_links' });
    admit('level 6 signed and sent', await signed({ kategorie: 'fsk', fsk: 6 }));
    admit('level "6" signed, 6 sent', await signed({ kategorie: 'fsk', fsk: 6, signFsk: '6' }));
    admit('level 6 signed, 12 sent', await signed({ kategorie: 'fsk', fsk: 12, signFsk: 6 }));
    admit('no level signed, 6 sent', await signed({ kategorie: 'fsk', fsk: 6, signFsk: undefined }));
    admit('level null', await signed({ kategorie: 'fsk', fsk: null }));
    admit('a signature that is no base64', { ...(await signed()), signature: '@@@' });
    admit('an empty-looking WebAuthn signature', { ...(await signed()), signature: 'WA1:e30' });
    // The replay ledger, per category.
    const t1 = ts(60_000);
    admit('setting at t1', await signed({ kategorie: 'calls', timestamp: t1 }));
    admit('the same again (receipt repeat)', await signed({ kategorie: 'calls', timestamp: t1 }));
    admit('older than t1', await signed({ kategorie: 'calls', timestamp: new Date(Date.parse(t1) - 1).toISOString() }));
    admit('older, but another category', await signed({ kategorie: 'world', timestamp: new Date(Date.parse(t1) - 5000).toISOString() }));
    admit('an unreadable time', await signed({ kategorie: 'calls', timestamp: 'gestern' }));
    admit('a forged signature with a huge time does not move the ledger', { ...(await signed({ kategorie: 'strangers', timestamp: '2099-01-01T00:00:00.000Z' })), payloadEncrypted: 'x' });
    admit('… so a genuine one still passes', await signed({ kategorie: 'strangers' }));
    // A newer format: only the frozen head.
    const hts = ts(60_000);
    const both = [child.deviceId, stranger.deviceId];
    admit('newer format, genuine head', { ...(await signed({ kategorie: 'rewards', timestamp: hts })), format: 2, headSignature: await head(both, 'rewards', hts), headDevices: both });
    admit('newer format, older again', { ...(await signed({ kategorie: 'rewards', timestamp: new Date(Date.parse(hts) - 1).toISOString() })), format: 3, headSignature: await head(both, 'rewards', new Date(Date.parse(hts) - 1).toISOString(), 3), headDevices: both });
    admit('newer format, head without me', { ...(await signed({ kategorie: 'language' })), format: 2, headSignature: await head([stranger.deviceId], 'language', 'x'), headDevices: [stranger.deviceId] });
    const hts2 = ts();
    admit('newer format, head for format 2 claimed as 5', { ...(await signed({ kategorie: 'language', timestamp: hts2 })), format: 5, headSignature: await head([child.deviceId], 'language', hts2, 2), headDevices: [child.deviceId] });
    admit('newer format, no head', { ...(await signed({ kategorie: 'language' })), format: 2 });
    admit('newer format, devices not a list', { ...(await signed({ kategorie: 'language' })), format: 2, headSignature: 'x', headDevices: child.deviceId });
    const hts3 = ts();
    admit('newer format, a stranger\'s head', { ...(await signed({ kategorie: 'language', timestamp: hts3 })), format: 2, headSignature: await head([child.deviceId], 'language', hts3, 2, stranger), headDevices: [child.deviceId, 5] });

    // The signed strings themselves.
    const strings: Step[] = [
      { op: 'signedData', args: ['c', 'fsk', '2026-10-30T10:00:00.000Z', '6', 'UFd2MQ=='] },
      { op: 'signedData', args: ['', '', '', '', ''] },
      { op: 'signedData', args: ['c|d', 'a|b', 't', '', 'p'] },
      { op: 'headData', args: [['b', 'a', 'B', 'ä', ''], 2, 'world', 't'] },
      { op: 'headData', args: [[], 1, '', ''] },
      { op: 'headData', args: [['a'], 1.5, 'x', 't'] },
      ...[undefined, null, 6, '6', 0, '', true, [6], { level: 6 }, 1e21, -0].map((value) => ({ op: 'fskField', value: value === undefined ? '__undefined__' : value })),
      ...[{}, { calls_enabled: true }, { calls_enabled: false, max_call_participants: 4 }, { nickname_self_edit: true, calls_enabled: false, max_call_participants: 0 }, { max_call_participants: 2.5 }]
        .map((values) => ({ op: 'switchValues', values })),
      { op: 'postSwitches', values: { calls_enabled: false } },
      { op: 'postSwitches', values: { nickname_self_edit: true, max_call_participants: 3 } },
    ];
    for (const s of strings) {
      steps.push({ step: s, run: async () => {
        switch (s.op) {
          case 'signedData': return GS.guardianSettingSignedData(...(s.args as [string, string, string, string, string]));
          case 'headData': return GS.guardianSettingHeadSignedData(...(s.args as [string[], number, string, string]));
          case 'fskField': return GS.guardianSettingFskField(s.value === '__undefined__' ? undefined : s.value);
          case 'switchValues': return SW.childSwitchesSignedValues(s.values as never);
          case 'postSwitches': {
            posted.length = 0;
            localStorage.setItem('aregoland_identity', JSON.stringify(guardian));
            await SW.postChildSwitches(guardian as never, child.deviceId, s.values as never);
            return posted[0];
          }
          default: throw new Error(`no op ${s.op}`);
        }
      } });
    }

    const out: unknown[] = [];
    for (const { step, input, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const facts = input ? {
        myGuardian: SC.isMyGuardianDevice(String(input.guardianId ?? '')),
        confirmed: ID.isVerwalterConfirmedByServer(),
      } : null;
      out.push({
        ...step, ...(input ? { input: { ...input, fskLevel: input.fskLevel === undefined ? '__undefined__' : input.fskLevel, format: 'format' in input && input.format === undefined ? '__undefined__' : input.format } } : {}),
        ...(facts ? { facts } : {}), key: resolverKey, ret, error, ledger: localStorage.getItem('aregoland_guardian_grant_ledger'),
      });
    }
    localStorage.clear();
    return {
      about: 'the one door a guardian setting passes on the child device, and the strings a guardian signs (card 2 guardian side part 1c, 3900g)',
      child: child.deviceId, guardian: { id: guardian.deviceId, key: guardian.publicKeyJwk }, stranger: { id: stranger.deviceId, key: stranger.publicKeyJwk },
      steps: out,
    };
  } finally {
    globalThis.fetch = realFetch;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: { reason?: string } | null; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-admission: a step threw');
  const reasons = new Set(steps.filter((s) => s.op === 'admit').map((s) => s.ret?.reason));
  for (const r of ['ok', 'no-signature', 'not-a-guardian', 'guardian-not-confirmed', 'bad-format', 'no-key', 'bad-signature', 'replay', 'newer-format']) {
    if (!reasons.has(r)) problems.push(`account-guardian-admission: never ${r}`);
  }
  return problems;
}
