/**
 * The stalled-outbox check (4454aj, card 0 part `delivery`): written by the
 * web's own `outbox-stall-check.ts` —
 *
 *   * which peers the waiting rooms point at (a pair room's other part, a
 *     device id; no pair room, no device, myself: no peer), each room once;
 *   * the clock per peer in `aregoland_outbox_stall`: started when something
 *     first waits, gone when nothing waits any more, started again when it
 *     is broken or lies ahead, its last check kept;
 *   * whom it asks: waiting three days, not marked deleted, not checked in
 *     the last seven days, not seen in the last three, not asked in this
 *     session; no answer notes nothing, any answer notes the check, 410
 *     marks the contact and ends the trying of its rooms.
 *
 * The clock is set per step. Each check records the peers' facts the check
 * read (last seen, marked deleted), the server questions in order, the
 * result, the stored ledger and the rooms whose trying ended. Since 4454aj
 * the decisions are the core's (`core/src/cards/app/delivery_stall.rs`); since
 * 6359 the stored ledger carries `gaveUp` for peers waiting 30 days unseen.
 * `run.ts --check vectors` compares the whole file, the stored ledger with it
 * (6571: the file had been written before the plan stamped `gaveUp`).
 */
import { FIXED_NOW, installEnv } from './env';

const D = 24 * 60 * 60 * 1000;
const T0 = FIXED_NOW;
const ME = 'aa11bb22cc33';
const P1 = '111111aaaaaa'; // 410
const P2 = '222222bbbbbb'; // 200
const P3 = '333333cccccc'; // no answer
const P4 = '444444dddddd'; // 404
const P5 = '555555eeeeee'; // seen, later 200
const PEERS = [P1, P2, P3, P4, P5];
const room = (p: string) => [ME, p].sort().join(':');
const ROOMS = [room(P1), room(P2), 'group-1', `${ME}:not-a-device`, `${ME}:${ME}`, room(P3), room(P1), `${ME}:${P2}`, room(P4), room(P5), `:${P4}`];
const ANSWERS: Record<string, number | null> = { [P1]: 410, [P2]: 200, [P3]: null, [P4]: 404, [P5]: 200 };
const iso = (t: number) => new Date(t).toISOString();

type Step = Record<string, unknown> & { op: string; now: number };

const STEPS: Step[] = [
  { op: 'check', now: T0, rooms: ROOMS, me: null },
  { op: 'check', now: T0, rooms: ROOMS },
  { op: 'seen', now: T0 + D, peer: P5, at: iso(T0 + D) },
  { op: 'check', now: T0 + D, rooms: ROOMS },
  { op: 'reset', now: T0 + 3 * D + 1 },
  { op: 'check', now: T0 + 3 * D + 1, rooms: ROOMS },
  { op: 'check', now: T0 + 3 * D + 2, rooms: ROOMS },
  { op: 'reset', now: T0 + 3 * D + 3 },
  { op: 'check', now: T0 + 3 * D + 3, rooms: ROOMS },
  { op: 'ledger', now: T0 + 3 * D + 4, text: JSON.stringify({ [P2]: { since: 'x', checkedAt: T0 + 3 * D + 1, extra: 1 }, [P4]: { since: T0 + 99 * D, checkedAt: 0 }, stale: { since: 1 }, [P3]: 7, [P5]: { checkedAt: 'later', since: T0 - 9 * D } }) },
  { op: 'reset', now: T0 + 3 * D + 4 },
  { op: 'check', now: T0 + 3 * D + 4, rooms: ROOMS },
  { op: 'ledger', now: T0 + 3 * D + 5, text: 'not json' },
  { op: 'check', now: T0 + 3 * D + 5, rooms: [room(P2), room(P3)] },
  { op: 'ledger', now: T0 + 3 * D + 6, text: 'null' },
  { op: 'check', now: T0 + 3 * D + 6, rooms: [room(P2)] },
  { op: 'check', now: T0 + 3 * D + 7, rooms: [] },
  { op: 'check', now: T0 + 3 * D + 8, rooms: ['group-1', `${ME}:x`] },
  { op: 'ledger', now: T0 + 20 * D, text: JSON.stringify({ [P2]: { since: T0, checkedAt: T0 + 999 * D }, [P4]: { since: T0, checkedAt: 'x' }, [P3]: { since: T0, checkedAt: 0 }, [P5]: { since: T0, checkedAt: T0 + 13 * D } }) },
  { op: 'seen', now: T0 + 20 * D, peer: P4, at: iso(T0 + 30 * D) },
  { op: 'reset', now: T0 + 20 * D },
  { op: 'check', now: T0 + 20 * D, rooms: ROOMS },
  { op: 'reset', now: T0 + 27 * D - 1 },
  { op: 'check', now: T0 + 27 * D - 1, rooms: ROOMS },
  { op: 'reset', now: T0 + 27 * D },
  { op: 'check', now: T0 + 27 * D, rooms: ROOMS },
  { op: 'seen', now: T0 + 33 * D, peer: P4, at: iso(T0 + 33 * D) },
  { op: 'reset', now: T0 + 35 * D },
  { op: 'check', now: T0 + 35 * D, rooms: ROOMS },
];

