/**
 * Own-device sync record vectors (N2, 3642o, card 2 rest part 7, 3996b): the
 * records the own-device sync keeps beside its outbox, as the web app runs
 * them — written by the web app's own code in `src/app/lib/device-sync.ts`
 * (the sync manager's own methods, driven directly; no network, no mesh):
 *
 *   * the known own devices `aregoland_device_sync_known_devices`: read from
 *     every shape (`loadOwnLinkedDeviceIds`, the manager's load) and brought
 *     to the registry's answer (`seedKnownDevices`: only an answer that lists
 *     this device counts; separated profiles left out);
 *   * the replay memory `aregoland_device_sync_seen` (`[id, ob, sealed, at]`
 *     rows, `=` for „ob is the id", the 2,000 cap, newest last) and the
 *     sealed-receipt peers `aregoland_device_sync_sealed_peers` (cap 64);
 *   * the deletion notes' batch `markTombstones` (4030, one write for many
 *     notes) beside the single note, read back;
 *   * the proven decrypt failures `aregoland_device_sync_broken`: the
 *     threshold of three in a row, the one-minute touch brake, healing on a
 *     readable envelope, the summary, pruning against the registry, clearing;
 *
 * After every step: the answer, whether it threw, the stored strings of these
 * keys and the broken-notice count. Built in a process of its own
 * (`isolated.ts`). Since 3996b the rules are adapters over the core's account
 * card (part `sync`, start module): the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_sync.rs`). The deletion notes and the future
 * clamp are `device-sync-store.json`'s (3642l), replayed there too.
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const KEYS = [
  'aregoland_device_sync_known_devices', 'aregoland_device_sync_seen', 'aregoland_device_sync_sealed_peers',
  'aregoland_device_sync_broken', 'aregoland_sync_tombstones',
];
const T0 = Date.UTC(2026, 9, 29, 12, 0, 0);
const MIN = 60_000;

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

let registry: [number, unknown] | 'drop' = 'drop';
function installFetch(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const p = url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    if (p !== '/identity/list' || registry === 'drop') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(registry[1]), { status: registry[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}

/** The part's own notice (the store's change notice is the store door's). */
const OWN_EVENTS = new Set(['aregoland-device-sync-broken-changed']);
const events: string[] = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event) => { if (OWN_EVENTS.has(e.type)) events.push(e.type); return true; };
  return () => { g.dispatchEvent = had; };
}

const ME = '0123456789abcdef01234567';
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccccccccc';
const S = 'dddddddddddddddddddddddd';
const row = (id: string, extra: Record<string, unknown> = {}) => ({ device_id: id, is_separated: false, created_at: '2026-01-01T00:00:00.000Z', last_seen_at: '2026-01-01T00:00:00.000Z', ...extra });

const SHAPES: Array<string | null> = [null, '', 'kaputt', 'null', '5', '"s"', '{}', '[]', `["${A}",5,null,"${B}",{"x":1},"${A}",""]`, `["${B}"]`];
const SEEN_SHAPES: Array<string | null> = [
  null, 'kaputt', '{}', '[1,2]',
  `[["e1","=",1,${T0}],["e2","",0,5],["e3","o3",1,"x"],["e4",5,1,1],[7,"=",1,1],["e5","=",2,1],"x",["e6","="]]`,
];
const BROKEN_SHAPES: Array<string | null> = [
  null, 'kaputt', '[]', '5', `{"${A}":{"since":"2026-10-01T00:00:00.000Z","lastAt":"2026-10-02T00:00:00.000Z","z":1},"${B}":{"since":5,"lastAt":"x"},"${C}":null}`,
  `{"${A}":{"since":"2026-10-03T00:00:00.000Z","lastAt":"2026-10-03T00:00:00.000Z"},"${B}":{"since":"2026-10-01T00:00:00.000Z","lastAt":"2026-10-04T00:00:00.000Z"}}`,
];

