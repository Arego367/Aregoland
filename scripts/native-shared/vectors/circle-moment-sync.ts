/**
 * The moments on my own devices (N2, card 11 11.37/11.60, 4000d): the
 * own-device sync pot (`applySyncedMoment` with its shape check, LWW, the
 * hearts' and comments' union, the group, the removal line and the author's
 * moderators kept, a medium filling a moment that has none, the bytes under
 * the id they travelled with; the full state without bytes; a withdrawal from
 * an own device), the mirror of an own change with and without its medium
 * (the budget a live medium may not pass), the catch-up of the media after a
 * sibling fetched the state, the one-time backfill with its marker
 * `aregoland_moments_sync_backfill`, the move of inline bytes into the media
 * store (feed and every line's queue, one id per moment, only unchanged
 * entries folded) and the daily sweep (the media and recipient lists nothing
 * points at, two runs apart, a feed that cannot be read sweeps nothing) —
 * written by the web app's own functions, step by step, with stored texts of
 * other versions, callers' values that make the code throw, and a store that
 * refuses.
 *
 * The clock moves one minute per step unless a step sets `now`. Callers'
 * values stand in the step's `args` as JSON TEXT; every answer, every packet
 * the device sync was handed (`sent`) and every stored text is recorded as
 * JSON TEXT, a text longer than 10,000 characters as its length and SHA-256.
 * `drawn` holds the random bytes the web drew in a step (a medium's fresh id);
 * `after.media` the media records (id, kind, the bytes' length and hash),
 * `after.flags` the media store's markers, `after.archive` the cold archive.
 *
 * In a process of its own (`isolated.ts`). Since 4000d these functions are
 * adapters over the core, so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch, which the core must
 * keep (`core/tests/vectors_circle_moment_sync.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

const KEYS = ['aregoland_moments', 'aregoland_moments_recipients', 'aregoland_moments_removed', 'aregoland_moments_sync_backfill'] as const;
const PENDING = 'aregoland_moments_pending_';
const FLAGS = ['media-migrated', 'media-swept-at', 'media-orphans'] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const ME = { deviceId: 'dev-me', name: 'Ich' };
const BEN = { deviceId: 'dev-ben', name: 'Ben' };
const PHOTO = 'data:image/jpeg;base64,PPPP';
const PHOTO2 = 'data:image/jpeg;base64,QQQQ';
const VIDEO = 'data:video/mp4;base64,VVVV';
/** A medium above the live budget of 6,000,000 characters. */
const BIG = 'data:image/jpeg;base64,' + 'B'.repeat(6_000_001);

/** A moment as my own app keeps it. */
function mom(id: string, at: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, authorDeviceId: 'dev-me', authorName: 'Ich', text: `Text ${id}`, createdAt: iso(at), updatedAt: iso(at), recipients: [ME, BEN], ...extra };
}
const heart = (deviceId: string, at: number) => ({ deviceId, name: deviceId.slice(4), at: iso(at) });
const comment = (id: string, author: string, at: number) => ({ id, authorDeviceId: author, authorName: author.slice(4), text: 'Hallo', createdAt: iso(at) });