export async function build() {
  const env = installEnv('outbox-stall-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  const realFetch = g.fetch;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  try {
    g.Date = ClockDate;
    console.error = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich' }));
    let asked: string[] = [];
    g.fetch = async (url: string) => {
      const id = decodeURIComponent(String(url).replace('/whoami/', ''));
      asked.push(id);
      const a = ANSWERS[id];
      if (a === null || a === undefined) throw new Error('offline');
      return { status: a, ok: a === 200, json: async () => ({}) };
    };
    const stall = await import('../../../src/app/lib/outbox-stall-check');
    const N = (await import('../../../src/app/lib/delivery-rest-rules')).deliveryNumbers(); // 5987i: the core's numbers
    const chats = await import('../../../src/app/lib/chats');
    const seen = await import('../../../src/app/lib/device-last-seen');
    const contacts = await import('../../../src/app/lib/shared-contact-profiles');
    const q = await import('../../../src/app/lib/delivery-queue');
    // Something waits in every pair room — the trying a 410 ends.
    for (const p of PEERS) chats.savePendingMessage(room(p), `m-${p.slice(0, 4)}`, 'Wartet');
    q.flushDeliveryAttempts();
    const tries = () => Object.fromEntries(PEERS.map((p) => [room(p), chats.loadPendingMessages(room(p))[0]?.triesUntil ?? null]));
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      asked = [];
      const a = s as Record<string, any>;
      let result: unknown = null;
      let facts: unknown = null;
      const before = tries();
      switch (s.op) {
        case 'check': {
          facts = PEERS.map((p) => ({ peer: p, seen: seen.getDeviceLastSeen(p), deleted: contacts.isDeletedAccountContact(p) }));
          result = await stall.checkStalledOutboxAccounts(a.rooms as string[], a.me === null ? null : ME);
          break;
        }
        case 'seen': seen.markDeviceSeen(a.peer, a.at); break;
        case 'reset': stall.resetOutboxStallSession(); break;
        case 'ledger': localStorage.setItem('aregoland_outbox_stall', a.text); break;
        default: throw new Error(`outbox-stall: unknown op ${s.op}`);
      }
      q.flushDeliveryAttempts();
      const after = tries();
      const ended = Object.keys(after).filter((r) => after[r] !== before[r]);
      steps.push({ args: JSON.stringify(s), facts, result, asked, ended, endedAt: ended.map((r) => after[r]), stored: localStorage.getItem('aregoland_outbox_stall') });
    }
    return { about: 'the stalled-outbox check (4454aj, card 0 part `delivery`)', me: ME, answers: ANSWERS, stallAfterMs: N.stallAfterMs, recheckAfterMs: N.recheckAfterMs, steps };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    console.error = realError;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => s.result === true)) bad.push('outbox-stall: no account was ever found gone');
  if (!doc.steps.some((s) => s.ended.length > 0)) bad.push('outbox-stall: no trying ever ended');
  return bad;
}
