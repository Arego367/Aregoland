/**
 * Device note vectors (N2, cover 4455 piece b, card 2): what an account's
 * devices note about each other — written by the web app's own code before it
 * ran on the core:
 *
 *   * removed devices (`removed-devices.ts`): a note made (lock signal sent or
 *     not, key rotated or not, no id, no name), made again (it moves up),
 *     read newest first with the expired ones (14 days) swept on reading,
 *     dismissed (known, unknown), a write the store refuses (nothing spread),
 *     equal stamps (V8's sort decides), and every shape of the store;
 *   * suspended devices (`suspended-devices.ts`): the same for its own pot;
 *   * this device unlisted (`device-unlisted.ts`): registry answers booked —
 *     listed, missing, unanswered —, the hour between two that count, the day
 *     of span, a step capped at half a day, the clock running back, and every
 *     shape of the evidence;
 *   * the device directory (`device-directory.ts`): a profile from the own
 *     roster, from a contact's roster (its own device; a claimed sibling not
 *     taken), the fresher of two contacts, a name given here that is newer or
 *     older;
 *   * the cert hint (`device-cert-hint.ts`): no identity, a software key, a
 *     touch key alone, with a second device, with a cert, a guardian (and a
 *     child account that is one), contacts, a group, nobody.
 *
 * After every step: the answer, the events fired, the three note stores and
 * every other store the step wrote (the sync engine's). Built in a process of
 * its own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_account_device_notes.rs`).
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 7, 9, 0, 0);
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export async function build() {
  const env = installEnv('account-device-notes-vectors-4455b');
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
    const RM = await import('../../../src/app/lib/removed-devices');
    const SU = await import('../../../src/app/lib/suspended-devices');
    const UL = await import('../../../src/app/lib/device-unlisted');
    const DD = await import('../../../src/app/lib/device-directory');
    const CH = await import('../../../src/app/lib/device-cert-hint');
    const AK = await import('../../../src/app/lib/account-key');
    const AC = await import('../../../src/app/lib/account-key-cert');
    const C = await import('../../../src/app/auth/crypto');
    await core.whenCards();
    localStorage.clear();
    RM.initRemovedDeviceSync();
    SU.initSuspendedDeviceSync();
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    // The store door's own notices (`aregoland-local-*`) are not this module's.
    win.dispatchEvent = (e: { type: string }) => { if (!e.type.startsWith('aregoland-local-')) events.push(e.type); return true; };
    win.addEventListener = () => {};
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { removed: 'aregoland_removed_devices', suspended: 'aregoland_suspended_devices', unlisted: 'aregoland_device_unlisted' };
    const FIXTURES = new Set(['aregoland_identity', 'aregoland_account_devices', 'aregoland_contact_device_rosters', 'aregoland_peer_device_names', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_linked_children', 'aregoland_contacts', 'aregoland_group_members']);
    const iso = (ms: number) => new RealDate(ms).toISOString();

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    // A value may be made when the step runs (stamps relative to the clock then).
    const raw = (key: string, value: string | null | (() => string)) => {
      const step: Step = { op: 'raw', key, value: null };
      st(step, () => {
        const v = typeof value === 'function' ? value() : value;
        step.value = v;
        if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v);
      });
    };
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    let refuse = false;
    const realSet = localStorage.setItem.bind(localStorage);
    (localStorage as unknown as { setItem: (k: string, v: string) => void }).setItem = (k: string, v: string) => {
      if (refuse && (k === KEYS.removed || k === KEYS.suspended)) throw new Error('QuotaExceededError');
      realSet(k, v);
    };
    const refusing = (on: boolean) => st({ op: 'refuse', on }, () => { refuse = on; });

    // ── Removed devices ─────────────────────────────────────────────────────
    const removed = (label: string) => st({ op: 'removedRead', label }, () => RM.getRemovedDeviceNotes());
    const noteRemoved = (label: string, device: string, name: unknown, lock: boolean, rotated?: boolean) =>
      st({ op: 'removedNote', label, device, name: name === undefined ? null : name, lock, ...(rotated === undefined ? {} : { rotated }) },
        () => (rotated === undefined ? RM.noteDeviceRemoved(device, name as string, lock) : RM.noteDeviceRemoved(device, name as string, lock, rotated)));
    const dismissRemoved = (label: string, device: string) => st({ op: 'removedDismiss', label, device }, () => RM.dismissRemovedDeviceNote(device));

    removed('nothing noted');
    noteRemoved('the phone, lock signal sent', 'D1', 'Handy', true);
    clock(60_000);
    noteRemoved('the tablet, no lock signal, key rotated', 'D2', 'Tablet', false, true);
    clock(60_000);
    noteRemoved('a name not given', 'D3', undefined, true, false);
    noteRemoved('no id: nothing', '', 'Leer', true);
    removed('newest first');
    clock(60_000);
    noteRemoved('the phone again: it moves up', 'D1', 'Handy neu', false);
    removed('the phone first');
    clock(7 * DAY);
    noteRemoved('the laptop a week later', 'D4', 'Laptop', true);
    clock(7 * DAY);
    removed('two weeks on: the first three swept');
    dismissRemoved('dismissed', 'D4');
    dismissRemoved('an unknown device', 'D9');
    removed('empty');
    raw(KEYS.removed, () => {
      const T = iso(now - HOUR);
      return JSON.stringify([{ id: 'E1', name: 'a', updatedAt: T, lockSignalSent: true }, { id: 'E2', name: 'b', updatedAt: T, lockSignalSent: true }, { id: 'E3', name: 'c', updatedAt: iso(now - 2 * HOUR), lockSignalSent: false }, { id: 'E4', name: 'd', updatedAt: T, lockSignalSent: true }, { id: 'E5', name: 'e', updatedAt: T, lockSignalSent: true }]);
    });
    removed('equal stamps');
    for (const shape of [null, '', 'kaputt', '{}', '5', '[]', () => `[5,"x",{"id":"F1"},{"id":"F2","updatedAt":"bad"},{"id":"F3","updatedAt":"${iso(now - DAY)}","extra":1},{"updatedAt":"${iso(now)}"},{"id":"F4","updatedAt":"${iso(now + DAY)}"}]`]) {
      raw(KEYS.removed, shape);
      removed(`shape ${typeof shape === 'function' ? 'mixed' : String(shape).slice(0, 12)}`);
    }
    raw(KEYS.removed, () => `[null,{"id":"G1","name":"g","updatedAt":"${iso(now)}","lockSignalSent":true}]`);
    removed('a null note is dropped on reading');
    raw(KEYS.removed, () => `[null,{"id":"G1","name":"g","updatedAt":"${iso(now)}","lockSignalSent":true}]`);
    noteRemoved('a null note throws on noting', 'G2', 'h', true);
    dismissRemoved('and on dismissing', 'G1');
    raw(KEYS.removed, null);
    noteRemoved('a first note', 'D7', 'Alt', true);
    refusing(true);
    noteRemoved('the store refuses: nothing spread', 'D5', 'Uhr', true);
    dismissRemoved('the store refuses a dismiss', 'D5');
    refusing(false);
    noteRemoved('the watch', 'D5', 'Uhr', true);
    refusing(true);
    dismissRemoved('the store refuses a dismiss: the note stays', 'D5');
    refusing(false);
    noteRemoved('written again: the refused write is lifted', 'D6', 'PC', true);
    raw(KEYS.removed, null);

    // ── Suspended devices ───────────────────────────────────────────────────
    const suspended = (label: string) => st({ op: 'suspendedRead', label }, () => SU.getSuspendedDeviceNotes());
    const noteSuspended = (label: string, device: string, name: unknown) => st({ op: 'suspendedNote', label, device, name: name === undefined ? null : name }, () => SU.noteDeviceSuspended(device, name as string));
    const dismissSuspended = (label: string, device: string) => st({ op: 'suspendedDismiss', label, device }, () => SU.dismissSuspendedDeviceNote(device));
    suspended('nothing noted');
    noteSuspended('the phone', 'S1', 'Handy');
    clock(60_000);
    noteSuspended('no name', 'S2', undefined);
    noteSuspended('no id', '', 'x');
    suspended('newest first');
    clock(60_000);
    noteSuspended('the phone again', 'S1', 'Handy 2');
    suspended('moved up');
    refusing(true);
    noteSuspended('refused', 'S3', 'Uhr');
    dismissSuspended('refused dismiss', 'S1');
    refusing(false);
    noteSuspended('written again: lifted', 'S7', 'Uhr');
    clock(15 * DAY);
    suspended('expired: swept');
    noteSuspended('a fresh one', 'S4', 'PC');
    dismissSuspended('dismissed', 'S4');
    dismissSuspended('unknown', 'S9');
    for (const shape of ['kaputt', '{"id":"x"}', () => `[{"id":"S5","updatedAt":"${iso(now)}"},null,{"id":"S8","updatedAt":"${iso(now)}"}]`]) {
      raw(KEYS.suspended, shape);
      suspended(`shape ${typeof shape === 'function' ? 'mixed' : shape.slice(0, 12)}`);
    }
    raw(KEYS.suspended, () => `[{"id":"S5","updatedAt":"${iso(now)}"},null]`);
    noteSuspended('a null note throws', 'S6', 'y');
    raw(KEYS.suspended, null);

    // ── This device unlisted ────────────────────────────────────────────────
    const book = (label: string, state: string) => st({ op: 'registry', label, state }, () => UL.noteOwnRegistryEntry(state as never));
    const unlisted = (label: string) => st({ op: 'unlisted', label }, () => UL.isDeviceUnlisted());
    unlisted('no evidence');
    book('unanswered: nothing', 'unanswered');
    book('listed with nothing: nothing', 'listed');
    book('missing: the first', 'missing');
    clock(10 * 60_000);
    book('ten minutes on: the same breath', 'missing');
    clock(HOUR);
    book('an hour on: the second', 'missing');
    unlisted('two are not enough');
    clock(10 * HOUR);
    book('the third, eleven hours', 'missing');
    unlisted('not a day yet');
    clock(13 * HOUR);
    book('the fourth: thirteen hours count twelve', 'missing');
    unlisted('a day not reached');
    clock(HOUR);
    book('the fifth: a day of span', 'missing');
    unlisted('visible');
    book('unanswered keeps it', 'unanswered');
    unlisted('still visible');
    book('listed: it ends', 'listed');
    unlisted('gone');
    book('missing again', 'missing');
    clock(5 * 365 * DAY);
    book('a jump of years counts half a day', 'missing');
    clock(2 * HOUR);
    book('a third', 'missing');
    unlisted('half a day and two hours: not yet');
    clock(12 * HOUR);
    book('another half day', 'missing');
    unlisted('now visible');
    clock(-3 * HOUR);
    book('the clock ran back: dropped', 'missing');
    unlisted('gone after the clock ran back');
    book('missing anew', 'missing');
    clock(-HOUR);
    book('back again, nothing visible: dropped quietly', 'missing');
    for (const shape of ['', 'kaputt', 'null', '[]', '5', '{"lastAt":1,"count":2}', '{"lastAt":1,"count":3,"firstAt":0}', () => `{"lastAt":${now},"count":3,"spanMs":${DAY}}`, () => `{"lastAt":"${now}","count":3,"spanMs":${DAY}}`, () => `{"spanMs":${DAY},"count":5,"lastAt":${now - 2 * HOUR},"x":1}`, () => `{"lastAt":${now + HOUR},"count":4,"spanMs":${DAY}}`, () => `{"lastAt":${now - 30 * 60_000},"count":3,"spanMs":${DAY - 1}}`]) {
      raw(KEYS.unlisted, shape);
      const name = typeof shape === 'function' ? shape().replace(/\d{6,}/g, 'T').slice(0, 30) : shape.slice(0, 14);
      unlisted(`shape ${name}`);
      book(`missing on ${name}`, 'missing');
    }
    raw(KEYS.unlisted, () => `{"lastAt":${now},"count":3,"spanMs":${DAY}}`);
    book('listed on visible evidence', 'listed');
    raw(KEYS.unlisted, null);

    // ── The device directory ────────────────────────────────────────────────
    const profile = (label: string, device: string) => st({ op: 'profile', label, device }, () => DD.getDeviceProfile(device));
    const roster = (devices: Record<string, unknown>[]) => raw('aregoland_account_devices', JSON.stringify(Object.fromEntries(devices.map((d) => [d.deviceId, d]))));
    const P = (m: number) => iso(Date.UTC(2026, 10, 1, 8, m, 0));
    profile('no id', '');
    profile('nobody knows it', 'X1');
    roster([{ deviceId: 'O1', name: 'Mein Handy', kind: 'android-phone', shell: 'app', appVersion: '1.2', profileAt: P(1), extra: 'x' }, { deviceId: 'O2' }, { deviceId: 'O3', kind: 'windows-pc', profileAt: P(2) }]);
    profile('from the own roster', 'O1');
    profile('an own device without a profile', 'O2');
    profile('kind only', 'O3');
    raw('aregoland_contact_device_rosters', JSON.stringify({
      K1: { devices: [{ deviceId: 'K1', name: 'Lenas Handy', kind: 'iphone', profileAt: P(3) }, { deviceId: 'K2', name: 'behauptet', profileAt: P(4) }, { deviceId: 'O2', name: 'fremd', profileAt: P(5) }], updatedAt: P(3) },
      M1: { devices: [{ deviceId: 'M1', name: 'Max', profileAt: P(6) }, { deviceId: 'K1', name: 'Lenas Handy (von Max)', profileAt: P(7) }], updatedAt: P(6) },
      N1: { devices: [{ deviceId: 'N1', name: 'Alt', profileAt: P(0) }, { deviceId: 'K1', name: 'älter', profileAt: P(2) }] },
    }));
    profile('a contact names itself; the fresher list wins', 'K1');
    profile('a claimed sibling is not taken', 'K2');
    profile('an own device a contact names: not taken', 'O2');
    profile('a contact itself', 'M1');
    raw('aregoland_peer_device_names', JSON.stringify({ K1: { deviceId: 'K1', name: 'Lena', profileAt: P(8) }, M1: { deviceId: 'M1', name: 'Maxi', profileAt: P(1) }, X2: { deviceId: 'X2', name: 'Kind', profileAt: P(1) }, O3: { deviceId: 'O3', name: '', profileAt: P(9) } }));
    profile('a newer name given here', 'K1');
    profile('an older name given here', 'M1');
    profile('only a name given here', 'X2');
    profile('an empty name given here', 'O3');
    st({ op: 'cards', label: 'cards for a list', ids: ['O3', 'K1', 'X1', 'O2'] }, () => DD.buildDeviceCards(['O3', 'K1', 'X1', 'O2']));
    for (const k of ['aregoland_account_devices', 'aregoland_contact_device_rosters', 'aregoland_peer_device_names']) raw(k, null);

    // ── The cert hint ───────────────────────────────────────────────────────
    const hint = (label: string) => st({ op: 'certHint', label }, () => CH.deviceCertHintCase());
    const k = p256FromScalar(pattern(32, 77));
    const ME = await C.deriveDeviceIdFromJwk(k.publicJwk);
    const identity = (keyType: string, extra: Record<string, unknown> = {}) => raw('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: k.publicJwk, privateKeyJwk: k.privateJwk, keyType, createdAt: '2026-01-01T00:00:00.000Z', ...extra }));
    hint('no identity');
    identity('jwk');
    hint('a software key');
    identity('webauthn');
    hint('a touch key, one device');
    roster([{ deviceId: ME }]);
    hint('only itself in the roster');
    roster([{ deviceId: ME }, { deviceId: 'Z2' }]);
    hint('a second device, nobody to prove to');
    raw('aregoland_group_members', JSON.stringify({ g1: [{ deviceId: 'Q1' }, { deviceId: 'Z2' }] }));
    hint('the second device is in a group');
    raw('aregoland_contacts', JSON.stringify([{ id: 'C1', deviceId: 'C1', name: 'Lena', displayName: 'Lena' }]));
    hint('contacts');
    raw('aregoland_linked_children', JSON.stringify([{ childId: 'A1', displayName: 'Kind' }]));
    hint('a linked child: guardian');
    identity('webauthn', { is_child: true });
    hint('a child account with a linked child: contacts');
    identity('webauthn');
    st({ op: 'accountKey', label: 'an account key and its cert' }, async () => {
      const rec = await AK.ensureAccountKey();
      const jwk = rec ? AK.getAccountPublicKeyJwk() : null;
      if (!jwk) throw new Error('no account key');
      const pub = AC.accountKeyCertPayload(jwk).replace(/^aregoland-account-key-cert:v1:/, '');
      localStorage.setItem('aregoland_account_key_cert', JSON.stringify({ pub, sig: 'cert-sig' }));
      // The bytes travel with the step: the core's replay lays them down as they are.
      return { key: localStorage.getItem('aregoland_account_key'), cert: localStorage.getItem('aregoland_account_key_cert') };
    });
    hint('a cert: nothing');
    raw('aregoland_account_key_cert', JSON.stringify({ pub: 'other', sig: 'cert-sig' }));
    hint('a cert of an old key counts as missing');
    raw('aregoland_linked_children', null);
    raw('aregoland_contacts', null);
    hint('the group only');
    raw('aregoland_group_members', JSON.stringify({ g1: [{ deviceId: 'Q1' }] }));
    hint('nobody');
    raw('aregoland_group_members', JSON.stringify({ g1: [{ deviceId: ME }] }));
    hint('only this device in a group');

    const out: unknown[] = [];
    let before = new Map<string, string>();
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      await settle();
      const at: Record<string, unknown> = {};
      for (const [name, key] of Object.entries(KEYS)) at[name] = localStorage.getItem(key);
      const after = new Map<string, string>();
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) as string;
        after.set(key, localStorage.getItem(key) as string);
      }
      const others: Record<string, string | null> = {};
      for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
        if (FIXTURES.has(key) || Object.values(KEYS).includes(key)) continue;
        if (before.get(key) !== after.get(key)) others[key] = after.get(key) ?? null;
      }
      before = after;
      out.push({ ...step, now, error, ret, events: events.splice(0), ...at, others });
    }
    localStorage.clear();
    return { about: 'what an account\'s devices note about each other: removed and suspended devices, this device unlisted, the device directory and the cert hint (card 2, cover 4455 piece b)', ids: { me: ME }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; label?: string; ret: unknown }>;
  const thrown = steps.filter((s) => s.error).map((s) => s.label);
  if (thrown.length !== 3) problems.push(`account-device-notes: expected three throwing steps, got ${JSON.stringify(thrown)}`);
  const hints = new Set(steps.filter((s) => s.op === 'certHint').map((s) => s.ret));
  for (const h of ['none', 'guardian', 'contacts', 'groups']) if (!hints.has(h)) problems.push(`account-device-notes: no cert hint "${h}"`);
  if (!steps.some((s) => s.op === 'unlisted' && s.ret === true)) problems.push('account-device-notes: never unlisted');
  return problems;
}
