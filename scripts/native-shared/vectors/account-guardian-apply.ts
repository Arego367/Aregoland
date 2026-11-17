/**
 * Guardian apply vectors (N2, 3642o, card 2 guardian side part 1b, 3900f):
 * a guardian's setting taken over on the child device, as the web app runs it
 * — written by the web app's own code before it ran on the core:
 *
 *   * `guardian-settings.ts`: `applyGuardianSetting` for every category with
 *     the payloads it understands and the ones it does not, under four account
 *     states (a child at 0 and at 6 set by the guardian, a child at 12, an
 *     adult) — the result (`applied`, `changed`, `ignored`, `unknown`), what it
 *     wrote, the notices it sent, the lock memo; the strict end of every
 *     category (`applyGuardianSafeState`); the FSK order with its stale and
 *     12 guards and the last delivered level; the quiet windows' bounds;
 *   * `guardian-settings-crypto.ts`: a setting sealed for this device and
 *     opened (`applyGuardianSettingEncrypted`), an old plaintext payload, a
 *     package sealed for another device;
 *   * `child-safe-defaults.ts`: the one-tap reset below and from 12.
 *
 * After every step: the answer, whether it threw, the stored strings of the
 * keys the apply touches and the notices in order. Built in a process of its
 * own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch, which the core must keep
 * (`core/tests/vectors_account_guardian_apply.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const KEYS = [
  'aregoland_language', 'aregoland_start_screen', 'aregoland_notifications', 'aregoland_quiet_hours_guardian',
  'aregoland_child_settings', 'aregoland_child_room_likes', 'aregoland_child_call_votes', 'aregoland_child_allow_links',
  'aregoland_child_world_mode', 'aregoland_child_space_search', 'aregoland_child_strangers', 'aregoland_guardian_fsk_last',
  'aregoland_fsk', 'aregoland_guardian_locks', 'aregoland_reward_config', 'aregoland_notif_content',
  'aregoland_push_triggers', 'aregoland_unknown_policy',
];
const T0 = Date.UTC(2026, 9, 30, 14, 0, 0);

let now = T0;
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

const OWN_EVENTS = new Set([
  'aregoland-start-screen-changed', 'aregoland-notifications-changed', 'aregoland-room-likes-changed',
  'aregoland-call-votes-changed', 'aregoland-allow-links-changed', 'aregoland-world-mode-changed',
  'aregoland-space-search-changed', 'aregoland-child-settings-changed', 'aregoland-guardian-locks-changed',
]);
const events: string[] = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  const w = g.window as Record<string, unknown> | undefined;
  const hadW = w?.dispatchEvent;
  const spy = (e: Event) => { if (OWN_EVENTS.has(e.type)) events.push(e.type); return true; };
  g.dispatchEvent = spy;
  if (w) w.dispatchEvent = spy;
  return () => { g.dispatchEvent = had; if (w) w.dispatchEvent = hadW; };
}

const ME = '0123456789abcdef01234567';
const G1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const W = (o: Record<string, unknown> = {}) => ({ id: 'w1', label: 'Schule', start: '08:00', end: '13:00', days: [1, 2, 3], ...o });
const PAYLOADS: Record<string, string[]> = {
  language: ['de', ' en ', 'xx', '', 'DE', 'tr'],
  start_screen: ['dashboard', ' world ', 'discover', 'nope', 'calendar'],
  notifications: ['{"push":true,"messages":0,"calls":"x","sounds":true,"extra":1}', '{}', 'null', '5', 'kaputt', '[]', '"s"', '{"push":true,"messages":0,"calls":"x","sounds":true}'],
  quiet_hours: [
    JSON.stringify({ enabled: true, windows: [W()] }),
    JSON.stringify({ enabled: true, windows: [W()] }),
    JSON.stringify({ enabled: 1, windows: [W({ id: '', label: 'x'.repeat(80), days: [1, 1, 6] }), W({ id: 'y'.repeat(70), label: 5 })] }),
    JSON.stringify({ enabled: false }),
    JSON.stringify({ enabled: true, windows: null }),
    JSON.stringify({ enabled: true, windows: [W({ start: '24:00' })] }),
    JSON.stringify({ enabled: true, windows: [W({ end: '8:00' })] }),
    JSON.stringify({ enabled: true, windows: [W({ days: [7] })] }),
    JSON.stringify({ enabled: true, windows: [W({ days: [1, 2, 3, 4, 5, 6, 0, 1] })] }),
    JSON.stringify({ enabled: true, windows: [W({ days: [1.5] })] }),
    JSON.stringify({ enabled: true, windows: [W({ days: 'x' })] }),
    JSON.stringify({ enabled: true, windows: Array.from({ length: 21 }, (_, i) => W({ id: `w${i}` })) }),
    JSON.stringify({ enabled: true, windows: [null] }),
    JSON.stringify({ enabled: true, windows: {} }),
    'null', 'kaputt', '[]',
  ],
  visible_spaces: ['["h1",5,"h2"]', '["h2","h1"]', 'null', 'null', '{}', '[]', 'kaputt', '"h1"'],
  fsk: ['6', '0', '12', ' 6 ', '{"level":6,"ts":"2026-10-30T13:00:00.000Z"}', '{"level":0,"ts":"2020-01-01T00:00:00.000Z"}', '{"level":12}', '{"level":"6","ts":5}', 'kaputt', '18', '{"level":7}', '6'],
  room_likes: ['true', 'false', ' true ', 'yes', 'true'],
  call_votes: ['false', 'true', 'x'],
  allow_links: ['true', 'false', 'TRUE'],
  world: ['limited', 'off', 'on', 'x', ' off '],
  calls: ['false', 'true', 'x', 'false'],
  space_search: ['false', 'true', ''],
  strangers: ['false', 'true', 'nein'],
  rewards: ['{"enabled":true,"preset":"family","scheme":{"weeklyBonus":5,"weeklyGoalDays":4}}', '{"enabled":true}', 'kaputt', '{"enabled":false,"preset":"family","scheme":{"weeklyBonus":5,"weeklyGoalDays":4},"ledger":1}'],
  nope: ['x'],
  ['__proto__']: ['x'],
  '': ['x'],
};

/** The account states every category is applied under. */
const ACCOUNTS: Step[] = [
  { op: 'account', isChild: true, level: 0, method: 'parent' },
  { op: 'account', isChild: true, level: 6, method: 'parent' },
  { op: 'account', isChild: true, level: 12, method: 'eudi' },
  { op: 'account', isChild: false, level: 18, method: 'eudi' },
];

