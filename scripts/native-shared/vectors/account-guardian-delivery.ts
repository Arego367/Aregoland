/**
 * Guardian delivery vectors (N2, 3642o, card 2 guardian side part 1d,
 * 3900l): a guardian's setting sent to every device of the child, and its
 * re-delivery — written by the web app's own code before it ran on the core:
 *
 *   * `guardian-settings-send.ts`: one sending to five devices (sealed and
 *     sent, no key, refused for good, refused for now, no network) with and
 *     without a value, with the level beside it, with a set time and a broken
 *     one — the server request each device got, the package the guardian
 *     holds for it, the result, the re-delivery marks;
 *   * `child-settings-resend.ts`: the marks (`<child>` and `dev:<device>`),
 *     which devices and which categories still wait, whether the profile
 *     waits, and the re-delivery run over the guardian's mirror (every held
 *     category, an old 12, a reward read strictly, the house list with its
 *     `null`) with the marks it keeps.
 *
 * After every step: the answer, whether it threw, the requests in order, and
 * the stored marks, held packages and mirror. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch, which the core must keep (`core/tests/vectors_account_guardian_delivery.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const KEYS = ['aregoland_child_resend_pending', 'aregoland_pending_guardian_deliveries'];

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
  const env = installEnv('account-guardian-delivery-vectors-3900l');
  const restoreClock = installClock(Date.UTC(2026, 9, 30, 18, 0, 0));
  const realFetch = globalThis.fetch;
  const requests: unknown[] = [];
  /** child id → server answer: [status, body] or 'drop'. */
  let answers: Record<string, [number, unknown] | 'drop'> = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ path: url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''), body });
    const a = answers[(body as { child_id?: string } | null)?.child_id ?? ''] ?? [200, { ok: true }];
    if (a === 'drop') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(a[1]), { status: a[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const SEND = await import('../../../src/app/lib/guardian-settings-send');
    const RS = await import('../../../src/app/lib/child-settings-resend');
    const GC = await import('../../../src/app/lib/guardian-children');
    await core.whenCards();
    localStorage.clear();
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Parent');
    const kids = await Promise.all(['K1', 'K2', 'K3', 'K4', 'K5'].map(make));
    const [k1, k2, k3, k4, k5] = kids;
    localStorage.setItem('aregoland_identity', JSON.stringify(guardian));
    // The child's devices the guardian knows a key of (k2 has none).
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [k1, k3, k4, k5].map((k) => ({ id: k.deviceId, deviceId: k.deviceId, displayName: k.displayName, publicKeyJwk: k.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' })),
    ));
    const G = k1.deviceId; // the child's group id = its oldest device
    const linked = (ids: string[]) => localStorage.setItem('aregoland_linked_children', JSON.stringify(
      ids.map((id) => ({ childId: id, displayName: 'Kim', groupId: G })),
    ));
    linked(kids.map((k) => k.deviceId));
    const all = kids.map((k) => k.deviceId);

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const send = (label: string, ids: string[], kategorie: string, payload?: string, extra?: Record<string, unknown>, at?: string, hold?: boolean) =>
      steps.push({ step: { op: 'send', label, ids, kategorie, payload: payload ?? null, extra: extra ?? null, at: at ?? null, hold: hold ?? null }, run: async () =>
        SEND.sendGuardianSettingToChildDevices(guardian as never, ids, kategorie, 'update', payload, extra, at, hold === undefined ? {} : { hold }) });
    const raw = (key: string, value: string | null) => steps.push({ step: { op: 'raw', key, value }, run: async () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } });
    const answer = (a: typeof answers) => steps.push({ step: { op: 'answers', answers: a }, run: async () => { answers = a; } });
    const ask = (op: string, fn: () => unknown, extra: Record<string, unknown> = {}) => steps.push({ step: { op, ...extra }, run: async () => {
      const r = fn();
      return r instanceof Set ? [...r].sort() : r;
    } });

    // Sending.
    answer({ [k3.deviceId]: [403, { error: 'not_guardian' }], [k4.deviceId]: [500, { error: 'boom' }], [k5.deviceId]: 'drop' });
    send('a value to five devices', all, 'world', 'limited');
    send('the level beside it', [k1.deviceId], 'fsk', JSON.stringify({ level: 6, ts: '2026-10-30T17:00:00.000Z' }), { fsk_level: 6 }, '2026-10-30T17:00:00.000Z');
    send('without a value', [k1.deviceId, k2.deviceId], 'notifications');
    send('a broken time', [k1.deviceId], 'calls', 'false', undefined, 'gestern');
    send('only a keyless device', [k2.deviceId], 'language', 'de');
    send('no marks (the flush)', [k2.deviceId, k4.deviceId], 'strangers', 'true', undefined, undefined, false);
    answer({ [k1.deviceId]: [400, { error: 'invalid_signature' }], [k3.deviceId]: [403, { error: 'child_self_verified' }], [k4.deviceId]: [409, 'x'], [k5.deviceId]: [429, { error: 'slow_down' }] });
    send('final and healable refusals', all, 'allow_links', 'true');
    send('nobody', [], 'world', 'on');
    // The marks.
    raw('aregoland_child_resend_pending', null);
    ask('mark', () => RS.markChildForSettingsResend(G), { entry: G });
    ask('mark', () => RS.markChildForSettingsResend(G), { entry: G });
    ask('mark', () => RS.markChildForSettingsResend(''), { entry: '' });
    ask('markDevice', () => RS.markChildDeviceForResend(k3.deviceId), { device: k3.deviceId });
    ask('markDevice', () => RS.markChildDeviceForResend(''), { device: '' });
    ask('has', () => RS.hasChildSettingsResend());
    ask('awaiting', () => RS.devicesAwaitingResend([...all, 'stranger']));
    raw('aregoland_child_resend_pending', JSON.stringify(['dev:' + k3.deviceId, 5, '', null]));
    ask('awaiting', () => RS.devicesAwaitingResend(all));
    ask('has', () => RS.hasChildSettingsResend());
    for (const shape of [null, '', 'kaputt', '{}', '"x"']) {
      raw('aregoland_child_resend_pending', shape);
      ask('has', () => RS.hasChildSettingsResend());
      ask('awaiting', () => RS.devicesAwaitingResend(all));
    }
    // The guardian's mirror and the re-delivery.
    const mirror = (entry: Record<string, unknown>, under = G) => raw('aregoland_child_guardian_settings', JSON.stringify({ [under]: entry }));
    const visible = (v: unknown) => raw('aregoland_child_visible_spaces', v === undefined ? null : JSON.stringify({ [G]: v }));
    const flush = (label: string) => steps.push({ step: { op: 'flush', label }, run: async () => { await RS.flushChildSettingsResend(); return null; } });
    answer({});
    const full = {
      language: 'de', start_screen: 'calendar', notifications: { push: false, messages: true, calls: true, sounds: true },
      quiet_hours: { enabled: true, windows: [] }, room_likes: false, call_votes: true, world: 'limited', allow_links: false,
      space_search: false, strangers: true, fsk: { level: 6, ts: '2026-10-30T16:00:00.000Z' },
      rewards: { enabled: true, preset: 'family', scheme: { weeklyBonus: 5, weeklyGoalDays: 4 } },
      _at: { language: '2026-10-30T15:00:00.000Z', world: 'kaputt', visible_spaces: '2026-10-30T15:30:00.000Z' },
    };
    for (const [label, entry, vis] of [
      ['everything held', full, ['h1', 'h2']],
      ['an old 12 and a reward it would refuse', { ...full, fsk: { level: 12, ts: 'x' }, rewards: { enabled: true, ledger: 1 } }, null],
      ['a level without its time', { language: 'de', fsk: { level: 6 } }, undefined],
      ['a value no payload can carry', { language: 5, world: '', notifications: 'x' }, 'h1'],
      ['nothing held', {}, undefined],
    ] as Array<[string, Record<string, unknown>, unknown]>) {
      raw('aregoland_child_resend_pending', JSON.stringify([G, 'dev:' + k2.deviceId]));
      mirror(entry);
      visible(vis);
      ask('waiting', () => RS.settingCategoriesWaiting(G, all), { label });
      ask('devicesWaiting', () => RS.settingDevicesWaiting(all), { label });
      ask('profile', () => RS.profileWaiting(G, all), { label });
      steps.push({ step: { op: 'requests' }, run: async () => { requests.length = 0; } });
      flush(label);
    }
    // The mirror under another of the child's ids, a device no longer linked.
    mirror({ language: 'en' }, k3.deviceId);
    raw('aregoland_child_resend_pending', JSON.stringify([G, 'dev:gone', 'dev:' + k4.deviceId]));
    flush('the mirror under a sibling id');
    raw('aregoland_child_profiles', JSON.stringify({ [G]: { name: 'Kim', updatedAt: '2026-10-30T12:00:00.000Z' } }));
    ask('profile', () => RS.profileWaiting(G, all), { label: 'a profile held' });
    raw('aregoland_child_resend_pending', JSON.stringify(['dev:' + k2.deviceId]));
    ask('profile', () => RS.profileWaiting(G, all), { label: 'a profile held, a keyless device marked' });
    flush('a profile to resend');
    raw('aregoland_linked_children', '[]');
    raw('aregoland_child_resend_pending', JSON.stringify([G, 'dev:' + k1.deviceId]));
    flush('no child linked any more');

    void GC;
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      const before = requests.length;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const store = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      out.push({ ...step, ret, error, requests: requests.slice(before), store });
    }
    localStorage.clear();
    return {
      about: 'a guardian setting sent to every device of the child, and its re-delivery (card 2 guardian side part 1d, 3900l)',
      guardian: { id: guardian.deviceId, key: guardian.publicKeyJwk }, children: kids.map((k) => ({ id: k.deviceId, key: k.publicKeyJwk })),
      group: G, steps: out,
    };
  } finally {
    globalThis.fetch = realFetch;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; requests: unknown[] }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-delivery: a step threw');
  if (!steps.some((s) => s.op === 'flush' && s.requests.length > 0)) problems.push('account-guardian-delivery: nothing re-delivered');
  return problems;
}
