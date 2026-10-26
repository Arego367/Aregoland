/**
 * Account identity readers vectors (N2, 3642o, card 2 rest part 1, 3906a):
 * the readers and writers of the stored identity `aregoland_identity` outside
 * `src/app/auth/identity.ts`, written by the web app's own functions —
 *
 *   * the child lock's stored child flag (`localIsChildAccount`) and the house
 *     call's limit for a child account (`childMaxCallParticipants`);
 *   * the raw own device id of the media holders, the media reduce consent,
 *     the room tasks, the child device aliases and the contact roster
 *     (`media-holders.ts`, `media-reduce-consent.ts`, `room-tasks.ts`,
 *     `child-device-aliases.ts`, `shared-contact-profiles.ts`);
 *   * the name a shared profile carries (`shared-contact-profiles.ts`);
 *   * the own profile on the wire (`own-profile-sync.ts`): its display name,
 *     taking a received profile's name, clearing it with „Profildaten löschen";
 *   * the child state the server's answer gives back (`child-account-sync.ts`,
 *     only anchored guardians);
 *   * the header avatar's initials (`profile-avatar.ts`);
 *   * the demo child's guardians (`demo-data.ts`).
 *
 * Every reader runs over every shape the key can hold (missing, empty, broken
 * JSON, `null`, primitives, arrays, odd member types, device ids as names).
 * After every step: the answer, whether it threw, the events the page heard
 * and the exact stored strings. Built in a process of its own (`isolated.ts`).
 *
 * Since 3906a these functions are adapters over the core's account card
 * (`identity` part, start module): the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_identity_readers.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const KEYS = [
  'aregoland_identity',
  'aregoland_profile',
  'aregoland_profile_deleted_at',
  'aregoland_profile_updated_at',
] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

let clock = FIXED_NOW;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const events: Array<{ type: string }> = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event) => { events.push({ type: e.type }); return true; };
  return () => { g.dispatchEvent = had; };
}

const ME = '0123456789abcdef01234567';
const G1 = '111111111111111111111111';
const G2 = '222222222222222222222222';
const G3 = '333333333333333333333333';
const rec = (extra = '') => `{"deviceId":"${ME}","displayName":"Ada","publicKeyJwk":{"kty":"EC"},"createdAt":"2026-01-01T00:00:00.000Z"${extra}}`;

/** Every shape the key can hold that is no plain record. */
const SHAPES: Array<string | null> = [
  null, '', 'kaputt', '{', 'null', '0', '5', 'true', '"text"', '[]', `["${ME}"]`, '{}',
  '{"deviceId":""}', '{"deviceId":5}', `{"deviceId":"${ME}"}`, ` {"deviceId":"${ME}"} `,
];

const raw = (key: string, value: string | null): Step => ({ op: 'raw', key, value });
const id = (value: string | null) => raw('aregoland_identity', value);

const READS: Step[] = [
  { op: 'childFlag' }, { op: 'callLimit' }, { op: 'holderId' }, { op: 'reduceId' }, { op: 'roomTaskId' }, { op: 'aliasId' },
  { op: 'rosterId' }, { op: 'ownProfile' }, { op: 'shareName' }, { op: 'avatar' },
];