const STEPS: Step[] = [
  // The known own devices, every shape, both readers.
  ...SHAPES.flatMap((value) => [{ op: 'raw', key: 'aregoland_device_sync_known_devices', value }, { op: 'known' }, { op: 'loadKnown' }]),
  // The registry's answer: only one that lists this device counts.
  { op: 'raw', key: 'aregoland_device_sync_known_devices', value: `["${A}","${C}"]` }, { op: 'loadKnown' },
  { op: 'seed', registry: [200, { linked_identities: [row(ME), row(A), row(B)] }] },
  { op: 'seed', registry: [200, { linked_identities: [row(A), row(B)] }] },
  { op: 'seed', registry: [200, { linked_identities: [] }] },
  { op: 'seed', registry: [500, {}] },
  { op: 'seed', registry: 'drop' },
  { op: 'seed', registry: [200, { linked_identities: [row(ME), row(A), row(B), row(S, { is_separated: true })] }] },
  { op: 'seed', registry: [200, { linked_identities: [row(ME), row(B)] }] },
  { op: 'known' },
  // The replay memory.
  ...SEEN_SHAPES.flatMap((value) => [
    { op: 'raw', key: 'aregoland_device_sync_seen', value }, { op: 'fresh' },
    { op: 'seen', id: 'e1' }, { op: 'seen', id: 'e2' }, { op: 'seen', id: 'e3' }, { op: 'seen', id: 'e4' }, { op: 'seen', id: 'e5' }, { op: 'seen', id: 'e6' },
  ]),
  { op: 'raw', key: 'aregoland_device_sync_seen', value: null }, { op: 'fresh' },
  { op: 'remember', id: 'n1', ob: 'n1', sealed: true }, { op: 'remember', id: 'n2', ob: null, sealed: false },
  { op: 'clock', now: T0 + MIN }, { op: 'remember', id: 'n3', ob: 'o3', sealed: true },
  { op: 'remember', id: 'n1', ob: 'other', sealed: false },
  { op: 'seen', id: 'n1' }, { op: 'seen', id: 'n2' }, { op: 'seen', id: 'nope' }, { op: 'flushSeen' },
  { op: 'fresh' }, { op: 'seen', id: 'n3' }, { op: 'flushSeen' },
  { op: 'many', count: 2003 }, { op: 'flushSeen' }, { op: 'seen', id: 'm0' }, { op: 'seen', id: 'm3' }, { op: 'seen', id: 'm2002' },
  { op: 'raw', key: 'aregoland_device_sync_seen', value: JSON.stringify(Array.from({ length: 2005 }, (_, i) => [`r${i}`, '=', 1, i])) },
  { op: 'fresh' }, { op: 'seen', id: 'r4' }, { op: 'seen', id: 'r5' }, { op: 'remember', id: 'x', ob: 'x', sealed: true }, { op: 'flushSeen' },
  // The sealed-receipt peers.
  ...[null, 'kaputt', '{}', `["${A}",5,"${B}"]`].flatMap((value) => [
    { op: 'raw', key: 'aregoland_device_sync_sealed_peers', value }, { op: 'fresh' }, { op: 'sealed', id: A }, { op: 'sealed', id: C },
  ]),
  { op: 'noteSealed', id: C }, { op: 'noteSealed', id: C }, { op: 'sealed', id: C },
  { op: 'manySealed', count: 70 }, { op: 'sealed', id: A }, { op: 'sealed', id: 'p69' },
  // The deletion notes' batch (4030): one write for many, skips kept.
  { op: 'marks', pot: 'delivery_order', ids: ['o1', 'o2', '', 'o3', 'o1'], at: T0 - 1000 },
  { op: 'marks', pot: 'delivery_order', ids: ['o1', 'o4'], at: T0 - 2000 },
  { op: 'marks', pot: 'delivery_order', ids: [], at: T0 },
  { op: 'marks', pot: 'contacts', ids: ['c1'], at: Number.NaN },
  { op: 'marks', pot: 'contacts', ids: ['c1', 'c2'] },
  { op: 'mark', pot: 'contacts', id: 'c2', at: T0 + 5 },
  { op: 'marks', pot: 'calendar', ids: ['old'], at: T0 - 200 * 24 * 60 * MIN },
  { op: 'noteAt', pot: 'delivery_order', id: 'o1' }, { op: 'noteAt', pot: 'delivery_order', id: 'o4' }, { op: 'noteAt', pot: 'contacts', id: 'c2' },
  // The proven decrypt failures.
  ...BROKEN_SHAPES.flatMap((value) => [{ op: 'raw', key: 'aregoland_device_sync_broken', value }, { op: 'failure' }]),
  { op: 'raw', key: 'aregoland_device_sync_broken', value: null }, { op: 'fresh' },
  { op: 'fail', id: A }, { op: 'fail', id: A }, { op: 'failure' }, { op: 'fail', id: A }, { op: 'failure' },
  { op: 'clock', now: T0 + 2 * MIN }, { op: 'fail', id: A }, { op: 'clock', now: T0 + 2 * MIN + 59_999 }, { op: 'fail', id: A },
  { op: 'clock', now: T0 + 3 * MIN + 1 }, { op: 'fail', id: A }, { op: 'failure' },
  { op: 'fail', id: B }, { op: 'success', id: B }, { op: 'fail', id: B }, { op: 'fail', id: B }, { op: 'failure' },
  { op: 'fail', id: B }, { op: 'failure' },
  { op: 'success', id: A }, { op: 'success', id: A }, { op: 'failure' },
  { op: 'fail', id: C }, { op: 'fail', id: C }, { op: 'fail', id: C },
  { op: 'resetCounters' }, { op: 'fail', id: C },
  // Pruned against the registry: a removed device never heals itself.
  { op: 'seed', registry: [200, { linked_identities: [row(ME), row(A), row(C)] }] }, { op: 'failure' },
  { op: 'seed', registry: [200, { linked_identities: [row(ME), row(A)] }] }, { op: 'failure' },
  { op: 'clearBroken' }, { op: 'failure' }, { op: 'clearBroken' },
  { op: 'fail', id: A }, { op: 'fail', id: A }, { op: 'fail', id: A },
];

