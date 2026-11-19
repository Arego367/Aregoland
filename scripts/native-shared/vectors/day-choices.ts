/**
 * Day choices vectors (N2 follow-up 4460b; card 5 5.4 and 5.6, card 0
 * 0.1.42): the small rules of three web files, written by the web app's own
 * code —
 *
 *   * `duration-presets.ts`: which durations are valid (1 to 1440 minutes),
 *     the built-in ones, the person's own list as stored (only valid ones,
 *     sorted), both together without doubles, whether one is taken already
 *     (the Settings tab's add button), adding one (invalid, built-in
 *     and known ones pass silently) and removing one, and the three ways a
 *     duration is written („1 Std 30 Min", „01:30", the words);
 *   * `event-colors.ts`: the person's own colour row (palette tones and
 *     `#RRGGBB`, no doubles, at most 64, never empty), as stored (`null`:
 *     never changed here), saved, and received from the own devices' pot
 *     (written only when it changes);
 *   * `calendar-invite-gate.ts`: the consent decision for an incoming
 *     calendar invitation — a split piece's series looked up only for a new
 *     invitation, a blocked one's title blank, the guardian asked only for a
 *     dropped invitation that is not blocked. The three functions it asks
 *     (`seriesInvitationOf`, `gateIncomingShare`, `childInviteGoesToGuardian`)
 *     are stood in by `day-choices-gate.ts`: the step gives their answers,
 *     `calls` records what they were asked, in order.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text in the day border's form (`day-core.ts`: `undefined`
 * and non-finite numbers marked; absent = `undefined`), its answer `ret` (JSON text,
 * or the error it threw), the events it fired and the store after it. Since
 * 4460b these files are adapters over the core, so writing this file runs
 * the core — the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_day_choices.rs`).
 */
import { register } from 'node:module';
import { type Scenario, type Step, play, problemsOf, text, withRig } from './people';
import { dayText, dayValue } from '../../../src/app/lib/day-core';

const DUR_KEY = 'aregoland_calendar_duration_presets';
const ROW_KEY = 'aregoland_calendar_color_row';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = dayText(v);
  return out;
};
/** A raw store text (`null`: the key absent). */
const put = (key: string, raw: string | null): Step => ({ op: 'put', key, raw });

const NUMS: unknown[] = [0, -0, 1, 0.5, 1.5, 14, 15, 29.999, 30, 45, 60, 61, 89, 90, 119, 120, 121, 125, 600, 1439, 1439.5, 1440, 1441, -1, -60, -61, 1e21, -1e21, 2 ** 53, NaN, Infinity, -Infinity];
const ODD: unknown[] = [undefined, null, true, false, '', '30', ' 30 ', '0x1e', [], [30], {}, { valueOf: 1 }];

const DUR_VALID: Scenario = {
  name: 'durations: what is valid, the built-in ones',
  steps: [...[...NUMS, ...ODD].map((mins) => step('valid', { mins })), step('builtins'), ...[...NUMS, ...ODD].map((mins) => step('builtin', { mins }))],
};

const RAWS: (string | null)[] = [
  null, '', '[]', '[90]', '[90, 20, 90, 15]', '[1440, 1, 0, 1441, -5, 2.5, "30", null, true, [60], {"a":1}]', '[1e400, -1e400]',
  '{"0":90,"length":1}', '"90"', '90', 'null', 'true', '[', 'x', ' [ 75 ] ', '[75]garbage', '[ 300, 200, 100, 3, 1e2 ]', '[-0, 0.0001]',
];

const DUR_STORE: Scenario = {
  name: 'durations: the stored list',
  steps: RAWS.flatMap((raw) => [put(DUR_KEY, raw), step('user'), step('all'), ...[90, 30, 75, 2.5, 1440, 0, '90', NaN].map((mins) => step('taken', { mins }))]),
};

const DUR_EDIT: Scenario = {
  name: 'durations: add and remove',
  steps: [
    step('add', { mins: 90 }), step('add', { mins: 20 }), step('add', { mins: 90 }), step('add', { mins: 30 }), step('add', { mins: 0 }),
    step('add', { mins: 1441 }), step('add', { mins: NaN }), step('add', { mins: 1.5 }), step('add', { mins: 1440 }), step('add', { mins: '50' }),
    step('add', { mins: null }), step('add', {}), step('user'), step('all'),
    step('remove', { mins: 20 }), step('remove', { mins: 30 }), step('remove', { mins: 999 }), step('remove', { mins: '90' }), step('remove', { mins: NaN }),
    step('remove', {}), step('user'), step('all'),
    put(DUR_KEY, '[200, "x", 100, 100]'), step('add', { mins: 150 }), step('remove', { mins: 100 }),
    put(DUR_KEY, 'broken'), step('add', { mins: 75 }), put(DUR_KEY, 'broken'), step('remove', { mins: 75 }),
    put(DUR_KEY, '{"a":5}'), step('add', { mins: 75 }), step('all'),
    { op: 'full', on: true }, step('add', { mins: 80 }), step('remove', { mins: 75 }), { op: 'full', on: false }, step('user'),
  ],
};