const SCENARIOS: Scenario[] = [
  {
    name: 'readers-every-shape',
    steps: [
      raw('aregoland_profile', '{"firstName":"","status":"da"}'),
      raw('aregoland_al_id', 'AL-xy7-q'),
      raw('aregoland_child_settings', '{"max_call_participants":3}'),
      ...SHAPES.flatMap((v) => [id(v), ...READS]),
      ...[
        rec(), rec(',"is_child":true'), rec(',"is_child":"no"'), rec(',"is_child":1'), rec(',"is_child":false,"accountType":"child"'),
        rec(',"accountType":"Child"'), rec(',"is_child":null'),
        rec().replace('"Ada"', `"${ME}"`), rec().replace('"Ada"', '" 0123456789AB "'), rec().replace('"Ada"', '"AC-12-34"'),
        rec().replace('"Ada"', '""'), rec().replace('"Ada"', '5'), rec().replace('"Ada"', '0'), rec().replace('"Ada"', '["Ada"]'),
        rec().replace('"Ada"', '{"a":1}'), rec().replace('"Ada"', 'null'), rec().replace('"Ada"', '"Ada Lovelace Byron"'),
        rec().replace('"Ada"', '" ada  b"'), rec().replace('"Ada"', '"\\ud83d\\ude00x"'),
        `{"deviceId":"\\u0030123","displayName":"Ü"}`, '{"deviceId":"  "}', `{"deviceId":" ${ME} "}`, '{"deviceId":["x"]}',
      ].flatMap((v) => [id(v), ...READS]),
      // The settings and the profile around the child flag and the initials.
      id(rec(',"is_child":true')),
      raw('aregoland_child_settings', '{}'), { op: 'callLimit' },
      raw('aregoland_child_settings', '{"max_call_participants":null}'), { op: 'callLimit' },
      raw('aregoland_child_settings', '{"max_call_participants":0}'), { op: 'callLimit' },
      raw('aregoland_child_settings', 'kaputt'), { op: 'callLimit' },
      raw('aregoland_child_settings', null), { op: 'callLimit' },
      { op: 'unsaved', value: true }, { op: 'childFlag' }, id('kaputt'), { op: 'childFlag' }, { op: 'unsaved', value: false }, { op: 'childFlag' },
      raw('aregoland_profile', '{"firstName":"Bea","lastName":"Cole","avatarBase64":"data:x"}'),
      ...[rec().replace('"Ada"', '5'), 'null', 'kaputt', rec()].flatMap((v) => [id(v), { op: 'avatar' }]),
      raw('aregoland_profile', 'null'), id(rec()), { op: 'avatar' }, { op: 'ownProfile' },
      raw('aregoland_profile', 'kaputt'), { op: 'avatar' },
      raw('aregoland_profile', null), raw('aregoland_al_id', null), id(rec().replace('"Ada"', '""')), { op: 'avatar' }, { op: 'ownProfile' },
    ],
  },
  {
    name: 'received-profile-name',
    steps: [
      raw('aregoland_profile', '{"firstName":"Ada","lastName":"L"}'),
      ...[null, '', 'kaputt', 'null', '5', '"s"', '[]', `["${ME}"]`, '{}', rec(), rec().replace('"Ada"', '"Neu"')].flatMap((v) => [
        id(v), { op: 'apply', value: { firstName: 'Neu', lastName: 'L', displayName: 'Neu' } },
      ]),
      id(rec()),
      // An emptied name only counts with the profile's names emptied too (2941d).
      { op: 'apply', value: { firstName: 'Ada', lastName: '', displayName: '' } },
      { op: 'apply', value: { firstName: ' ', lastName: '', displayName: '' } },
      { op: 'apply', value: { firstName: '', lastName: '', displayName: '' } },
      { op: 'apply', value: { firstName: '', lastName: '', displayName: 'Bo' } },
      { op: 'apply', value: { firstName: '', displayName: 7 } },
      { op: 'apply', value: { firstName: '', displayName: { a: 1 } } },
      { op: 'apply', value: { firstName: '', displayName: { a: 1 } } },
      { op: 'apply', value: { firstName: '', displayName: [] } },
      { op: 'apply', value: { firstName: '', displayName: null } },
      { op: 'apply', value: { firstName: '', displayName: ' x' } },
      id(`{"b":1,"2":"x","displayName":"Ada","1":true,"deviceId":"${ME}"}`),
      { op: 'apply', value: { firstName: 'Cy', displayName: 'Cy' } },
      id(`[1,{"a":2}]`),
      { op: 'apply', value: { firstName: 'Cy', displayName: 'Cy' } },
      { op: 'apply', value: null },
    ],
  },
  {
    name: 'clear-profile-name',
    steps: [
      ...[
        null, '', 'kaputt', 'null', '5', '"s"', '[]', '{}', rec(), rec().replace('"Ada"', '""'), rec().replace('"Ada"', `"${ME}"`),
        rec().replace('"Ada"', '"AC-12-34"'), rec().replace('"Ada"', '5'), rec().replace('"Ada"', '" "'),
      ].flatMap((v) => [
        raw('aregoland_profile', '{"firstName":"Ada"}'), raw('aregoland_profile_deleted_at', null), raw('aregoland_profile_updated_at', null),
        id(v), { op: 'clear', now: FIXED_NOW + 1000 }, { op: 'clear', now: FIXED_NOW + 2000 },
      ]),
      // Withdrawn before, a name still there: only the name goes.
      id(rec()), { op: 'clear', now: FIXED_NOW + 3000 },
    ],
  },
  {
    name: 'child-state-restored',
    steps: [
      raw('aregoland_guardian_anchors', `[{"id":"${G1}","updatedAt":"2026-01-01T00:00:00.000Z"},{"id":"${G2}","updatedAt":"2026-01-01T00:00:00.000Z"}]`),
      ...[null, '', 'kaputt', 'null', '5', '"s"', '[]', '{}'].flatMap((v) => [id(v), { op: 'restore', guardians: [G1] }]),
      id(rec()),
      { op: 'restore', guardians: [] },
      { op: 'restore', guardians: [] },
      { op: 'restore', guardians: [G3, 5, null, '', G1] },
      { op: 'restore', guardians: [G1] },
      { op: 'restore', guardians: [G2, G1] },
      { op: 'restore', guardians: [G1, G1] },
      { op: 'restore', guardians: [G3] },
      id(rec(`,"is_child":true,"guardians":"${G1}"`)), { op: 'restore', guardians: [G1] },
      id(rec(`,"is_child":true,"guardians":[5,"${G1}"]`)), { op: 'restore', guardians: [G1] },
      id(rec(`,"is_child":"yes","guardians":["${G1}"]`)), { op: 'restore', guardians: [G1] },
      id(`["${ME}"]`), { op: 'restore', guardians: [G1] },
      raw('aregoland_guardian_anchors', null),
      id(rec(',"is_child":false')), { op: 'restore', guardians: [G1, G2] },
    ],
  },
  {
    name: 'demo-guardians',
    steps: [
      ...[null, '{}', rec(), `["${ME}"]`, 'null', '5', 'kaputt', ''].flatMap((v) => [id(v), { op: 'demoGuardians', ids: [G1, G2] }]),
      id(rec(`,"guardians":["${G3}"]`)), { op: 'demoGuardians', ids: [] },
    ],
  },
];

