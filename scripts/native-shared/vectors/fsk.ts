/**
 * FSK vectors (N2, 3642bf; card 2 section 2.5.1b, card 0.134): the age level
 * as the app keeps and gates it, written by the web app's own functions —
 *
 *   * the level sets of a house (`normalizeFskLevels`, floor, allowed) over a
 *     table of inputs;
 *   * the stored record `aregoland_fsk` and the wallet-proven age
 *     `aregoland_proven_age` after every writer of `src/app/auth/fsk.ts`, step
 *     by step, with each writer's answer, the level that counts
 *     (`loadFskLevel`, the stricter of the record and the last server answer)
 *     and the guardian rules (stale order, locked from 12);
 *   * the catalogue (`fsk-catalog.ts`): every feature's level, the client-only
 *     set, and the gates — feature, screen, Bedienung chapter — at every level;
 *   * the tile behind each screen (`tile-gate.ts`) and the floor-seen marker.
 *
 * The clock is set per step (`now`). The store is the stand-in's (`env.ts`).
 * Since 3642bf these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_fsk.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

const KEYS = ['aregoland_fsk', 'aregoland_proven_age', 'aregoland_onboarding_done', 'aregoland_fsk_floor_seen'] as const;

type Op = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Op[] }

let clock = T0;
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

const iso = (ms: number) => new Date(ms).toISOString();

const SCENARIOS: Scenario[] = [
  {
    name: 'fresh-account-self-choice',
    steps: [
      { op: 'init', now: T0 },
      { op: 'self', now: T0 + MIN, level: 18 },
      { op: 'self', now: T0 + 2 * MIN, level: 18 },
      { op: 'self', now: T0 + 3 * MIN, level: 12 },
      { op: 'self', now: T0 + 4 * MIN, level: 0 },
      { op: 'self', now: T0 + 5 * MIN, level: 7 },
      { op: 'onboarding', now: T0 + 6 * MIN },
    ],
  },
  {
    name: 'account-raise-and-race',
    steps: [
      { op: 'init', now: T0 },
      { op: 'account', now: T0 + MIN, level: 0 },
      { op: 'account', now: T0 + 2 * MIN, level: 12 },
      { op: 'account', now: T0 + 3 * MIN, level: 12 },
      { op: 'account', now: T0 + 4 * MIN, level: 16 },
      // A /whoami asked before the raise does not take it back (1079).
      { op: 'account', now: T0 + 5 * MIN, level: 12, askedAt: T0 + 3 * MIN },
      // One asked after it does (D8, both directions).
      { op: 'account', now: T0 + 6 * MIN, level: 12, askedAt: T0 + 5 * MIN },
      { op: 'account', now: T0 + 7 * MIN, level: 0, askedAt: T0 + 6 * MIN },
      { op: 'account', now: T0 + 8 * MIN, level: 5, askedAt: T0 + 7 * MIN },
      { op: 'raisedSince', now: T0 + 9 * MIN, since: T0 + 3 * MIN },
      { op: 'raisedSince', now: T0 + 9 * MIN, since: T0 + 4 * MIN },
    ],
  },
  {
    name: 'guardian-orders',
    steps: [
      { op: 'init', now: T0 },
      { op: 'guardian', now: T0 + MIN, level: 6 },
      { op: 'stale', now: T0 + 2 * MIN, orderLevel: 0, orderTs: iso(T0) },
      { op: 'stale', now: T0 + 2 * MIN, orderLevel: 0, orderTs: iso(T0 + 2 * MIN) },
      { op: 'stale', now: T0 + 2 * MIN, orderLevel: 0, orderTs: null },
      { op: 'stale', now: T0 + 2 * MIN, orderLevel: 6, orderTs: iso(T0) },
      { op: 'stale', now: T0 + 2 * MIN, orderLevel: 0, orderTs: 'kein Datum' },
      { op: 'guardian', now: T0 + 3 * MIN, level: 0 },
      { op: 'locked', now: T0 + 4 * MIN },
      { op: 'self', now: T0 + 5 * MIN, level: 12 },
      { op: 'locked', now: T0 + 6 * MIN },
    ],
  },
  {
    name: 'relock-after-guardian-loss',
    steps: [
      { op: 'init', now: T0 },
      { op: 'relock', now: T0 + MIN },
      { op: 'guardian', now: T0 + 2 * MIN, level: 6 },
      { op: 'relock', now: T0 + 3 * MIN },
      { op: 'self', now: T0 + 4 * MIN, level: 16 },
      { op: 'relock', now: T0 + 5 * MIN },
      { op: 'save', now: T0 + 6 * MIN, record: JSON.stringify({ level: 6, verified: true, verifiedAt: iso(T0), method: 'eudi', eudiHash: null }) },
      { op: 'relock', now: T0 + 7 * MIN },
      { op: 'save', now: T0 + 8 * MIN, record: JSON.stringify({ level: 6, verified: true, verifiedAt: iso(T0), method: 'eudi', eudiHash: null }) },
      { op: 'raw', now: T0 + 9 * MIN, key: 'aregoland_eudi_hash', value: 'ab'.repeat(32) },
      { op: 'relock', now: T0 + 10 * MIN },
    ],
  },
  {
    name: 'wallet-and-proven-age',
    steps: [
      { op: 'init', now: T0 },
      { op: 'provenAge', now: T0 + MIN, age: 14 },
      { op: 'provenAge', now: T0 + 2 * MIN, age: 14 },
      { op: 'provenAge', now: T0 + 3 * MIN, age: 15 },
      { op: 'provenAge', now: T0 + 4 * MIN, age: '18' },
      { op: 'wallet', now: T0 + 5 * MIN, level: 12 },
      { op: 'wallet', now: T0 + 6 * MIN, level: 6 },
      { op: 'self', now: T0 + 7 * MIN, level: 18 },
      { op: 'wallet', now: T0 + 8 * MIN, level: 16 },
      { op: 'provenAge', now: T0 + 9 * MIN, age: 0 },
    ],
  },
  {
    name: 'synced-push',
    steps: [
      { op: 'init', now: T0 },
      { op: 'synced', now: T0 + MIN, level: 16, selfSet: false },
      { op: 'synced', now: T0 + 2 * MIN, level: 16, selfSet: true },
      { op: 'synced', now: T0 + 3 * MIN, level: 6, selfSet: true },
      { op: 'synced', now: T0 + 4 * MIN, level: 6, selfSet: false },
    ],
  },
  {
    name: 'server-answer-caps-the-level',
    steps: [
      { op: 'init', now: T0 },
      { op: 'self', now: T0 + MIN, level: 18 },
      { op: 'server', now: T0 + 2 * MIN, level: 12 },
      { op: 'server', now: T0 + 3 * MIN, level: 7 },
      { op: 'server', now: T0 + 4 * MIN, isChild: true },
      { op: 'server', now: T0 + 5 * MIN, level: 18 },
      { op: 'raw', now: T0 + 6 * MIN, key: 'aregoland_fsk', value: '{"level":16,"verified":true}' },
      { op: 'raw', now: T0 + 7 * MIN, key: 'aregoland_fsk', value: 'kaputt' },
      { op: 'raw', now: T0 + 8 * MIN, key: 'aregoland_fsk', value: null },
    ],
  },
  {
    // 5022: 14 and 21 are levels of their own; 6 is no longer a choice, but a
    // stored or server-named 6 (the guardian's) still counts.
    name: 'levels-14-21',
    steps: [
      { op: 'init', now: T0 },
      { op: 'self', now: T0 + MIN, level: 14 },
      { op: 'self', now: T0 + 2 * MIN, level: 21 },
      { op: 'self', now: T0 + 3 * MIN, level: 6 },
      { op: 'account', now: T0 + 4 * MIN, level: 14, askedAt: T0 + 3 * MIN },
      { op: 'wallet', now: T0 + 5 * MIN, level: 21 },
      { op: 'server', now: T0 + 6 * MIN, level: 14 },
      { op: 'server', now: T0 + 7 * MIN, level: 21 },
      { op: 'account', now: T0 + 8 * MIN, level: 6, askedAt: T0 + 7 * MIN },
      { op: 'server', now: T0 + 9 * MIN, level: 6 },
      { op: 'account', now: T0 + 10 * MIN, level: 21 },
      { op: 'wallet', now: T0 + 11 * MIN, level: 14 },
    ],
  },
  {
    name: 'floor-seen',
    steps: [
      { op: 'floorSeen', now: T0, space: 's1', setAt: iso(T0) },
      { op: 'floorMark', now: T0 + MIN, space: 's1', setAt: iso(T0) },
      { op: 'floorSeen', now: T0 + MIN, space: 's1', setAt: iso(T0) },
      { op: 'floorSeen', now: T0 + MIN, space: 's1', setAt: iso(T0 + DAY) },
      { op: 'floorMark', now: T0 + 2 * MIN, space: 's2', setAt: iso(T0 + DAY) },
      { op: 'floorSeen', now: T0 + 2 * MIN, space: 's1', setAt: iso(T0) },
    ],
  },
];

/** Inputs of the house level-set helpers (1140). */
const LEVEL_INPUTS: unknown[] = [
  0, 6, 12, 16, 18, 7, -1, 12.5, '12', null, [], [18, 12, 12], [0, 6, 12], ['16', 18], [5, 7], [12, 'x', 16], {}, true,
  // JavaScript's Number(): null and false are 0, true is 1, '' is 0, [16] is 16, ' 6 ' is 6.
  [null], [false, 18], [true], [''], [[16]], [' 6 '], ['0x10'], [[12, 16]],
];