const LABEL_MINS: unknown[] = [...NUMS, null, '90', undefined, true];
const DUR_LABEL: Scenario = {
  name: 'durations: written out',
  steps: [
    ...LABEL_MINS.map((mins) => step('label', { mins, h: 'Std', m: 'Min' })),
    step('label', { mins: 90, h: '', m: '' }), step('label', { mins: 90, h: 'h\ud800', m: '😀' }), step('label', { mins: 90 }), step('label', { mins: 61, h: null, m: 5 }),
    ...LABEL_MINS.map((mins) => step('clock', { mins })),
    ...LABEL_MINS.map((mins) => step('words', { mins })),
  ],
};

const TONES = ['amber', 'green', 'teal', 'cyan', 'blue', 'indigo', 'violet', 'pink'];
const ROWS: unknown[] = [
  undefined, null, 5, 'blue', {}, { 0: 'blue', length: 1 }, [], ['blue'], ['blue', 'blue', 'BLUE', 'Blue'], ['#abc', '#AABBCC', 'aabbcc', ' #aabbcc ', '#aabbc'],
  ['#12345g', '#1234567', '#', '', '##abc', 'abc', '\t#fff\n', ' #fff ', '﻿#fff', ' #fff', '#fff　', '᠎#fff'],
  ['red', 'gray', 'from-blue-600 to-cyan-500', 'toString', '__proto__', 'constructor', 'amber ', ' amber'],
  [null, 5, true, ['blue'], { tone: 'blue' }, 'green'], ['\ud800', '#\ud800bc', '#ＡＢＣ', '#٠٠٠'],
  [...TONES], [...TONES].reverse(), Array.from({ length: 80 }, (_, i) => `#${(i * 4099).toString(16).padStart(6, '0').slice(-6)}`),
  [...Array.from({ length: 63 }, (_, i) => `#${(i + 1).toString(16).padStart(6, '0')}`), '#000001', 'blue', 'green'],
  [...Array.from({ length: 64 }, () => 'teal'), 'pink'],
];

const ROW_CLEAN: Scenario = {
  name: 'colour row: cleaned',
  steps: ROWS.map((raw) => step('clean', { raw })),
};

const ROW_RAWS: (string | null)[] = [null, '', '[]', '["blue","#fff"]', '"blue"', 'null', '5', '{', '["#ABC","#abc"]', ' ["pink"] ', '[1,2]', '{"0":"blue"}'];
const ROW_STORE: Scenario = {
  name: 'colour row: as stored',
  steps: ROW_RAWS.flatMap((raw) => [put(ROW_KEY, raw), step('stored'), step('load')]),
};

const ROW_SAVE: Scenario = {
  name: 'colour row: saved and received',
  steps: [
    step('save', { row: ['blue', '#abc', 'blue'] }), step('stored'), step('save', { row: [] }), step('stored'), step('save', { row: 'x' }),
    step('save', { row: ['#fff', 'bogus'] }),
    step('apply', { value: ['#fff'] }), step('apply', { value: ['#FFFFFF'] }), step('apply', { value: ['#fff', 'nope'] }),
    step('apply', { value: ['green'] }), step('apply', { value: 'green' }), step('apply', { value: null }), step('apply', {}), step('apply', { value: {} }),
    step('apply', { value: [] }), step('stored'), step('apply', { value: [...TONES] }), step('apply', { value: [] }),
    put(ROW_KEY, null), step('apply', { value: [...TONES] }), step('stored'), put(ROW_KEY, null), step('apply', { value: [] }),
    put(ROW_KEY, 'broken'), step('apply', { value: [...TONES] }), put(ROW_KEY, '"x"'), step('apply', { value: [...TONES] }),
    put(ROW_KEY, '[5]'), step('apply', { value: [...TONES] }), put(ROW_KEY, '[5]'), step('apply', { value: ['pink'] }),
    { op: 'full', on: true }, step('save', { row: ['pink'] }), step('apply', { value: ['cyan'] }), { op: 'full', on: false }, step('stored'),
  ],
};