const SCENARIOS: Scenario[] = [
  {
    name: 'backfill',
    steps: [
      // The stock before the sync existed: the 30 newest go once, the marker stands.
      { op: 'raw', key: 'aregoland_moments', value: j(Array.from({ length: 32 }, (_, i) => mom(`b${i}`, T0 - i * MIN, i === 0 ? { photo: PHOTO } : {}))) },
      { op: 'init' },
      { op: 'state' },
    ],
  },
  {
    name: 'apply-shape',
    steps: [
      { op: 'apply', item: null },
      { op: 'apply', item: 5 },
      { op: 'apply', item: mom('', T0) },
      { op: 'apply', item: mom('a1', T0, { authorDeviceId: 5 }) },
      { op: 'apply', item: mom('a1', T0, { text: null }) },
      { op: 'apply', item: mom('a1', T0, { createdAt: 5 }) },
      { op: 'apply', item: mom('a1', T0, { updatedAt: undefined }) },
      { op: 'apply', item: mom('a1', T0, { recipients: 'dev-ben' }) },
      { op: 'apply', item: mom('a1', T0, { moderators: ['dev-dora', 5, ' ', 'dev-dora'], groupIdClaimed: 'not-a-group' }) },
      { op: 'apply', item: mom('a2', T0, { moderators: 'dev-dora', groupIdClaimed: 'group-zeta' }) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: '{kaputt' },
      { op: 'apply', item: mom('a3', T0) },
      { op: 'raw', key: 'aregoland_moments', value: j([null, 5, mom('a4', T0)]) },
      { op: 'apply', item: mom('a4', T0 + MIN) },
      { op: 'load' },
    ],
  },
  {
    name: 'apply-merge',
    steps: [
      { op: 'raw', key: 'aregoland_moments', value: j([
        mom('m1', T0, { hearts: [heart('dev-ben', T0)], comments: [comment('c1', 'dev-ben', T0)], groupId: 'group-alpha', groupIdVetted: true, moderators: ['dev-me'] }),
        mom('m2', T0, { mediaId: 'mm-old', mediaKind: 'photo' }),
        mom('m3', T0, { groupIdClaimed: 'group-alpha' }),
        mom('m4', T0, { removedBy: { name: 'Dora', at: iso(T0) }, text: '' }),
        mom('m5', T0),
      ]) },
      { op: 'mediaPut', id: 'mm-old', kind: 'photo', bytes: PHOTO },
      // The same state, an older one: only the unions.
      { op: 'apply', item: mom('m1', T0, { hearts: [heart('dev-ben', T0)], comments: [comment('c1', 'dev-ben', T0)], groupId: 'group-alpha', groupIdVetted: true, moderators: ['dev-me'] }) },
      { op: 'apply', item: mom('m1', T0 - MIN, { hearts: [heart('dev-cara', T0)], comments: [comment('c2', 'dev-cara', T0)], moderators: ['dev-evil'] }) },
      // A newer one: its content, the group kept with its vetting, the moderators never replaced.
      { op: 'apply', item: mom('m1', T0 + MIN, { text: 'neu', groupId: 'group-alpha', moderators: ['dev-evil'], removedBy: undefined }) },
      { op: 'load' },
      // A newer state with another medium: the old bytes go; the new under its travelled id.
      { op: 'apply', item: mom('m2', T0 + MIN, { mediaId: 'mm-new', mediaKind: 'photo', photo: PHOTO2 }) },
      // An older state brings a medium where none is: the reference is taken.
      { op: 'apply', item: mom('m5', T0 - MIN, { mediaId: 'mm-5', mediaKind: 'video', video: VIDEO }) },
      // Inline bytes without an id (an older app): a fresh id is drawn.
      { op: 'apply', item: mom('m6', T0, { photo: PHOTO }) },
      // The claim and the vetting come over from the sibling; the removal line too.
      { op: 'apply', item: mom('m3', T0 - MIN, { groupId: 'group-alpha', groupIdVetted: true }) },
      { op: 'apply', item: mom('m5', T0 - 2 * MIN, { removedBy: { name: 'Ben', at: iso(T0) }, moderators: ['dev-ben'] }) },
      // A removal line stays, and keeps the content out.
      { op: 'apply', item: mom('m4', T0 + MIN, { text: 'wieder da', mediaId: 'mm-4', mediaKind: 'photo', photo: PHOTO, hearts: [heart('dev-ben', T0)] }) },
      // A new moment that is a removal line: its bytes do not stay.
      { op: 'apply', item: mom('m7', T0, { removedBy: { name: 'Ben', at: iso(T0) }, mediaId: 'mm-7', mediaKind: 'photo', photo: PHOTO }) },
      { op: 'load' },
      // A full store: nothing lies, the bytes laid down go again.
      { op: 'full', on: true },
      { op: 'apply', item: mom('m8', T0, { mediaId: 'mm-8', mediaKind: 'photo', photo: PHOTO }) },
      { op: 'apply', item: mom('m2', T0 + 5 * MIN, { mediaId: 'mm-9', mediaKind: 'photo', photo: PHOTO }) },
      { op: 'full', on: false },
      // A withdrawal from an own device: gone here, nothing sent back.
      { op: 'removeSynced', id: 'm6' },
      { op: 'removeSynced', id: 'nope' },
      { op: 'state' },
    ],
  },
  {
    name: 'mirror',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: j({ deviceId: 'dev-me', displayName: 'Ich' }) },
      { op: 'raw', key: 'aregoland_contacts', value: j([{ deviceId: 'dev-ben', name: 'Ben' }]) },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'ohne', recipients: [BEN] } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Foto', photo: PHOTO, recipients: [BEN] } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'groß', photo: BIG, recipients: [BEN] } },
      { op: 'heartFirst', on: true },
      { op: 'recv', moment: { ...mom('r1', T0), authorDeviceId: 'dev-ben', authorName: 'Ben', recipients: [ME], photo: PHOTO2 }, peer: 'dev-ben' },
      { op: 'recv', moment: { ...mom('r2', T0), authorDeviceId: 'dev-ben', authorName: 'Ben', recipients: [ME] }, peer: 'dev-ben' },
      { op: 'state' },
    ],
  },
  {
    name: 'catchup',
    steps: [
      { op: 'raw', key: 'aregoland_moments', value: j([
        mom('k1', T0, { mediaId: 'mm-k1', mediaKind: 'photo', mediaBytes: 3 }),
        mom('k2', T0 - MIN, { mediaId: 'mm-k2', mediaKind: 'video', mediaBytes: 4_600_000 }),
        mom('k3', T0 - 2 * MIN, { photo: PHOTO }),
        mom('k4', T0 - 3 * MIN, { mediaId: 'mm-gone', mediaKind: 'photo' }),
        mom('k5', T0 - 4 * MIN),
        mom('k6', T0 - 5 * MIN, { mediaId: 'mm-k6', mediaKind: 'photo' }),
      ]) },
      { op: 'mediaPut', id: 'mm-k1', kind: 'photo', bytes: PHOTO },
      { op: 'mediaPut', id: 'mm-k2', kind: 'video', bytes: VIDEO },
      { op: 'mediaPut', id: 'mm-k6', kind: 'photo', bytes: PHOTO2 },
      { op: 'catchup', peer: 'dev-me2' },
      // Throttled for a minute; another sibling is not.
      { op: 'catchup', peer: 'dev-me2', now: T0 + 5 * MIN + 30_000 },
      { op: 'catchup', peer: 'dev-me3' },
      // After the minute: only what this sibling has not had yet.
      { op: 'mediaPut', id: 'mm-gone', kind: 'photo', bytes: PHOTO },
      { op: 'catchup', peer: 'dev-me2', now: T0 + 30 * MIN },
    ],
  },
  {
    name: 'migrate',
    steps: [
      { op: 'raw', key: 'aregoland_moments', value: j([
        mom('i1', T0, { photo: PHOTO }),
        mom('i2', T0 - MIN, { video: VIDEO }),
        mom('i3', T0 - 2 * MIN, { mediaId: 'mm-i3', mediaKind: 'photo' }),
        mom('i4', T0 - 3 * MIN),
      ]) },
      { op: 'raw', key: `${PENDING}room-a`, value: j([
        { kind: 'post', momentId: 'i1', moment: mom('i1', T0, { photo: PHOTO }) },
        { kind: 'react', momentId: 'i3', msg: { _t: 'moment_react', momentId: 'i3' } },
        { kind: 'post', momentId: 'i9', moment: mom('i9', T0, { photo: PHOTO2 }) },
      ]) },
      { op: 'raw', key: `${PENDING}room-b`, value: j([{ kind: 'post', momentId: 'i1', moment: mom('i1', T0, { photo: PHOTO }) }]) },
      { op: 'raw', key: `${PENDING}room-c`, value: j([{ kind: 'post', momentId: 'i4', moment: mom('i4', T0) }]) },
      { op: 'migrate' },
      { op: 'load' },
      // The marker stands: a second run does nothing, even with bytes inline again.
      { op: 'raw', key: 'aregoland_moments', value: j([mom('i5', T0, { photo: PHOTO })]) },
      { op: 'migrate' },
      // Without the marker and with a full store: the bytes lie, the entry keeps them, no marker.
      { op: 'flag', key: 'media-migrated', value: null },
      { op: 'full', on: true },
      { op: 'migrate' },
      { op: 'full', on: false },
      { op: 'migrate' },
      { op: 'load' },
    ],
  },
  {
    name: 'sweep',
    steps: [
      { op: 'raw', key: 'aregoland_moments', value: j([
        mom('s1', T0, { mediaId: 'mm-s1', mediaKind: 'photo', recipientsRef: undefined }),
        mom('s2', T0 - MIN, { mediaId: 'mm-s2', mediaKind: 'video' }),
      ]) },
      { op: 'raw', key: 'aregoland_moments_recipients', value: j({ 'rl-used': [ME, BEN], 'rl-unused': [BEN], 'rl-post': [ME] }) },
      { op: 'raw', key: `${PENDING}room-a`, value: j([{ kind: 'post', momentId: 'p1', moment: mom('p1', T0, { mediaId: 'mm-p1', mediaKind: 'photo', recipientsRef: 'rl-post' }) }, { kind: 'revoke', momentId: 'x', msg: {} }]) },
      { op: 'raw', key: 'aregoland_moments', value: j([
        mom('s1', T0, { mediaId: 'mm-s1', mediaKind: 'photo' }),
        { ...mom('s2', T0 - MIN, { mediaId: 'mm-s2', mediaKind: 'video' }), recipients: undefined, recipientsRef: 'rl-used' },
      ]) },
      { op: 'archivePut', moments: [mom('z1', T0 - 60 * MIN, { mediaId: 'mm-z1', mediaKind: 'photo' })] },
      ...['mm-s1', 'mm-s2', 'mm-p1', 'mm-z1', 'mm-z1.s', 'mm-s1.s', 'mm-orphan', 'mm-orphan.s'].map((id) => ({ op: 'mediaPut', id, kind: 'photo', bytes: PHOTO })),
      // The first run marks the orphans and drops the unused list.
      { op: 'sweep' },
      // Within a day: nothing.
      { op: 'sweep', now: T0 + 12 * 60 * MIN },
      // After a day: still within the 30 days' grace.
      { op: 'sweep', now: T0 + 2 * DAY },
      // After the grace: the orphans go.
      { op: 'sweep', now: T0 + 33 * DAY },
      // A feed that cannot be read sweeps nothing (and throws); no feed at all sweeps nothing.
      { op: 'mediaPut', id: 'mm-late', kind: 'photo', bytes: PHOTO },
      { op: 'raw', key: 'aregoland_moments', value: '{kaputt' },
      { op: 'sweep', now: T0 + 40 * DAY },
      { op: 'raw', key: 'aregoland_moments', value: null },
      { op: 'sweep', now: T0 + 41 * DAY },
      { op: 'raw', key: 'aregoland_moments', value: '[]' },
      { op: 'raw', key: `${PENDING}room-a`, value: '{kaputt' },
      { op: 'sweep', now: T0 + 42 * DAY },
    ],
  },
];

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

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let k = 0; k < 8; k++) await tick(); };

