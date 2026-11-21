/**
 * Taking a whole answer in (4928f, card 4 part `sync`): written by the web's
 * own `sync-engine.ts` (`applySyncState`, and the offer handler of
 * `initSyncEngine`) —
 *
 *   * who sent it: a sibling (filtered by the reconnect choice, its
 *     watermark raised), the cloud restore or the Nest (unfiltered, no
 *     watermark);
 *   * the reconnect choice: an unticked group's entries from before the
 *     choice held back, the period holding back old entries of a full state
 *     only, an unknown pot whose every entry the choice decided not counted
 *     as missed;
 *   * what holds the watermark: a missed entry (an unknown pot, a refused
 *     note write, a deferral), an answer to an older fetch of the way back
 *     (2780); the diagnostics line that says so;
 *   * the end of the way back after a whole answer from a sibling;
 *   * removals with the wire's time (`Number(at) || now`, clamped);
 *   * the offer brake: one reconnect offer per sibling in ten seconds.
 *
 * Since 4928f the decisions are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_sync_apply.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const D = 24 * 60 * 60 * 1000;
const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();
const TOMBS = 'aregoland_sync_tombstones';

type Item = { id: string; updatedAt?: string; defer?: boolean };

export async function build() {
  const env = installEnv('sync-apply-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { act: (card: unknown, action: string) => string } } }).AppCore.prototype;
  const realAct = proto.act;
  let lines: string[] = [];
  proto.act = function (card: unknown, action: string) {
    try {
      const a = JSON.parse(action) as { diag?: { op?: string; probe?: string; ev?: string; detail?: string } };
      if (a.diag?.op === 'log' && a.diag.probe === 'sync') lines.push(`${a.diag.ev} | ${a.diag.detail ?? ''}`);
    } catch { /* not ours */ }
    return realAct.call(this, card, action);
  };
  const realSet = Storage.prototype.setItem;
  let notesFull = false;
  Storage.prototype.setItem = function (k: string, v: string) {
    if (notesFull && k === TOMBS) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    const restore = await import('../../../src/app/lib/restore-choice');
    const lists: Record<string, Item[]> = { cal_ap: [], ap: [], apd: [] };
    const told: unknown[] = [];
    for (const pot of Object.keys(lists)) {
      engine.registerSyncPot<Item>({
        pot: pot as never,
        idOf: (i) => String(i.id ?? ''),
        updatedAtOf: (i) => String(i.updatedAt ?? ''),
        applyUpsert(item) {
          if (item.defer) { engine.deferIncomingEntry(); return false; }
          lists[pot] = [...lists[pot].filter((x) => x.id !== item.id), item];
          return true;
        },
        applyRemove(id) { const n = lists[pot].length; lists[pot] = lists[pot].filter((x) => x.id !== id); return lists[pot].length !== n; },
        readState: () => lists[pot],
        afterApply: (applied, removed) => { told.push({ pot, applied: applied.map((i) => i.id), removed }); },
      });
    }
    // The offer handler: the engine wired to the device sync, its sends counted.
    const ds = await import('../../../src/app/lib/device-sync');
    const sync = ds.getDeviceSync() as unknown as { sendEventTo: (to: string, ev: { type: string }) => void; injectEvent: (ev: unknown, from?: string) => void };
    const sent: string[] = [];
    sync.sendEventTo = (to, ev) => { sent.push(`${to} ${ev.type}`); };
    engine.initSyncEngine();

    const selectable = restore.selectableGroupIds().filter((x) => x !== 'calendar');
    const st = (over: Record<string, unknown>) => ({ type: 'sync_state', full: false, maxSeq: 10, origin: 'Tablet', pots: {}, ...over });
    type Step = { op: string; now: number; [k: string]: unknown };
    const STEPS: Step[] = [
      { op: 'begin', now: T0 },
      { op: 'choose', now: T0 + 1000, groups: selectable, days: 30 },
      { op: 'state', now: T0 + 2000, from: 'dev1', event: st({ full: true, maxSeq: 50, pots: {
        cal_ap: [{ id: 'k-old', updatedAt: iso(T0 - 60 * D) }, { id: 'k-new', updatedAt: iso(T0 + 500) }, { id: 'k-none', updatedAt: iso(T0) }],
        ap: [{ id: 'a-old', updatedAt: iso(T0 - 90 * D) }, { id: 'a-new', updatedAt: iso(T0) }],
        zzz: [{ id: 'u1' }, { id: 'u2' }],
        yyy: [{ id: 'y1' }],
      }, changedAt: { cal_ap: { 'k-old': T0 - 60 * D, 'k-new': T0 + 500, 'k-none': 'nicht' }, ap: { 'a-old': T0 - 90 * D, 'a-new': T0 }, zzz: { u1: T0 - 90 * D, u2: T0 - 80 * D } } }) },
      { op: 'state', now: T0 + 3000, from: 'dev1', event: st({ full: true, maxSeq: 60, pots: { zzz: [{ id: 'u1' }], ap: [{ id: 'a-old', updatedAt: iso(T0 - 90 * D) }] }, changedAt: { zzz: { u1: T0 - 90 * D }, ap: { 'a-old': T0 - 90 * D } } }) },
      { op: 'state', now: T0 + 4000, from: 'dev1', event: st({ maxSeq: 70, pots: { ap: [{ id: 'a-old', updatedAt: iso(T0 - 90 * D) }] }, changedAt: { ap: { 'a-old': T0 - 90 * D } } }) },
      { op: 'state', now: T0 + 5000, from: 'dev1', event: st({ maxSeq: 80, pots: { cal_ap: [{ id: 'k-old', updatedAt: iso(T0 - 59 * D) }] }, changedAt: { cal_ap: { 'k-old': T0 - 59 * D } } }) },
      { op: 'widen', now: T0 + 6000, groups: [...selectable, 'calendar'], days: null },
      { op: 'state', now: T0 + 7000, from: 'dev2', event: st({ maxSeq: 90, answers: null }) },
      { op: 'state', now: T0 + 7001, from: 'dev2', event: st({ maxSeq: 91, answers: 'falsch' }) },
      { op: 'state', now: T0 + 7002, from: 'dev2', event: st({ full: true, maxSeq: 92 }) },
      { op: 'state', now: T0 + 7003, from: 'dev2', event: st({ maxSeq: 93 }) },
      { op: 'state', now: T0 + 7004, from: 'dev2', event: st({ maxSeq: 94, answers: '__ASK__' }) },
      { op: 'state', now: T0 + 8000, from: 'cloud', event: st({ maxSeq: 999, pots: { cal_ap: [{ id: 'c-cloud', updatedAt: iso(T0 - 70 * D) }] }, changedAt: { cal_ap: { 'c-cloud': T0 - 70 * D } } }) },
      { op: 'state', now: T0 + 8001, from: 'nest', event: st({ maxSeq: 998, pots: { apd: [{ id: 'd1', updatedAt: iso(T0), defer: true }] } }) },
      { op: 'notesFull', now: T0 + 9000, value: true },
      { op: 'state', now: T0 + 9001, from: 'dev1', event: st({ maxSeq: 100, tombstones: { ap: { zz: T0 } }, pots: { apd: [{ id: 'd2', updatedAt: iso(T0), defer: true }] } }) },
      { op: 'notesFull', now: T0 + 9002, value: false },
      { op: 'state', now: T0 + 10_000, from: 'dev1', event: st({ maxSeq: 110, removes: { ap: [{ id: 'a-new', at: String(T0 + 9000) }], cal_ap: [{ id: 'k-new', at: 0 }, { id: 'k-none' }, { id: 'k-old', at: T0 + 400 * D }] } }) },
      { op: 'offer', now: T0 + 20_000, from: 'dev1' },
      { op: 'offer', now: T0 + 25_000, from: 'dev1' },
      { op: 'offer', now: T0 + 25_001, from: 'dev2' },
      { op: 'offer', now: T0 + 30_000, from: 'dev1' },
      { op: 'offer', now: T0 + 30_001, from: 'dev1' },
    ];
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      lines = [];
      told.length = 0;
      sent.length = 0;
      const a = s as unknown as { groups: string[]; days: number | null; from: string; event: Record<string, unknown>; value: boolean };
      switch (s.op) {
        case 'begin': restore.beginRestoreChoice(); break;
        case 'choose': restore.saveRestoreChoice(a.groups, a.days, s.now); break;
        case 'widen': restore.widenRestoreChoice(a.groups, a.days, s.now); break;
        case 'notesFull': notesFull = a.value; break;
        case 'state': {
          const ev = { ...a.event };
          if (ev.answers === '__ASK__') ev.answers = restore.loadRestoreChoice()?.fetchAsk ?? null;
          await engine.applySyncState(ev as never, a.from);
          break;
        }
        case 'offer': sync.injectEvent({ type: 'restore_offer_request', ts: iso(s.now) }, a.from); break;
        default: throw new Error(`sync-apply: unknown op ${s.op}`);
      }
      steps.push({
        args: JSON.stringify(s),
        lists: JSON.stringify(lists),
        peers: localStorage.getItem('aregoland_sync_peer_seq'),
        phase: restore.getRestorePhase(),
        fetchAsk: restore.loadRestoreChoice()?.fetchAsk ?? null,
        told: [...told],
        lines: [...lines],
        sent: [...sent],
      });
    }
    return { about: 'taking a whole answer in (4928f, card 4 part `sync`)', selectable, steps };
  } finally {
    proto.act = realAct;
    Storage.prototype.setItem = realSet;
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const all = doc.steps.flatMap((s) => s.lines).join('\n');
  for (const want of ['unvollständig', 'vor dem Holen', 'Lösch-Notizen']) if (!all.includes(want)) bad.push(`sync-apply: no line „${want}"`);
  if (!doc.steps.some((s) => s.phase === 'done')) bad.push('sync-apply: the way back never ended');
  if (doc.steps.filter((s) => s.sent.length > 0).length < 2) bad.push('sync-apply: the offer was never served twice');
  return bad;
}