const INVITE = { eventId: 'ev-1', organizerDeviceId: 'a1a1a1a1a1a1', title: 'Elternabend', startTime: '19:00' };
const EXISTING = { eventId: 'ev-1', organizerDeviceId: 'a1a1a1a1a1a1', title: 'Alt', rsvp: 'pending' };
const RECORD = { id: 'invite-ev-1', title: 'Elternabend', note: undefined, date: '2026-11-09' };
const SERIES = { eventId: 'ser-1', rsvp: 'accepted', organizerDeviceId: 'a1a1a1a1a1a1' };
const gate = (o: Record<string, unknown>): Step => step('gate', { invite: INVITE, peerId: 'peer-1', record: RECORD, gate: 'accepted', guardian: true, ...o });

const GATE: Scenario = {
  name: 'the calendar invite gate',
  steps: [
    ...['accepted', 'held', 'dropped', 'asked', '', null, undefined, 5].flatMap((g) => [
      gate({ gate: g }), gate({ gate: g, guardian: false }), gate({ gate: g, invite: { ...INVITE, blocked: true } }),
      gate({ gate: g, invite: { ...INVITE, splitFrom: 'ser-1' }, series: SERIES }), gate({ gate: g, existing: EXISTING, series: SERIES }),
    ]),
    gate({ gate: 'dropped', guardian: 1 }), gate({ gate: 'dropped', guardian: 0 }), gate({ gate: 'dropped', guardian: 'x' }), gate({ gate: 'dropped', guardian: null }),
    gate({ gate: 'dropped', guardian: undefined }),
    gate({ invite: { ...INVITE, blocked: 1 } }), gate({ invite: { ...INVITE, blocked: 0 } }), gate({ invite: { ...INVITE, blocked: '' } }),
    gate({ invite: { ...INVITE, blocked: 'no' }, gate: 'dropped' }), gate({ invite: { ...INVITE, blocked: false }, gate: 'dropped' }),
    gate({ invite: { ...INVITE, blocked: null }, gate: 'dropped' }), gate({ invite: { ...INVITE, blocked: [] }, gate: 'dropped' }),
    gate({ invite: { ...INVITE, title: undefined } }), gate({ invite: { ...INVITE, title: 5 } }), gate({ invite: { ...INVITE, title: '\ud800' } }),
    gate({ invite: { ...INVITE, title: { a: 1 } }, gate: 'held' }), gate({ invite: { ...INVITE, title: undefined, blocked: true } }),
    gate({ invite: { eventId: 5, organizerDeviceId: null, title: 'x' }, gate: 'dropped' }), gate({ invite: { title: 'x' }, gate: 'dropped' }),
    gate({ invite: { ...INVITE, splitFrom: '' }, series: undefined }), gate({ invite: { ...INVITE, splitFrom: 5 }, series: 0 }),
    gate({ series: '' }), gate({ series: 'x' }), gate({ series: [] }), gate({ series: 0, gate: 'dropped' }), gate({ series: null }),
    gate({ existing: null, series: SERIES }), gate({ existing: 0, series: SERIES }), gate({ existing: '', series: SERIES }), gate({ existing: 'x', series: SERIES }),
    gate({ existing: {}, series: SERIES }), gate({ existing: [], series: SERIES }),
    gate({ peerId: null }), gate({ peerId: undefined }), gate({ peerId: '' }), gate({ peerId: 5 }),
    gate({ record: undefined }), gate({ record: null }), gate({ record: 'x' }), gate({ record: { a: [1, { b: undefined }] } }),
    gate({ invite: { ...INVITE, blocked: true, splitFrom: 'ser-1' }, series: SERIES, gate: 'dropped' }),
    gate({ invite: { ...INVITE, title: 'T', blocked: undefined, extra: 'kept?' } }),
  ],
};

export const SCENARIOS = [DUR_VALID, DUR_STORE, DUR_EDIT, DUR_LABEL, ROW_CLEAN, ROW_STORE, ROW_SAVE, GATE];

const val = (t: unknown): unknown => (t === undefined ? undefined : dayValue(JSON.parse(t as string)));