const SCREENS = ['menschen', 'calendar', 'kreis', 'diary', 'spaces', 'world', 'discover', 'money', 'cloud', 'passwords', 'cooking', 'settings', 'chat', ''];
const BEDIENUNG = ['0 Übersicht.md', '4 Menschen Bedienung.md', '8 Entdecken Bedienung.md', '9 Geld Bedienung.md', '13 Tresor Bedienung.md', 'Hilfe.md', '99 Etwas.md'];

export async function build() {
  const env = installEnv('fsk-vectors-3642bf');
  const restoreClock = installClock();
  try {
    const fsk = await import('../../../src/app/auth/fsk');
    const lock = await import('../../../src/app/lib/child-lock');
    const catalog = await import('../../../src/app/lib/fsk-catalog');
    const tiles = await import('../../../src/app/lib/tile-gate');
    const floor = await import('../../../src/app/lib/fsk-floor-seen');

    const levelSets = LEVEL_INPUTS.map((input) => {
      const set = fsk.normalizeFskLevels(input);
      return {
        input,
        set,
        floor: fsk.fskLevelsFloor(set),
        allowed: Object.fromEntries([0, 6, 12, 14, 16, 18, 21, 7].map((l) => [l, fsk.fskLevelAllowed(set, l)])),
      };
    });
    const fromFloor = fsk.SPACE_FSK_LEVELS.map((l) => ({ level: l, set: fsk.fskLevelsFromFloor(l) }));

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      lock.resetServerAccountState();
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        let ret: unknown;
        switch (step.op) {
          case 'init': ret = fsk.initFsk(); break;
          // The record as text: the file sorts object members, the store keeps the writer's order.
          case 'save': ret = fsk.saveFsk(JSON.parse(step.record as string)); break;
          case 'self': ret = fsk.applySelfChosenFsk(step.level as number); break;
          case 'account': ret = fsk.applyAccountFsk(step.level as number, step.askedAt === undefined ? undefined : { askedAt: step.askedAt as number }); break;
          case 'guardian': ret = fsk.applyGuardianFsk(step.level as 0 | 6); break;
          case 'wallet': ret = fsk.applyWalletProvenFsk(step.level as number); break;
          case 'synced': ret = fsk.applySyncedAccountFsk(step.level as number, step.selfSet as boolean); break;
          case 'provenAge': ret = fsk.mirrorProvenAge(step.age); break;
          case 'relock': ret = fsk.relockAfterGuardianLoss(); break;
          case 'stale': ret = fsk.isStaleGuardianFsk(fsk.loadFsk(), step.orderLevel as number, step.orderTs as string | null); break;
          case 'locked': ret = fsk.isGuardianFskLocked(fsk.loadFsk()); break;
          case 'raisedSince': ret = fsk.accountFskRaisedSince(step.since as number); break;
          case 'onboarding': ret = [fsk.isOnboardingDone(), (fsk.markOnboardingDone(), fsk.isOnboardingDone())]; break;
          case 'server': ret = lock.noteServerAccountState({ level: step.level as number | undefined, isChild: step.isChild as boolean | undefined }) ?? null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          case 'floorSeen': ret = floor.fskFloorSeen(step.space as string, { setAt: step.setAt } as never); break;
          case 'floorMark': ret = floor.markFskFloorSeen(step.space as string, { setAt: step.setAt } as never) ?? null; break;
          default: throw new Error(`fsk vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret: ret === undefined ? null : ret,
          after: {
            store: stored(),
            fsk: fsk.loadFsk(),
            localLevel: lock.localFskLevel(),
            level: lock.loadFskLevel(),
            provenAge: fsk.loadProvenAge(),
            unverified: lock.isAccountUnverified(),
            eudiAge: lock.isEudiVerifiedAge(),
            selfDetermined: lock.isChildSelfDetermined(),
          },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }

    // The gates at every level the account can stand on.
    const features = [...Object.keys(catalog.FSK_REQUIRED).sort(), 'tile:unbekannt', ''];
    const gates = [];
    for (const level of [0, 6, 12, 14, 16, 18, 21]) {
      localStorage.clear();
      lock.resetServerAccountState();
      fsk.saveFsk({ level: level as 0, verified: level > 0, verifiedAt: null, method: level > 0 ? 'self' : null });
      gates.push({
        level,
        features: Object.fromEntries(features.map((f) => [f, catalog.hasFskFor(f)])),
        screensBlocked: Object.fromEntries(SCREENS.map((s) => [s, catalog.isScreenFskBlocked(s)])),
        bedienung: Object.fromEntries(BEDIENUNG.map((b) => [b, catalog.mayReadBedienung(b)])),
      });
    }
    localStorage.clear();
    lock.resetServerAccountState();

    return {
      about: 'FSK level sets, the stored level and its writers, the catalogue and its gates (3642bf)',
      levelSets,
      fromFloor,
      scenarios,
      catalogue: {
        required: Object.fromEntries(Object.entries(catalog.FSK_REQUIRED).sort(([a], [b]) => (a < b ? -1 : 1))),
        clientOnly: [...catalog.FSK_CLIENT_ONLY].sort(),
        guardianLevels: [...fsk.GUARDIAN_FSK_LEVELS],
        provenAges: [...fsk.PROVEN_AGES],
      },
      gates,
      tiles: Object.fromEntries(SCREENS.map((s) => [s, tiles.tileForScreen(s)])),
    };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('fsk: a scenario is missing');
  if (!doc.gates.some((g) => g.features['tile:discover'] === true) || !doc.gates.some((g) => g.features['tile:discover'] === false)) {
    problems.push('fsk: the discover tile gate never changes over the levels');
  }
  return problems;
}