const RAW_STATE: Array<[string, string | null]> = [
  ['aregoland_notifications', '{"push":false,"messages":true,"calls":true,"sounds":true,"calendar":false,"reminderTitle":true}'],
  ['aregoland_child_settings', '{"calls_enabled":true,"max_call_participants":3}'],
  ['aregoland_language', 'de'],
  ['aregoland_guardian_fsk_last', null],
];

const STEPS: Step[] = [
  ...ACCOUNTS.flatMap((acc) => [
    acc,
    ...RAW_STATE.map(([key, value]) => ({ op: 'raw', key, value })),
    { op: 'raw', key: 'aregoland_guardian_locks', value: null },
    ...Object.entries(PAYLOADS).flatMap(([kategorie, list]) => list.map((payload) => ({ op: 'apply', kategorie, payload, guardianId: G1 }))),
    ...Object.keys(PAYLOADS).map((kategorie) => ({ op: 'safe', kategorie, guardianId: G1 })),
  ]),
  // Without a sender and with stored states the apply has to read.
  { op: 'account', isChild: true, level: 6, method: 'parent' },
  { op: 'apply', kategorie: 'world', payload: 'off' },
  { op: 'raw', key: 'aregoland_notifications', value: 'kaputt' }, { op: 'apply', kategorie: 'notifications', payload: '{"push":false,"messages":true,"calls":true,"sounds":true}' },
  { op: 'raw', key: 'aregoland_notifications', value: null }, { op: 'apply', kategorie: 'notifications', payload: '{"push":false,"messages":true,"calls":true,"sounds":true}' },
  { op: 'raw', key: 'aregoland_child_settings', value: 'null' }, { op: 'apply', kategorie: 'visible_spaces', payload: '["h1"]' }, { op: 'apply', kategorie: 'calls', payload: 'false' },
  { op: 'raw', key: 'aregoland_child_settings', value: '5' }, { op: 'apply', kategorie: 'visible_spaces', payload: '["h1"]' }, { op: 'apply', kategorie: 'visible_spaces', payload: 'null' },
  { op: 'raw', key: 'aregoland_child_settings', value: '[1]' }, { op: 'apply', kategorie: 'visible_spaces', payload: '["h1"]' }, { op: 'apply', kategorie: 'visible_spaces', payload: 'null' },
  { op: 'raw', key: 'aregoland_child_settings', value: 'kaputt' }, { op: 'apply', kategorie: 'visible_spaces', payload: '["h1"]' },
  { op: 'raw', key: 'aregoland_child_settings', value: '{"visibleSpaceIds":["h1","h2"],"calls_enabled":false}' }, { op: 'apply', kategorie: 'visible_spaces', payload: '["h2","h1"]' },
  { op: 'apply', kategorie: 'visible_spaces', payload: '["h2"]' }, { op: 'apply', kategorie: 'visible_spaces', payload: 'null' }, { op: 'apply', kategorie: 'visible_spaces', payload: 'null' },
  { op: 'raw', key: 'aregoland_guardian_fsk_last', value: 'x' }, { op: 'apply', kategorie: 'fsk', payload: '0' },
  { op: 'raw', key: 'aregoland_guardian_fsk_last', value: '6' }, { op: 'apply', kategorie: 'fsk', payload: '6' },
  // A stale order: set before the level the account holds now.
  { op: 'raw', key: 'aregoland_fsk', value: '{"level":6,"verified":false,"verifiedAt":null,"method":"parent","setAt":"2026-10-30T13:30:00.000Z"}' },
  { op: 'apply', kategorie: 'fsk', payload: '{"level":0,"ts":"2026-10-30T13:00:00.000Z"}' },
  { op: 'apply', kategorie: 'fsk', payload: '{"level":0,"ts":"2026-10-30T13:45:00.000Z"}' },
  // Sealed for this device, sealed for another, an old plaintext.
  { op: 'sealed', kategorie: 'world', text: 'limited', to: 'me' },
  { op: 'sealed', kategorie: 'allow_links', text: 'true', to: 'other' },
  { op: 'sealed', kategorie: 'language', text: 'xx', to: 'me' },
  { op: 'sealed', kategorie: 'room_likes', text: 'true', to: 'me', mangle: true },
  { op: 'plain', kategorie: 'world', payload: 'off' },
  { op: 'plain', kategorie: 'visible_spaces', payload: '["h9"]' },
  { op: 'plain', kategorie: 'strangers', payload: 'true' },
  // The one-tap reset.
  { op: 'account', isChild: true, level: 6, method: 'parent' }, { op: 'safeDefaults' },
  { op: 'account', isChild: true, level: 12, method: 'eudi' }, { op: 'safeDefaults' },
];