export async function build() {
  const env = installEnv('account-identity-readers-vectors-3906');
  const restoreClock = installClock();
  const restoreEvents = installEvents();
  try {
    const lock = await import('../../../src/app/lib/child-lock');
    const holders = await import('../../../src/app/lib/media-holders');
    const own = await import('../../../src/app/lib/own-profile-sync');
    const truth = await import('../../../src/app/lib/child-account-sync');
    const avatar = await import('../../../src/app/lib/profile-avatar');
    const demo = await import('../../../src/demo/demo-data');
    const reduce = await import('../../../src/app/lib/media-reduce-consent');
    const roomTasks = await import('../../../src/app/lib/room-tasks');
    const aliases = await import('../../../src/app/lib/child-device-aliases');
    const shared = await import('../../../src/app/lib/shared-contact-profiles');

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const num = (n: number) => (Number.isFinite(n) ? n : String(n));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      lock.setChildStatusUnsaved(false);
      const out = [];
      for (const step of sc.steps) {
        if (typeof step.now === 'number') clock = step.now;
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              break;
            case 'unsaved': lock.setChildStatusUnsaved(step.value as boolean); break;
            case 'childFlag': ret = lock.localIsChildAccount(); break;
            case 'callLimit': ret = num(lock.childMaxCallParticipants()); break;
            case 'holderId': ret = holders.ownDeviceId(); break;
            case 'reduceId': ret = reduce.ownDeviceId(); break;
            case 'roomTaskId': ret = roomTasks.loadMyDeviceId(); break;
            case 'aliasId': ret = aliases.ownDeviceId(); break;
            case 'rosterId': ret = shared.ownRosterDeviceId(); break;
            case 'shareName': ret = shared.ownShareDisplayName(); break;
            case 'ownProfile': ret = own.loadOwnProfile()?.displayName ?? null; break;
            case 'apply': own.applyProfile(step.value); break;
            case 'clear': own.clearOwnProfileLocally(); break;
            case 'restore': truth.restoreChildState(step.guardians as unknown[]); break;
            case 'avatar': ret = avatar.loadAvatar(); break;
            case 'demoGuardians': demo.writeDemoGuardians(step.ids as string[]); break;
            default: throw new Error(`account-identity-readers vectors: no op ${step.op}`);
          }
        } catch {
          // That it threw, not the wording: V8's messages are not the core's.
          error = 'threw';
        }
        out.push({ ...step, ret: ret === undefined ? null : ret, error, events: [...events], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    lock.setChildStatusUnsaved(false);
    return { about: 'the readers and writers of the stored identity outside identity.ts (card 2, 3906a)', scenarios };
  } finally {
    restoreEvents();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('account-identity-readers: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.op === 'childFlag' && s.ret === true)) problems.push('account-identity-readers: no child flag read true');
  if (!steps.some((s) => s.op === 'restore' && s.events.length > 0)) problems.push('account-identity-readers: no child state was restored');
  if (!steps.some((s) => s.op === 'apply' && String(s.after.aregoland_identity).includes('"Neu"'))) problems.push('account-identity-readers: no received name was taken');
  return problems;
}