export async function build() {
  const env = installEnv('account-sync-vectors-3996b');
  const restoreClock = installClock();
  const restoreFetch = installFetch();
  const restoreEvents = installEvents();
  const g = globalThis as Record<string, unknown>;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  try {
    const DS = await import('../../../src/app/lib/device-sync');
    const token = await import('../../../src/app/auth/session-token');
    const TB = await import('../../../src/app/lib/device-sync-tombstones');
    const core = await import('../../../src/app/lib/core/app-core');
    localStorage.clear();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ada', publicKeyJwk: { kty: 'EC' }, createdAt: '2026-01-01T00:00:00.000Z' }));
    localStorage.setItem('aregoland_eudi_hash', 'e'.repeat(64));
    token.setSessionToken('token-3996b');
    type M = Record<string, (...a: unknown[]) => unknown> & Record<string, unknown>;
    const Ctor = DS.getDeviceSync().constructor as new () => M;
    let m: M = DS.getDeviceSync() as unknown as M;
    const fresh = () => { m = new Ctor(); m.ownDeviceId = ME; };
    fresh();
    // The manager's look-up: `seenMap().get` before 3996b, `seenOf` (the core's)
    // since; from 5985e the manager no longer reads the memory itself (the core's
    // `frameAdmit` does), so the same core question is asked here directly.
    const seenOf = (id: string) => {
      if (typeof m.seenOf === 'function') return m.seenOf(id);
      if (m.seenMap === undefined) return core.queryCard(core.CoreCard.Account, { sync: { q: 'seen', id } });
      const e = (m.seenMap as () => Map<string, unknown>).call(m).get(id);
      return e === undefined ? null : e;
    };
    now = T0;
    const out: unknown[] = [];
    for (const step of STEPS) {
      let ret: unknown;
      let error: string | null = null;
      events.length = 0;
      try {
        switch (step.op) {
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            break;
          case 'clock': now = step.now as number; break;
          case 'fresh': fresh(); break;
          case 'known': ret = DS.loadOwnLinkedDeviceIds(); break;
          case 'loadKnown': m.loadKnownDevices(); ret = [...(m.knownDevices as Set<string>)]; break;
          case 'seed':
            registry = step.registry as typeof registry;
            await m.seedKnownDevices();
            ret = [...(m.knownDevices as Set<string>)];
            break;
          case 'seen': ret = seenOf(step.id as string); break;
          case 'remember': m.rememberSeen(step.id, step.ob, step.sealed); break;
          case 'many': for (let i = 0; i < (step.count as number); i++) m.rememberSeen(`m${i}`, i % 2 ? null : `m${i}`, i % 3 === 0); break;
          case 'flushSeen': m.flushSeen(); break;
          // 5985e: the manager no longer asks this itself (the core's `frameAdmit` does).
          case 'sealed': ret = typeof m.isSealedPeer === 'function' ? m.isSealedPeer(step.id) : core.queryCard(core.CoreCard.Account, { sync: { q: 'sealedPeer', id: step.id } }); break;
          case 'noteSealed': m.noteSealedPeer(step.id); break;
          case 'manySealed': for (let i = 0; i < (step.count as number); i++) m.noteSealedPeer(`p${i}`); break;
          case 'fail': m.noteDecryptFailure(step.id); break;
          case 'success': m.noteDecryptSuccess(step.id); break;
          case 'resetCounters': m.resetDecryptFailureCounters(); break;
          case 'failure': ret = DS.loadSyncDecryptFailure(); break;
          case 'marks': if ('at' in step) TB.markTombstones(step.pot as string, step.ids as string[], step.at as number); else TB.markTombstones(step.pot as string, step.ids as string[]); break;
          case 'mark': TB.markTombstone(step.pot as string, step.id as string, step.at as number); break;
          case 'noteAt': ret = TB.tombstonedAt(step.pot as string, step.id as string); break;
          case 'clearBroken': DS.clearSyncDecryptFailure(); break;
          default: throw new Error(`sync vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      const store = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      out.push({ ...step, now, ret: ret === undefined ? null : ret, error, events: events.length, store });
    }
    if ((m.seenSaveTimer as unknown) !== null) m.flushSeen();
    localStorage.clear();
    return { about: 'the own-device sync records beside the outbox (card 2, 3996b)', me: ME, steps: out };
  } finally {
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    restoreEvents();
    restoreFetch();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; events: number; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-sync: a step threw');
  if (!steps.some((s) => s.op === 'failure' && s.ret !== null) || !steps.some((s) => s.op === 'failure' && s.ret === null)) problems.push('account-sync: failure summary one-sided');
  if (!steps.some((s) => s.events > 0)) problems.push('account-sync: no broken notice');
  if (!steps.some((s) => s.op === 'seen' && s.ret !== null)) problems.push('account-sync: no seen entry');
  return problems;
}
