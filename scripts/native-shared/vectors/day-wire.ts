/**
 * Day wire-guard vectors (N2, card 5 part 6, cover 4023; card 5 5.73,
 * 2944c #2/#9/#21, 2944e #2, 3005, 3196): the receive check of everything a
 * peer sends about appointments, written by the web app's own functions
 * (`day-wire-guard.ts`) —
 *
 *   * the field checks: a date (`YYYY-MM-DD`, a real day, years 0000–0099
 *     refused as `Date.UTC` reads them), a time (`HH:mm`), an id (1–200
 *     units, no control characters), a duration, a received name cut;
 *   * a span's day count and its limit (3660 days, 62 with a series);
 *   * the recurrence and span fields (rrule, exdates, skipped days, end,
 *     span mode, custom minutes) — kept, cut or the whole packet refused;
 *   * the packets: an appointment invitation, a child's wish and the
 *     guardian's answer, a counter-proposal, an own appointment of a resync —
 *     each accepted (fresh record, member order, `undefined` places) and
 *     refused for every broken field, with foreign input: wrong types,
 *     oversized strings, lone surrogates, NaN/Infinity, prototype names
 *     (`__proto__`, `constructor`), keys that look like the border's marks,
 *     huge lists, nested junk.
 *
 * Each case is the adapter's call — question `q`, the argument text `a`
 * (`day-core.ts` marks; a foreign value crosses through {@link foreign}:
 * keys that start with U+0000 escaped by one more U+0000, so a sender's
 * `{"\u0000u":1}` is never read as the border's `undefined`, and containers
 * below the depth the rules look at emptied) — with the web answer `ret`
 * (`{"throws": "TypeError"}` for a TypeError).
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_wire.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Case { q: string; a: string; ret: string }

const j = (v: unknown) => JSON.stringify(v);
const ESC = '\u0000';

/**
 * A foreign value as it crosses to the core (the adapter's `foreign` in
 * `day-wire-guard.ts`): keys starting with U+0000 get one more in front;
 * `levels` = how deep the rules look (1 = only the value's own type) —
 * a container at the last level crosses empty.
 */