export async function build() {
  const env = installEnv('account-guardian-apply-vectors-3900f');
  const restoreClock = installClock();
  const restoreEvents = installEvents();
  const realFetch = globalThis.fetch;
  const posted: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    posted.push(url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const GS = await import('../../../src/app/lib/guardian-settings');
    const GC = await import('../../../src/app/lib/guardian-settings-crypto');
    const SD = await import('../../../src/app/lib/child-safe-defaults');
    const CL = await import('../../../src/app/lib/child-lock');
    const LG = await import('../../../src/app/lib/languages');
    const FC = await import('../../../src/app/lib/fsk-catalog');
    const QH = await import('../../../src/app/lib/quiet-hours');
    const FS = await import('../../../src/app/auth/fsk');
    // What the web reads from other cards for one apply (the adapter's `applyFacts`).
    const factsFor = (k: string) => ({
      self: CL.isChildSelfDetermined(),
      languages: [...LG.LANGUAGE_CODES],
      blockedScreens: (GS.startScreens() as readonly string[]).filter((x) => FC.isScreenFskBlocked(x)),
      quiet: JSON.stringify(QH.loadGuardianQuietHours()),
      fsk: FS.loadFsk(),
      kategorie: k,
    });
    await core.whenCards();
    localStorage.clear();
    const keyPair = async () => {
      const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      return { pub: await crypto.subtle.exportKey('jwk', k.publicKey), priv: await crypto.subtle.exportKey('jwk', k.privateKey) };
    };
    const mine = await keyPair();
    const other = await keyPair();
    const identity = (isChild: boolean) => ({
      deviceId: ME, displayName: 'Kim', publicKeyJwk: mine.pub, createdAt: '2026-01-01T00:00:00.000Z',
      ...(isChild ? { is_child: true, guardian_ids: [G1] } : {}),
    });
    now = T0;
    const out: unknown[] = [];
    for (const step of STEPS) {
      let ret: unknown;
      let error: string | null = null;
      let sealed: string | undefined;
      const facts = typeof step.kategorie === 'string' ? factsFor(step.kategorie) : null;
      events.length = 0;
      posted.length = 0;
      now += 1000;
      try {
        switch (step.op) {
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            break;
          case 'account':
            localStorage.setItem('aregoland_identity', JSON.stringify(identity(step.isChild as boolean)));
            localStorage.setItem('aregoland_fsk', JSON.stringify({ level: step.level, verified: step.method === 'eudi', verifiedAt: null, method: step.method }));
            break;
          case 'apply': ret = GS.applyGuardianSetting(step.kategorie as string, step.payload as string, step.guardianId as string | undefined); break;
          case 'safe': ret = GS.applyGuardianSafeState(step.kategorie as string, step.guardianId as string | undefined); break;
          case 'sealed': {
            const target = step.to === 'me' ? mine.pub : other.pub;
            sealed = await GC.encryptGuardianSettingPayload(step.to === 'me' ? ME : 'ffffffffffffffffffffffff', target, step.text as string);
            if (step.mangle) sealed = sealed.slice(0, -8) + (sealed.slice(-8, -4) === 'AAAA' ? 'BBBB' : 'AAAA') + sealed.slice(-4);
            ret = await GS.applyGuardianSettingEncrypted(step.kategorie as string, sealed, mine.priv, ME, G1);
            break;
          }
          case 'plain': ret = await GS.applyGuardianSettingEncrypted(step.kategorie as string, step.payload as string, mine.priv, ME, G1); break;
          case 'safeDefaults': ret = await SD.resetToSafeChildDefaults(); break;
          default: throw new Error(`guardian apply vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      // Let what a step left running (the language load) finish in its step.
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      const store = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      out.push({ ...step, ...(facts ? { facts } : {}), ...(sealed ? { sealed } : {}), now, ret: ret === undefined ? null : ret, error, events: [...events], posted: [...posted], store });
    }
    localStorage.clear();
    return { about: 'a guardian setting taken over on the child device (card 2 guardian side part 1b, 3900f)', me: ME, keys: { mine: mine.priv, other: other.priv }, steps: out };
  } finally {
    globalThis.fetch = realFetch;
    restoreEvents();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: Record<string, unknown> | null; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-apply: a step threw');
  const rets = steps.filter((s) => s.op === 'apply').map((s) => s.ret ?? {});
  for (const flag of ['changed', 'ignored', 'unknown']) {
    if (!rets.some((r) => r[flag])) problems.push(`account-guardian-apply: never ${flag}`);
  }
  if (!steps.some((s) => s.op === 'sealed' && s.ret?.unopened)) problems.push('account-guardian-apply: nothing unopened');
  return problems;
}
