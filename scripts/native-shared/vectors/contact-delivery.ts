/**
 * The contact line's delivery memory (4454ah, card 0 part `delivery`):
 * written by the web's own `contact-delivery.ts` —
 *
 *   * the send history per pair room (`recordContactSend`, the same entry
 *     again, the cap of 500 cut to 400, `forgetContactSend`,
 *     `clearContactHistory`) and the peer cursor (`saveContactPeerSeq` only
 *     forwards);
 *   * the delta „what came since X" (`buildContactDelta`: nothing asked,
 *     entries past the cursor, too old for any deadline, the batch of 50);
 *   * the throttles of the state request and answer and of the have answer;
 *   * the packet throttle (`markPacketSent` with and without a let-up,
 *     `wasRecentlySent`, `packetDueInMs`, a line that closed);
 *   * the receiver's memory of issued receipts (kept 30 days, the last 200,
 *     swept hourly) and the answer to a have-ask from it;
 *   * the have-ask itself (`parseHaveItems`, `beginHaveAsk` — one per room —,
 *     asked recently, the answer applied to its sinks, timeout and not-sent).
 *
 * The clock is set per step, timers are stand-ins the steps fire, each step
 * records its result and the stored text of every key the module keeps.
 * Since 4454ah the rules are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_contact_delivery.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'AL-ME-0001';
const R1 = `${ME}:AL-PEER-0002`;
const R2 = `${ME}:AL-PEER-0003`;
const T0 = FIXED_NOW;
const DAY = 86_400_000;

type Step = Record<string, unknown> & { op: string; now: number };

const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

const STEPS: Step[] = [
  { op: 'record', now: T0, room: R1, kind: 'msg', key: 'm1' },
  { op: 'record', now: T0, room: R1, kind: 'msg', key: 'm2' },
  { op: 'record', now: T0 + 5, room: R1, kind: 'task', key: 't1' },
  { op: 'record', now: T0 + 6, room: R1, kind: 'msg', key: 'm1' },
  { op: 'record', now: T0 + 7, room: R2, kind: 'msg', key: 'x1' },
  { op: 'delta', now: T0 + 8, room: R1, since: null },
  { op: 'delta', now: T0 + 8, room: R1, since: 0 },
  { op: 'delta', now: T0 + 8, room: R1, since: T0 + 1 },
  { op: 'forget', now: T0 + 9, room: R1, kind: 'task', key: 't1' },
  { op: 'forget', now: T0 + 9, room: R1, kind: 'task', key: 'gone' },
  { op: 'peerSeq', now: T0 + 10, room: R1 },
  { op: 'savePeer', now: T0 + 10, room: R1, seq: 50 },
  { op: 'savePeer', now: T0 + 10, room: R1, seq: 40 },
  { op: 'savePeer', now: T0 + 10, room: R2, seq: 7 },
  { op: 'peerSeq', now: T0 + 10, room: R1 },
  { op: 'delta', now: T0 + 30 * DAY, room: R1, since: 0 },
  { op: 'recordMany', now: T0 + 31 * DAY, room: R2, kind: 'msg', keys: many(510, 'k') },
  { op: 'delta', now: T0 + 31 * DAY + 1, room: R2, since: 0 },
  { op: 'clear', now: T0 + 31 * DAY + 2, room: R1 },
  { op: 'peerSeq', now: T0 + 31 * DAY + 2, room: R1 },
  { op: 'clear', now: T0 + 31 * DAY + 3, room: R2 },
  // the throttles
  { op: 'askState', now: T0, room: R1 },
  { op: 'askState', now: T0 + 59_999, room: R1 },
  { op: 'askState', now: T0 + 60_000, room: R1 },
  { op: 'answerState', now: T0, room: R1 },
  { op: 'answerState', now: T0 + 1, room: R2 },
  { op: 'answerHaveOk', now: T0, room: R1 },
  { op: 'answerHaveOk', now: T0 + 1_999, room: R1 },
  { op: 'answerHaveOk', now: T0 + 2_000, room: R1 },
  // the packet throttle
  { op: 'mark', now: T0, room: R1, kind: 'msg', key: 'p1', unacked: 0 },
  { op: 'recent', now: T0 + 14_999, room: R1, kind: 'msg', key: 'p1', unacked: 0 },
  { op: 'dueIn', now: T0 + 10_000, room: R1, kind: 'msg', key: 'p1', unacked: 1 },
  { op: 'recent', now: T0 + 15_000, room: R1, kind: 'msg', key: 'p1', unacked: 0 },
  { op: 'recent', now: T0 + 15_001, room: R1, kind: 'msg', key: 'p1', unacked: 0 },
  { op: 'mark', now: T0, room: R1, kind: 'msg', key: 'p2', unacked: 0 },
  { op: 'mark', now: T0, room: R1, kind: 'msg', key: 'p3', unacked: 2 },
  { op: 'mark', now: T0, room: R2, kind: 'msg', key: 'p4', unacked: 0 },
  { op: 'closed', now: T0 + 1_000, room: R1 },
  { op: 'recent', now: T0 + 1_001, room: R1, kind: 'msg', key: 'p2', unacked: 0 },
  { op: 'recent', now: T0 + 1_001, room: R1, kind: 'msg', key: 'p3', unacked: 2 },
  { op: 'recent', now: T0 + 1_001, room: R2, kind: 'msg', key: 'p4', unacked: 0 },
  { op: 'mark', now: T0 + 2_000, room: R2, kind: 'msg', key: 'p5', unacked: 0 },
  { op: 'unmark', now: T0 + 2_001, room: R2, kind: 'msg', key: 'p5' },
  { op: 'recent', now: T0 + 2_002, room: R2, kind: 'msg', key: 'p5', unacked: 0 },
  { op: 'dueIn', now: T0 + 2_002, room: R2, kind: 'msg', key: 'p5', unacked: 0 },
  // the issued receipts
  { op: 'issued', now: T0, room: R1, ids: ['m1', 'ob-1', '', 'x'.repeat(129), 'm1'] },
  { op: 'issued', now: T0 + 1, room: 'no-room', ids: ['z'] },
  { op: 'hasIssued', now: T0 + 2, room: R1, id: 'm1' },
  { op: 'hasIssued', now: T0 + 2, room: R1, id: 'nope' },
  { op: 'issued', now: T0 + 10, room: R1, ids: many(205, 'i') },
  { op: 'hasIssued', now: T0 + 11, room: R1, id: 'm1' },
  { op: 'hasIssued', now: T0 + 11, room: R1, id: 'i5' },
  { op: 'issued', now: T0 + 20, room: R2, ids: ['old'] },
  { op: 'hasIssued', now: T0 + 31 * DAY, room: R2, id: 'old' },
  { op: 'issued', now: T0 + 31 * DAY + 2 * 3_600_000, room: R1, ids: ['fresh'] },
  // the have-ask
  { op: 'parse', now: T0, raw: [{ k: 'msg', id: 'a' }, { k: 'pkt', id: 'b' }, { k: 'msg', id: 'a' }, { k: 'x', id: 'c' }, { k: 'msg', id: '' }, { k: 'pkt', id: 7 }, null, 'junk'] },
  { op: 'parse', now: T0, raw: 'not a list' },
  { op: 'parseMany', now: T0, n: 250 },
  { op: 'issued', now: T0 + 40 * DAY, room: R1, ids: ['have-1', 'have-2'] },
  { op: 'answerHave', now: T0 + 40 * DAY, room: R1, items: [{ k: 'msg', id: 'have-1' }, { k: 'pkt', id: 'have-2' }, { k: 'msg', id: 'missing' }] },
  { op: 'open', now: T0, room: R1 },
  { op: 'begin', now: T0, room: R1, items: [{ k: 'msg', id: 'q1' }, { k: 'pkt', id: 'q2' }, { k: 'msg', id: 'q3' }] },
  { op: 'begin', now: T0 + 1, room: R1, items: [{ k: 'msg', id: 'other' }] },
  { op: 'open', now: T0 + 1, room: R1 },
  { op: 'askedRecently', now: T0 + 2, room: R1, id: 'q1' },
  { op: 'askedRecently', now: T0 + 2, room: R1, id: 'other' },
  { op: 'apply', now: T0 + 100, room: R1, pid: 'wrong', have: ['q1'] },
  { op: 'apply', now: T0 + 100, room: R1, pid: '@last', have: ['q1', 'q2', 'q2', 'zz', 5] },
  { op: 'open', now: T0 + 101, room: R1 },
  { op: 'askedRecently', now: T0 + 60_001, room: R1, id: 'q1' },
  { op: 'begin', now: T0 + 70_000, room: R2, items: [{ k: 'msg', id: 'r1' }] },
  { op: 'timer', now: T0 + 75_000 },
  { op: 'open', now: T0 + 75_001, room: R2 },
  { op: 'askedRecently', now: T0 + 75_002, room: R2, id: 'r1' },
  { op: 'begin', now: T0 + 80_000, room: R2, items: [{ k: 'pkt', id: 's1' }] },
  { op: 'settle', now: T0 + 80_001, room: R2, pid: '@last', outcome: { answered: false, asked: 1, why: 'not-sent', ms: 0 } },
  { op: 'askedRecently', now: T0 + 80_002, room: R2, id: 's1' },
];

export async function build() {
  const env = installEnv('contact-delivery-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  try {
    g.Date = ClockDate;
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    // Only the timers this module sets (the ask's and its answer's) are its own; the
    // store's write-behind belongs to the platform and is left out of the count.
    g.setTimeout = (fn: () => void, ms?: number) => {
      if (!String(new Error().stack).split('\n').slice(2, 4).some((l) => l.includes('contact-delivery'))) return realSet(fn, ms);
      const h = nextTimer++; timers.set(h, fn); return { h, unref() {} };
    };
    g.clearTimeout = (t: { h?: number } | undefined) => { if (t && typeof t === 'object' && 'h' in t) timers.delete(t.h as number); else realClear(t as never); };
    const cd = await import('../../../src/app/lib/contact-delivery');
    const keys = () => {
      const all: string[] = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('aregoland_contact_')) all.push(k); }
      return Object.fromEntries(all.sort().map((k) => [k, localStorage.getItem(k)]));
    };
    let lastPid = '';
    const done: Record<string, unknown> = {};
    const sunk: string[][] = [];
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      const a = s as Record<string, any>;
      let result: unknown = null;
      const pk = () => cd.packetKey(a.room, a.kind, a.key);
      switch (s.op) {
        case 'record': result = cd.recordContactSend(a.room, a.kind, a.key); break;
        case 'recordMany': for (const k of a.keys) result = cd.recordContactSend(a.room, a.kind, k); break;
        case 'forget': cd.forgetContactSend(a.room, a.kind, a.key); break;
        case 'clear': cd.clearContactHistory(a.room); break;
        case 'peerSeq': result = cd.loadContactPeerSeq(a.room); break;
        case 'savePeer': cd.saveContactPeerSeq(a.room, a.seq); break;
        case 'delta': result = cd.buildContactDelta(a.room, a.since); break;
        case 'askState': result = cd.shouldRequestDeliveryState(a.room); break;
        case 'answerState': result = cd.shouldAnswerDeliveryState(a.room); break;
        case 'answerHaveOk': result = cd.shouldAnswerHaveRequest(a.room); break;
        case 'mark': cd.markPacketSent(pk(), a.unacked); break;
        case 'unmark': cd.unmarkPacketSent(pk()); break;
        case 'recent': result = cd.wasRecentlySent(pk(), a.unacked); break;
        case 'dueIn': result = cd.packetDueInMs(pk(), a.unacked); break;
        case 'closed': cd.forgetFreshSendsOfClosedLine(a.room); break;
        case 'issued': cd.recordIssuedAcks(a.room, a.ids); break;
        case 'hasIssued': result = cd.hasIssuedAck(a.room, a.id); break;
        case 'parse': result = cd.parseHaveItems(a.raw); break;
        case 'parseMany': result = cd.parseHaveItems(many(a.n, 'p').map((id) => ({ k: 'msg', id }))).length; break;
        case 'answerHave': result = cd.answerHaveItems(a.room, a.items); break;
        case 'open': result = cd.openHaveAsk(a.room) !== null; break;
        case 'begin': {
          const r = cd.beginHaveAsk(a.room, a.items);
          lastPid = r.pid;
          r.done.then((o) => { done[r.pid] = o; });
          result = r.pid;
          break;
        }
        case 'askedRecently': result = cd.wasAskedRecently(a.room, a.id); break;
        case 'settle': cd.settleHaveAsk(a.room, a.pid === '@last' ? lastPid : a.pid, a.outcome); break;
        case 'apply': {
          const pid = a.pid === '@last' ? lastPid : a.pid;
          result = await cd.applyHaveAnswer(a.room, pid, a.have, {
            messages: (ids) => { sunk.push(['msg', ...ids]); },
            packets: (ids) => { sunk.push(['pkt', ...ids]); },
          });
          break;
        }
        case 'timer': { const due = [...timers.values()]; timers.clear(); for (const f of due) f(); result = due.length; break; }
        default: throw new Error(`contact-delivery: unknown op ${s.op}`);
      }
      await Promise.resolve();
      await Promise.resolve();
      steps.push({ args: JSON.stringify(s), result, stored: keys(), sunk: sunk.splice(0), done: { ...done }, timers: timers.size });
    }
    return { about: 'the contact line delivery memory (4454ah, card 0 part `delivery`)', steps };
  } finally {
    g.Date = RealDate;
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => (s.result as { capped?: boolean } | null)?.capped === true)) bad.push('contact-delivery: the delta was never capped');
  return bad;
}