export function foreign(v: unknown, levels: number): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return levels <= 1 ? [] : v.map((x) => foreign(x, levels - 1));
  const out: Rec = {};
  if (levels <= 1) return out;
  for (const k of Object.keys(v)) {
    const key = k.startsWith(ESC) ? ESC + k : k;
    Object.defineProperty(out, key, { value: foreign((v as Rec)[k], levels - 1), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

/** n characters of filler. */
const rep = (s: string, n: number) => s.repeat(n);
/** Days after a `YYYY-MM-DD`. */
function shift(d: string, n: number): string {
  const [y, m, dd] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, dd + n));
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}
/** A deep nest of arrays (beyond the core's parse depth). */
const deep = (n: number): unknown => { let v: unknown = 'x'; for (let i = 0; i < n; i++) v = [v]; return v; };
const deepObj = (n: number): unknown => { let v: unknown = 1; for (let i = 0; i < n; i++) v = { a: v }; return v; };

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-wire-vectors');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const G = await import('../../../src/app/lib/day-wire-guard');

    const cases: Case[] = [];
    const ret = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) {
        if (e instanceof TypeError) return j({ throws: 'TypeError' });
        throw e;
      }
    };
    const q = (name: string, args: Rec, call: () => unknown) => { cases.push({ q: name, a: dayText(args), ret: ret(call) }); };

    // ── the field checks ────────────────────────────────────────────────────
    const values: unknown[] = [
      undefined, null, true, false, 0, -0, 5, 20261030, 930, NaN, Infinity, -Infinity, 1e21, '', ' ', 'x',
      {}, [], ['2026-10-30'], { length: 1 }, JSON.parse('{"__proto__":"2026-10-30"}'), { '\u0000u': 1 }, { '\u0000n': 'NaN' },
      deep(3), deepObj(3), 'toString', 'constructor', '__proto__', 'hasOwnProperty',
    ];
    const ymds = [
      '2026-10-30', '2024-02-29', '2026-02-29', '2026-02-28', '2000-02-29', '1900-02-29', '2100-02-29', '2026-02-30', '2026-04-31',
      '2026-13-01', '2026-00-10', '2026-10-00', '2026-10-32', '2026-1-5', '0000-01-01', '0050-06-15', '0099-12-31', '0100-01-01',
      '0100-02-29', '0400-02-29', '9999-12-31', '1970-01-01', '1969-12-31', '2026-10-30\n', '\n2026-10-30', ' 2026-10-30', '2026-10-30 ',
      '２０２６-10-30', '٢٠٢٦-10-30', '2026-10-30T00:00', '2026/10/30', '+02026-10-30', '-2026-10-30', '2026-10-3O', '\ud800026-10-30',
      '2026-10-30\u0000', '20261030',
    ];
    for (const v of [...values, ...ymds]) q('isYmd', { v: foreign(v, 1) }, () => G.isYmd(v));
    const hms = ['00:00', '23:59', '24:00', '9:30', '09:60', '09:5', '09:30:00', '٠٩:٣٠', '09:30\n', ' 09:30', '19:59', '20:00', '23:60', '0930', '09-30', '-1:00', '１０:００'];
    for (const v of [...values, ...hms]) q('isHm', { v: foreign(v, 1) }, () => G.isHm(v));
    const ids = [
      'a', 'ev-1', rep('x', 200), rep('x', 201), rep('😀', 100), rep('😀', 100) + 'x', 'a\u0000b', 'a\nb', 'a\tb', 'a\u001fb', 'a\u007fb', '\u0080',
      '\u009f', '\ud800', '\udc00x', 'a b', 'é', ' ', '﻿', '../../etc', '<script>', "'; DROP", '\u0000',
    ];
    for (const v of [...values, ...ids]) q('isWireId', { v: foreign(v, 1) }, () => G.isWireId(v));
    const durs = ['15min', '30min', '1h', '2h', 'allday', 'custom', '1H', '45min', 'allday ', 'Allday', '3h', 'valueOf'];
    for (const v of [...values, ...durs]) q('isWireDuration', { v: foreign(v, 1) }, () => G.isWireDuration(v));
    const names = ['Anna', rep('x', 200), rep('x', 250), 'a' + rep('😀', 150), rep('😀', 150), '\ud800', ' Anna ', '<b>Anna</b>'];
    for (const v of [...values, ...names]) q('nameCapped', { v: foreign(v, 1) }, () => G.wireNameCapped(v));

    // ── a span's days and its limit ─────────────────────────────────────────
    const pairs: Array<[unknown, unknown]> = [
      ['2026-10-01', '2026-10-01'], ['2026-10-01', '2026-10-31'], ['2026-10-25', '2026-10-26'], ['2026-03-29', '2026-03-30'],
      ['2026-12-31', '2026-01-01'], ['2024-02-28', '2024-03-01'], ['0050-01-01', '0051-01-01'], ['0099-12-31', '0100-01-01'],
      ['abc', '2026-01-01'], ['2026-10', '2026-10-05'], ['', ''], ['2026-10-01-05', '2026-10-02'], ['1e3-01-01', '1000-01-01'],
      ['0x10-01-01', '0016-01-01'], [' 2026-10-01', '2026-10-02 '], ['2026-13-40', '2027-02-09'], ['-1-01-01', '0000-01-01'],
      ['275760-09-13', '275760-09-14'], ['-271821-04-20', '-271821-04-19'], ['2026-10-01', '9999-12-31'], ['Infinity-01-01', '2026-01-01'],
      [5, '2026-01-01'], ['2026-01-01', 5], [null, '2026-01-01'], ['2026-01-01', undefined], [['2026-01-01'], '2026-01-02'],
    ];
    for (const [d, e] of pairs) q('spanDayCount', { date: foreign(d, 1), endDate: foreign(e, 1) }, () => G.spanDayCount(d as string, e as string));
    const D = '2026-10-05';
    const spans: Array<[unknown, unknown, unknown]> = [
      [D, undefined, undefined], [D, D, undefined], [D, '2026-10-04', undefined], [D, shift(D, 3659), undefined], [D, shift(D, 3660), undefined],
      [D, shift(D, 61), 'FREQ=DAILY'], [D, shift(D, 62), 'FREQ=DAILY'], [D, shift(D, 62), ''], [D, shift(D, 62), 5], [D, shift(D, 62), null],
      [D, shift(D, 62), ['FREQ=DAILY']], [D, '9999-12-31', undefined], ['2026-02-30', '2099-01-01', undefined], [D, '2099-02-30', undefined],
      [5, '2099-01-01', undefined], [D, 20991231, undefined], ['0100-01-01', '9999-12-31', undefined], [D, shift(D, 3659), 'x'],
    ];
    for (const [d, e, r] of spans) q('spanWithin', { date: foreign(d, 1), endDate: foreign(e, 1), rrule: foreign(r, 1) }, () => G.isSpanWithinLimit(d, e, r));

    // ── the recurrence and span fields ──────────────────────────────────────
    const recs: Array<[unknown, unknown]> = [
      [{}, D],
      [{ rrule: 'FREQ=WEEKLY;BYDAY=MO' }, D], [{ rrule: 'freq=daily;interval=2' }, D], [{ rrule: 'FREQ=DAILY;UNTIL=20261231T000000Z' }, D],
      [{ rrule: 'FREQ=DAILY\nATTENDEE:x' }, D], [{ rrule: 'FREQ=DAILY ' }, D], [{ rrule: 'FREQ=DAİLY' }, D], [{ rrule: 'FREQ=DAıLY' }, D],
      [{ rrule: 'FREQ=DAILY;BYDAY=+1MO,-1FR' }, D], [{ rrule: 'FREQ=DAILY;X=K' }, D], [{ rrule: 'ſ' }, D], [{ rrule: 'K' }, D],
      [{ rrule: rep('A', 500) }, D], [{ rrule: rep('A', 501) }, D], [{ rrule: '' }, D], [{ rrule: null }, D], [{ rrule: 5 }, D],
      [{ rrule: ['FREQ=DAILY'] }, D], [{ rrule: { '\u0000u': 1 } }, D], [{ rrule: undefined }, D], [{ rrule: 0 }, D], [{ rrule: false }, D],
      [{ exdates: [] }, D], [{ exdates: ['2026-10-12'] }, D], [{ exdates: ['2026-10-12', '2026-10-12'] }, D], [{ exdates: Array.from({ length: 400 }, (_, i) => shift(D, i)) }, D],
      [{ exdates: Array.from({ length: 401 }, (_, i) => shift(D, i)) }, D], [{ exdates: ['12.10.2026'] }, D], [{ exdates: '2026-10-12' }, D],
      [{ exdates: { length: 1, 0: '2026-10-12' } }, D], [{ exdates: null }, D], [{ exdates: [null] }, D], [{ exdates: [['2026-10-12']] }, D],
      [{ exdates: ['2026-10-12', 5] }, D], [{ exdates: [deep(5)] }, D], [{ exdates: 0 }, D], [{ exdates: '' }, D],
      [{ skipDays: ['2026-10-06'] }, D], [{ skipDays: [] }, D], [{ skipDays: ['x'] }, D], [{ skipDays: Array.from({ length: 401 }, () => D) }, D],
      [{ skipDays: '2026-10-06' }, D], [{ skipDays: null }, D],
      [{ endDate: '' }, D], [{ endDate: null }, D], [{ endDate: D }, D], [{ endDate: '2026-10-04' }, D], [{ endDate: '2026-10-07' }, D],
      [{ endDate: '2026-02-30' }, D], [{ endDate: 5 }, D], [{ endDate: shift(D, 3659) }, D], [{ endDate: shift(D, 3660) }, D],
      [{ endDate: shift(D, 61), rrule: 'FREQ=DAILY' }, D], [{ endDate: shift(D, 62), rrule: 'FREQ=DAILY' }, D], [{ endDate: '9999-12-31' }, D],
      [{ spanMode: 'daily' }, D], [{ spanMode: 'continuous' }, D], [{ spanMode: 'DAILY' }, D], [{ spanMode: '' }, D], [{ spanMode: null }, D], [{ spanMode: 1 }, D],
      [{ customDurationMinutes: 30 }, D], [{ customDurationMinutes: 0 }, D], [{ customDurationMinutes: -5 }, D], [{ customDurationMinutes: 10080 }, D],
      [{ customDurationMinutes: 10081 }, D], [{ customDurationMinutes: 1.5 }, D], [{ customDurationMinutes: '30' }, D], [{ customDurationMinutes: null }, D],
      [{ customDurationMinutes: NaN }, D], [{ customDurationMinutes: Infinity }, D], [{ customDurationMinutes: -0 }, D], [{ customDurationMinutes: 1e21 }, D],
      [{ customDurationMinutes: { '\u0000n': '30' } }, D], [{ customDurationMinutes: [30] }, D], [{ customDurationMinutes: true }, D],
      [{ customDurationMinutes: 5e-324 }, D], [{ customDurationMinutes: 10079.999999999999 }, D],
      [{ customDurationMinutes: 45, spanMode: 'continuous', endDate: '2026-10-07', skipDays: ['2026-10-06'], exdates: ['2026-10-12'], rrule: 'FREQ=WEEKLY' }, D],
      [{ endDate: '2026-10-07' }, 5], [{ endDate: '2026-10-07' }, '2026-10-08'], [{ endDate: '2026-10-07' }, undefined], [{ endDate: '2026-10-07' }, 'zzz'],
      [null, D], [undefined, D], ['FREQ=DAILY', D], [['2026-10-07'], D], [5, D],
      [JSON.parse('{"__proto__":{"rrule":"FREQ=DAILY"},"constructor":{"rrule":"x"}}'), D],
      [JSON.parse('{"rrule":"FREQ=DAILY","__proto__":null,"toString":5}'), D],
    ];
    for (const [o, date] of recs) q('recurrence', { o: foreign(o, 3), date: foreign(date, 1) }, () => G.parseRecurrenceFields(o as Rec, date as string));

    // ── the packets ─────────────────────────────────────────────────────────
    /** Every broken or odd variant of one field of a base packet. */
    const odd: unknown[] = [
      undefined, null, '', 5, NaN, Infinity, true, false, {}, [], ['x'], { '\u0000u': 1 }, { '\u0000n': 'NaN' }, deep(600), deepObj(600),
      rep('x', 201), rep('x', 2001), '\ud800', 'a\u0000b', 'x',
    ];
    const packets: Array<[string, (raw: unknown) => unknown, Rec, Rec]> = [];

    const invite: Rec = {
      _t: 'calendar_invite', eventId: 'ev-1', title: 'Zahnarzt', date: D, startTime: '09:30', duration: 'custom',
      customDurationMinutes: 45, organizerDeviceId: 'org-dev', organizerName: 'Ola', rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2026-10-12'],
    };
    const inviteFields: Rec = {
      eventId: ['ev-2', rep('e', 200), '😀'], organizerDeviceId: ['o2'], date: ['2024-02-29', '2026-02-29', '0050-01-01'], startTime: ['00:00', '24:00'],
      duration: ['15min', '30min', '1h', '2h', 'allday', '3h'], blocked: [true, 'true', 0, 1], viewer: [true, false, 'true', 1],
      title: [rep('t', 300), rep('t', 301), 'a' + rep('😀', 200), '  '], note: ['n', rep('n', 2001), ''], address: ['Hauptstr. 5', rep('a', 301)],
      organizerName: [rep('o', 201), 'Ölа'], splitFrom: ['ev-0', rep('s', 201), 'a\nb'], rrule: ['FREQ=DAILY', rep('A', 501)],
      exdates: [['2026-10-12'], Array.from({ length: 401 }, () => D)], skipDays: [['2026-10-06']], endDate: ['2026-10-07', shift(D, 62), shift(D, 3660)],
      spanMode: ['continuous', 'x'], customDurationMinutes: [10080, 10081], _ob: ['ob-1'], _t: ['calendar_proposal'], extra: ['x'],
    };
    packets.push(['invite', (r) => G.parseCalendarInvite(r), invite, inviteFields]);
    packets.push(['invite', (r) => G.parseCalendarInvite(r), { ...invite, blocked: true, note: 'secret', address: 'there', title: 'hidden' }, {
      blocked: [false], title: [5, null], note: [5], splitFrom: ['ev-0'], viewer: [true],
    }]);
    packets.push(['invite', (r) => G.parseCalendarInvite(r), { eventId: 'e', date: D, startTime: '10:00', duration: '1h', organizerDeviceId: 'o' }, {
      rrule: [''], exdates: [[]], skipDays: [[]], endDate: [D, ''], spanMode: [null], customDurationMinutes: [null, 0], title: [undefined], organizerName: [undefined],
    }]);

    const proposal: Rec = {
      _t: 'calendar_proposal', proposalId: 'p-1', childDeviceId: 'kid', childName: 'Kim', title: 'Kino', date: D, startTime: '15:00', duration: '2h',
    };
    packets.push(['proposal', (r) => G.parseCalendarProposal(r), proposal, {
      proposalId: ['p-2', rep('p', 201)], childDeviceId: ['k2'], childName: [rep('c', 201)], title: ['', rep('t', 301), 'a' + rep('😀', 200)], date: ['2026-02-30'],
      startTime: ['9:00'], duration: ['custom', 'allday', '4h'], customDurationMinutes: [90, 0, 10081], note: ['bitte', rep('n', 2001)],
      rrule: ['FREQ=DAILY'], endDate: ['2026-10-07'],
    }]);

    const response: Rec = { _t: 'calendar_proposal_response', proposalId: 'p-1', parentDeviceId: 'mum', parentName: 'Mama', approved: true };
    packets.push(['proposalResponse', (r) => G.parseCalendarProposalResponse(r), response, {
      proposalId: ['p-2'], parentDeviceId: [rep('m', 201)], parentName: [rep('m', 201)], approved: [false, 'true', 1, 0], declineNote: ['nein', rep('d', 2001), ''],
      eventId: ['ev-9', '', rep('e', 201)],
    }]);

    const alt: Rec = {
      _t: 'event_alternative_proposal', eventId: 'ev-1', proposalId: 'a-1', fromDeviceId: 'bob', fromName: 'Bob', kind: 'counter',
      counterDate: '2026-10-06', counterStartTime: '10:00',
    };
    packets.push(['alternative', (r) => G.parseEventAlternativeProposal(r), alt, {
      eventId: [rep('e', 201)], proposalId: ['a-2'], fromDeviceId: ['b2'], fromName: [rep('b', 201)], kind: ['decline', 'accept', 'COUNTER'],
      counterDate: ['2026-02-30'], counterStartTime: ['25:00'], counterDurationMinutes: [60, 0, 10081, 2.5], occurrenceDate: ['2026-10-12', '2026-13-12'],
      note: ['lieber später', rep('n', 2001)],
    }]);
    packets.push(['alternative', (r) => G.parseEventAlternativeProposal(r), { eventId: 'ev-1', proposalId: 'a-1', fromDeviceId: 'bob', kind: 'decline' }, {
      counterDate: ['2026-10-06', null, ''], counterStartTime: ['10:00', null], occurrenceDate: ['2026-10-12'], note: ['nein'], fromName: [undefined],
    }]);

    const own: Rec = { eventId: 'ev-7', title: 'Sport', date: D, startTime: '18:00', duration: '1h', myStatus: 'accepted' };
    packets.push(['resyncOwn', (r) => G.parseResyncOwnEvent(r), own, {
      eventId: ['ev-8', rep('e', 201)], title: [rep('t', 301), ''], date: ['2026-02-30'], startTime: ['18:60'], duration: ['allday', '90min'],
      note: ['n', rep('n', 2001)], address: ['a', rep('a', 301)], myStatus: ['declined', 'maybe', 'weird', { x: 1 }, ['accepted'], 7],
      rrule: ['FREQ=MONTHLY', 'x y'], exdates: [['2026-11-05']], skipDays: [['2026-10-06']], endDate: ['2026-10-06', shift(D, 3660)],
      spanMode: ['daily'], customDurationMinutes: [30, -1],
    }]);
    packets.push(['resyncOwn', (r) => G.parseResyncOwnEvent(r), { eventId: 'e', date: D, startTime: '08:00', duration: '15min' }, {
      myStatus: [undefined, null, { status: 'accepted', '\u0000u': 1 }, { '\u0000u': 1 }], title: [null],
    }]);

    for (const [name, call, base, fields] of packets) {
      const one = (raw: unknown) => q(name, { raw: foreign(raw, 3) }, () => call(raw));
      one(base);
      for (const [k, extra] of Object.entries(fields)) {
        // A resync record hands its myStatus back whole — no nest beyond the
        // core test's parse depth there.
        for (const v of [...odd, ...(extra as unknown[])]) if (!(k === 'myStatus' && (v === odd[13] || v === odd[14]))) one({ ...base, [k]: v });
        const without = { ...base };
        delete without[k];
        one(without);
      }
    }
    // Whole packets that are no packets.
    for (const name of ['invite', 'proposal', 'proposalResponse', 'alternative', 'resyncOwn'] as const) {
      const call = packets.find((p) => p[0] === name)![1];
      for (const raw of [
        undefined, null, 0, 'x', true, [], [invite], {}, { '\u0000u': 1 }, { '\u0000n': 'NaN' }, NaN, deep(700), deepObj(700),
        JSON.parse('{"__proto__":{"eventId":"ev-1","date":"2026-10-05","startTime":"09:30","duration":"1h","organizerDeviceId":"o"}}'),
      ]) {
        q(name, { raw: foreign(raw, 3) }, () => call(raw));
      }
    }
    // Prototype names and border-mark look-alikes as members of good packets.
    const protoInvite = JSON.parse(`{"__proto__":{"blocked":true},"constructor":"x","eventId":"ev-p","date":"${D}","startTime":"09:30","duration":"1h","organizerDeviceId":"o","organizerName":"O","title":"T","\\u0000u":1,"\\u0000\\u0000n":"5","toString":7,"hasOwnProperty":null}`);
    q('invite', { raw: foreign(protoInvite, 3) }, () => G.parseCalendarInvite(protoInvite));
    const protoOwn = JSON.parse(`{"eventId":"e","date":"${D}","startTime":"08:00","duration":"15min","myStatus":{"__proto__":{"a":1},"\\u0000u":1,"b":[1,{"c":2}]}}`);
    q('resyncOwn', { raw: foreign(protoOwn, 3) }, () => G.parseResyncOwnEvent(protoOwn));

    return {
      note: 'Card 5 wire guard (4023): each case is the adapter call (question q, argument text a with day-core.ts marks; a foreign value crosses with keys that start with U+0000 escaped by one more and containers below the depth the rules read emptied) and the web answer ret ({"throws":"TypeError"}). A resync record\'s myStatus place is filled by the adapter with the sender\'s own value.',
      sources: ['src/app/lib/day-wire-guard.ts', 'src/app/lib/day-core.ts'],
      cases,
    };
  } finally {
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.cases.length < 900) problems.push('day-wire: fewer cases than written');
  const qs = new Set(doc.cases.map((c) => c.q));
  for (const name of ['isYmd', 'isHm', 'isWireId', 'isWireDuration', 'nameCapped', 'spanDayCount', 'spanWithin', 'recurrence', 'invite', 'proposal', 'proposalResponse', 'alternative', 'resyncOwn']) {
    if (!qs.has(name)) problems.push(`day-wire: no ${name} case`);
    if (['invite', 'proposal', 'proposalResponse', 'alternative', 'resyncOwn', 'recurrence'].includes(name)) {
      if (!doc.cases.some((c) => c.q === name && c.ret === '{"v":null}')) problems.push(`day-wire: ${name} never refuses`);
      if (!doc.cases.some((c) => c.q === name && c.ret.startsWith('{"v":{'))) problems.push(`day-wire: ${name} never accepts`);
    }
  }
  return problems;
}