let hooked = false;
function hookGate() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./day-choices-gate.ts', import.meta.url).href;
  // tsx may hand the alias on as written or already as a path: any import of
  // the two modules goes to the stand-in.
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)(share-consent|calendar-invitations)(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

async function rigOps() {
  // Since 4460b the files ask card 5 in the cards module: it stands first.
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const D = await import('../../../src/app/lib/duration-presets');
  const C = await import('../../../src/app/lib/event-colors');
  const G = await import('../../../src/app/lib/calendar-invite-gate');
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const v = (k: string) => val(a[k]) as never;
    switch (st.op) {
      case 'put':
        if (a.raw === null) localStorage.removeItem(a.key as string);
        else localStorage.setItem(a.key as string, a.raw as string);
        return { ret: null };
      case 'valid': return { ret: text(D.isValidDurationMinutes(v('mins'))) };
      // Before 4460b the built-in list was a constant and the two questions
      // below the Settings tab's own expressions (`CalendarSettingsTab.tsx`).
      case 'builtins': return { ret: text('builtinDurationMinutes' in D ? D.builtinDurationMinutes() : (D as unknown as { BUILTIN_DURATION_MINUTES: number[] }).BUILTIN_DURATION_MINUTES) };
      case 'builtin': {
        const m = v('mins') as number;
        return { ret: text('isBuiltinDuration' in D ? D.isBuiltinDuration(m) : (D as unknown as { BUILTIN_DURATION_MINUTES: number[] }).BUILTIN_DURATION_MINUTES.includes(m)) };
      }
      case 'taken': {
        const m = v('mins') as number;
        if ('isDurationTaken' in D) return { ret: text(D.isDurationTaken(m)) };
        const H = D as unknown as { BUILTIN_DURATION_MINUTES: number[] };
        return { ret: text(D.isValidDurationMinutes(m) && (H.BUILTIN_DURATION_MINUTES.includes(m) || D.loadUserDurationPresets().includes(m))) };
      }
      case 'user': return { ret: text(D.loadUserDurationPresets()) };
      case 'all': return { ret: text(D.loadDurationPresets()) };
      case 'add': return { ret: text(D.addDurationPreset(v('mins'))) };
      case 'remove': return { ret: text(D.removeDurationPreset(v('mins'))) };
      case 'label': return { ret: text(D.formatDurationMinutes(v('mins'), v('h'), v('m'))) };
      case 'clock': return { ret: text(D.formatDurationClock(v('mins'))) };
      case 'words': return { ret: text(D.formatDurationWords(v('mins'), (n) => `H(${n})`, (n) => `M(${n})`)) };
      case 'clean': return { ret: text(C.cleanColorRow(v('raw'))) };
      case 'stored': return { ret: text(C.readColorRowSetting()) };
      case 'load': return { ret: text(C.loadColorRow()) };
      case 'save': return { ret: text(C.saveColorRow(v('row'))) };
      case 'apply': return { ret: text(C.internalApplyColorRow(v('value'))) };
      case 'gate': {
        const rig = { calls: [] as unknown[], series: val(a.series), gate: val(a.gate), guardian: val(a.guardian) };
        (globalThis as { __dayGate?: unknown }).__dayGate = rig;
        try {
          const r = G.decideCalendarInviteGate({ invite: v('invite'), peerId: v('peerId'), existingInvite: v('existing'), inviteRecord: v('record') });
          return { ret: text({ gate: r.gate === undefined ? '(undefined)' : r.gate, seriesInvite: r.seriesInvite === undefined ? '(undefined)' : r.seriesInvite, toGuardian: r.toGuardian === undefined ? '(undefined)' : r.toGuardian }), extra: { calls: rig.calls } };
        } finally {
          delete (globalThis as { __dayGate?: unknown }).__dayGate;
        }
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  hookGate();
  return withRig('day-choices-4460b', [DUR_KEY, ROW_KEY], async (rig) => {
    const op = await rigOps();
    const full = async (st: Step) => {
      if (st.op !== 'full') return false;
      rig.setFull(st.on === true);
      return true;
    };
    const played = await play(rig, SCENARIOS, full, op);
    return {
      note: 'Card 5 day choices (4460b): every step is one web function of duration-presets.ts, event-colors.ts or calendar-invite-gate.ts with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events it fired and the two store keys after it (put: a raw store text laid by the writer; full: the store refuses writes). gate: the three asked functions stood in (series/gate/guardian = their answers; calls = what they were asked, an argument undefined written "(undefined)").',
      sources: ['src/app/lib/duration-presets.ts', 'src/app/lib/event-colors.ts', 'src/app/lib/calendar-invite-gate.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'day-choices', [
    ['no own duration was stored', (s) => s.op === 'add' && (s as { after?: { store?: Record<string, string | null> } }).after?.store?.[DUR_KEY] === '[20,90]'],
    ['no colour row was cleaned of doubles', (s) => s.op === 'clean' && s.ret === '["blue"]'],
    ['no gate asked the guardian', (s) => s.op === 'gate' && JSON.stringify((s as { calls?: unknown }).calls).includes('"guardian"')],
  ]);
}