interface Pot {
  applyUpsert(m: unknown): boolean | Promise<boolean>;
  applyRemove(id: string): boolean;
  readState(): unknown[];
  afterStateSent?(peerId: string): void;
}

export async function build() {
  const env = installEnv('circle-moment-sync-vectors');
  const hadIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const draws: string[] = [];
  const realRandom = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(crypto, 'getRandomValues', {
    value: <T extends ArrayBufferView | null>(arr: T): T => {
      const out = realRandom(arr);
      if (arr) draws.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('hex'));
      return out;
    },
    configurable: true, writable: true,
  });
  const realMapSet = Map.prototype.set;
  try {
    const moments = await import('../../../src/app/lib/moments');
    const archive = await import('../../../src/app/lib/moment-archive');
    const media = await import('../../../src/app/lib/moment-media');
    const store = await import('../../../src/app/lib/local-store');
    const { getDeviceSync } = await import('../../../src/app/lib/device-sync');
    const MINE = new Set([moments.MOMENTS_EVENT]);

    const sent: unknown[] = [];
    getDeviceSync().broadcast = async (event: unknown) => { sent.push(event); };

    // The pot as the sync engine holds it (its spec is the only door to the private functions).
    let pot: Pot | null = null;
    const catchPot = () => {
      Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
        if (k === 'moment' && v && typeof v === 'object' && 'applyUpsert' in (v as object)) pot = v as Pot;
        return realMapSet.call(this, k, v);
      } as typeof Map.prototype.set;
    };
    const releasePot = () => { Map.prototype.set = realMapSet; };

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const keysNow = () => {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith(PENDING) || (KEYS as readonly string[]).includes(k))) out.push(k);
      }
      return out.sort();
    };
    const committed = () => Object.fromEntries(keysNow().map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => {
      const names = new Set([...KEYS, ...store.listLocalKeys(PENDING)]);
      return Object.fromEntries([...names].sort().filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    };
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const archived = async () => (await archive.readAllArchivedMoments()).map((m) => JSON.stringify(m)).sort();
    const mediaNow = async () => {
      const out: string[] = [];
      for (const meta of await media.listMomentMediaMeta()) {
        const m = await media.getMomentMedia(meta.id);
        out.push(j([meta.id, m?.kind ?? null, m?.dataUrl?.length ?? null, m?.dataUrl ? sha256hex(utf8(m.dataUrl)).slice(0, 16) : null]));
      }
      return out.sort();
    };
    const flags = async () => Object.fromEntries(await Promise.all(FLAGS.map(async (k) => [k, j(await media.readMomentMediaFlag(k))])));
    const packets = () => sent.splice(0).map((e) => {
      const { pot: p, op, item, vol, id } = e as { pot?: string; op?: string; item?: unknown; vol?: boolean; id?: string };
      return rec(j({ pot: p, op, ...(id !== undefined ? { id } : {}), ...(item !== undefined ? { item } : {}), ...(vol ? { vol } : {}) }));
    });

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      await archive.deleteArchivedMoments((await archive.readAllArchivedMoments()).map((m) => m.id));
      await media.deleteMomentMedia((await media.listMomentMediaMeta()).map((m) => m.id));
      for (const k of FLAGS) await media.writeMomentMediaFlag(k, null);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        draws.length = 0;
        sent.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'flag': await media.writeMomentMediaFlag(step.key as string, step.value); ret = undefined; break;
            case 'mediaPut':
              await media.putMomentMedia({ id: step.id as string, kind: step.kind as never, dataUrl: step.bytes as string, storedAt: clock } as never);
              ret = undefined;
              break;
            case 'archivePut': await archive.archiveMoments(step.moments as never); ret = undefined; break;
            case 'init':
              catchPot();
              try { moments.initMomentSync(); await settle(); } finally { releasePot(); }
              if (!pot) throw new Error('circle-moment-sync vectors: the pot did not register');
              ret = undefined;
              break;
            case 'load': ret = moments.loadMoments(); break;
            case 'state': ret = pot!.readState(); break;
            case 'apply': ret = await pot!.applyUpsert(step.item); await settle(); break;
            case 'removeSynced': ret = pot!.applyRemove(step.id as string); await settle(); break;
            case 'catchup': pot!.afterStateSent?.(step.peer as string); await settle(); ret = undefined; break;
            case 'add': {
              const r = await moments.addOwnMoment(step.input as never);
              await settle();
              ret = r;
              break;
            }
            case 'heartFirst': {
              const first = moments.loadMoments()[0];
              ret = moments.setOwnMomentHeart(first.id, ME as never, step.on as boolean);
              await settle();
              break;
            }
            case 'recv': ret = await moments.applyReceivedMoment(step.moment as never, step.peer as string | null); await settle(); break;
            case 'migrate': ret = await moments.migrateInlineMomentMedia(); break;
            case 'sweep': ret = await moments.sweepOrphanedMomentMedia(); break;
            default: throw new Error(`circle-moment-sync vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-moment-sync vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const mine = events.filter((t) => MINE.has(t));
        const after: Record<string, unknown> = { store: committed(), shelf: shelved() };
        after.archive = await archived();
        after.media = await mediaNow();
        after.flags = await flags();
        const args = Object.fromEntries(Object.entries(step).filter(([k, v]) => k !== 'op' && v !== undefined).map(([k, v]) => [k, rec(j(v))]));
        out.push({ op: step.op, args, ...(draws.length ? { drawn: [...draws] } : {}), now: clock, ret, sent: packets(), events: mine, after });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'The moments on my own devices (card 11 11.37/11.60, 4000d): the own-device sync pot (shape, LWW with the unions, the group, the removal line and the moderators kept, the bytes under their travelled id, the full state without bytes, a withdrawal), the mirror with and without its medium, the media catch-up, the backfill, the move of inline bytes and the daily sweep of media and recipient lists',
      scenarios,
    };
  } finally {
    Map.prototype.set = realMapSet;
    Object.defineProperty(crypto, 'getRandomValues', { value: realRandom, configurable: true, writable: true });
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    if (hadIdb) Object.defineProperty(globalThis, 'indexedDB', hadIdb);
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-moment-sync: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown; sent: unknown[]; after: { shelf: Record<string, unknown> } }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-moment-sync: no step makes the code throw');
  if (!steps.some((s) => s.op === 'apply' && s.ret === 'true')) problems.push('circle-moment-sync: no synced moment is ever taken');
  if (!steps.some((s) => s.op === 'apply' && s.ret === 'false')) problems.push('circle-moment-sync: no synced moment is ever refused');
  if (!steps.some((s) => s.sent.length > 0)) problems.push('circle-moment-sync: nothing is ever handed to the device sync');
  return problems;
}
