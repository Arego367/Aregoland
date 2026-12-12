/**
 * Notification vectors (N2, 3642bh; card 0, part `notif`): the notification
 * rules and quiet hours as the app keeps and decides them, written by the web
 * app's own functions —
 *
 *   * the notification switches `aregoland_notifications` (defaults, the child
 *     account's push default, JavaScript's spread over whatever is stored),
 *   * what a notification shows `aregoland_notif_content` (the caller name only
 *     on an explicit yes, the old two-switch form, the FSK-18 opt-in and the
 *     effective chat preview),
 *   * the quiet hours, own and guardian-set (`aregoland_quiet_hours`,
 *     `aregoland_quiet_hours_guardian`; none from FSK 12), the armed windows
 *     and whether quiet hours are on at a set of local times,
 *   * the foreground gate `decideNotif` over the switches and the quiet mode,
 *   * a window table (`isWindowActive`),
 *   * a store that refuses writes: since 3642bt (card 0.134.4) a refused save
 *     of any of the four records counts from the shelf — an 18 account's
 *     preview raise, a lowering, the guardian's quiet hours set or lifted;
 *     the age level beside them stays read past the shelf.
 *
 * After each step: the committed texts and the shelf's view of every key, and
 * every reader's answer — objects as their `JSON.stringify` text, because the
 * member order is what a later save writes. The clock is set per step (`now`);
 * local times are given as calendar dates and recorded as the weekday and the
 * minute of the day the Date gives, so the file does not depend on the zone.
 * Since 3642bh these functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from before
 * the switch, which the core must keep (`core/tests/vectors_notif.rs`), with
 * one change made on purpose after it: the refused-save rule above (3642bt).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEYS = ['aregoland_notifications', 'aregoland_notif_content', 'aregoland_quiet_hours', 'aregoland_quiet_hours_guardian'] as const;
/** Every key a scenario touches (cleared between scenarios, shelf included). */
const ALL_KEYS = [...KEYS, 'aregoland_fsk', 'aregoland_identity', 'aregoland_calendar_time_blocks'];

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

/** Local times the quiet-hours readers are asked at: [year, month0, day, hour, minute]. */
const TIMES: [number, number, number, number, number][] = [
  [2026, 9, 19, 6, 59], // Monday
  [2026, 9, 19, 7, 0],
  [2026, 9, 19, 8, 0],
  [2026, 9, 19, 12, 59],
  [2026, 9, 19, 13, 0],
  [2026, 9, 19, 21, 59],
  [2026, 9, 19, 22, 0],
  [2026, 9, 19, 23, 59],
  [2026, 9, 20, 0, 30], // Tuesday
  [2026, 9, 20, 6, 59],
  [2026, 9, 20, 7, 0],
  [2026, 9, 24, 13, 0], // Saturday
  [2026, 9, 25, 23, 0], // Sunday
  [2026, 9, 26, 0, 0], // Monday
];

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const SCHOOL = { id: 'w1', label: 'Schule', start: '08:00', end: '13:00', days: [0, 1, 2, 3, 4] };
const SLEEP_MON = { id: 'w2', label: 'Schlaf', start: '22:00', end: '07:00', days: [0] };
const SLEEP_SUN = { id: 'w3', label: '', start: '22:00', end: '07:00', days: [6] };

/** Windows as callers build them, for the window table (`isWindowActive`). */
const WINDOWS: unknown[] = [
  SCHOOL,
  SLEEP_MON,
  SLEEP_SUN,
  { id: 'e', label: '', start: '08:00', end: '13:00', days: [] },
  { id: 'eq', label: '', start: '10:00', end: '10:00', days: ALL_DAYS },
  { id: 'h', label: '', start: '7', end: '9:30', days: ALL_DAYS },
  { id: 'all', label: '', start: '', end: '24:00', days: ALL_DAYS },
  { id: 'ws', label: '', start: ' 8:5', end: '08:05x', days: ALL_DAYS },
  { id: 'neg', label: '', start: '-1:00', end: '1:00', days: ALL_DAYS },
  { id: 'nan', label: '', start: 'a:b', end: '12:00', days: ALL_DAYS },
  { id: 'mixed', label: '', start: '00:00', end: '23:59', days: [0, '1', 2.5, 7, -0] },
  { id: 'nodays', label: '', start: '00:00', end: '23:59' },
  { id: 'over', label: '', start: '23:00', end: '22:59', days: [6] },
  { id: 'big', label: '', start: '25:61', end: '30:00', days: ALL_DAYS },
];

const QUIET_RAW =
  '{"enabled":1,"windows":[null,5,"x",[1],{"id":7,"label":3,"start":8,"days":[0,1.5,"2",-0,6,7]},{"id":null},' +
  '{"id":{"a":1},"label":"L","start":"22:00","end":"07:00","days":[0,1,2,3,4,5,6]},{"id":[1,2],"label":"Z","start":"12:00","end":"12:30","days":[5]},' +
  '{"id":true,"start":"23:00","end":"01:00","days":[1]},{"id":1.5e3}]}';

/** A time block that sets the quiet mode all day (block DND, card 5) — the gate's other input. */
const block = (mode: string) => JSON.stringify([{
  id: 'b1', name: 'Block', startTime: '00:00', endTime: '23:59', daysOfWeek: ALL_DAYS, priority: 0,
  doNotDisturb: { enabled: true, notificationMode: mode, allowedContacts: ['friend'] },
}]);

const CATEGORIES = ['messages', 'calls', 'contact', 'calendar', 'task', 'list', 'files', 'moments', 'family', 'spaces', 'reminders', 'push', 'bogus'];

const gateRound = (now: number): Op[] => [
  ...CATEGORIES.map((category) => ({ op: 'gate', now, category, chatId: 'someone' })),
  { op: 'gate', now, category: 'messages', chatId: 'friend' },
  { op: 'gate', now, category: 'messages', senderDeviceId: 'friend' },
  { op: 'gate', now, category: 'messages' },
  { op: 'gate', now, category: 'messages', chatId: 'someone', muted: true },
  { op: 'gate', now, category: 'calls', chatId: 'someone', muted: true },
];

/**
 * The zone the file is written in (3722c): the gate scenario's clock and the
 * quiet-hours readers work in local wall time, so a build server on UTC wrote
 * other instants than a seat in Berlin. Pinned, as `diag.ts` pins it.
 */
const ZONE = 'Europe/Berlin';

// 2026-10-19 (Monday), 10:00 and 23:00 in Berlin (CEST, UTC+2) — the clock of
// the gate scenario, as instants so the module does not read the zone at load.
const MON_10 = Date.UTC(2026, 9, 19, 8, 0);
const MON_23 = Date.UTC(2026, 9, 19, 21, 0);

const SCENARIOS: Scenario[] = [
  {
    name: 'switches-defaults-and-spread',
    steps: [
      { op: 'look', now: T0 },
      { op: 'raw', now: T0, key: 'aregoland_identity', value: '{"is_child":true}' },
      { op: 'raw', now: T0, key: 'aregoland_identity', value: '{"accountType":"child"}' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '{"push":true}' },
      { op: 'raw', now: T0, key: 'aregoland_identity', value: '{"is_child":false}' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '{"push":0,"messages":false,"extra":{"b":1,"a":[2,{"d":1,"c":2}]},"7":1,"x":1.50,"y":1e2,"z":-0,"u":"\\u00e4\\u2028"}' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '"ab"' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '[true,null]' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: 'null' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '5' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: 'true' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: 'kaputt' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '{}' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '{"push":false,"push":true,"sounds":null}' },
      { op: 'raw', now: T0, key: 'aregoland_identity', value: '{"is_child":true}' },
      { op: 'raw', now: T0, key: 'aregoland_notifications', value: '{"__proto__":{"push":false},"calls":"no"}' },
    ],
  },
  {
    name: 'switches-save',
    steps: [
      { op: 'saveSettings', now: T0, record: '{"push":true,"messages":false,"calls":true,"sounds":true,"contact":true,"calendar":true,"task":true,"list":true,"files":true,"moments":true,"family":true,"spaces":true,"reminders":true,"reminderTitle":false,"taskNudges":true,"widgetTitles":false,"requestActions":false}' },
      { op: 'saveSettings', now: T0 + MIN, record: '{"push":false}' },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_identity', value: '{"is_child":true}' },
      { op: 'saveSettings', now: T0 + 3 * MIN, record: '{"2":0,"zz":1,"push":true}' },
    ],
  },
  {
    // 6242 (Aras on 6232j): below FSK 18 a reminder names nothing by default;
    // a stored choice wins; an incidental save of another switch freezes
    // nothing; the 6176 mark counts only on an OFF.
    name: 'reminder-title-by-age',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_fsk', value: '{"level":16,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'look', now: T0 },
      { op: 'saveSettings', now: T0 + MIN, record: '{"push":true,"reminderTitle":true,"reminderTitleChosen":false}' },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_fsk', value: '{"level":18,"verified":true,"verifiedAt":null,"method":"eudi"}' },
      { op: 'saveSettings', now: T0 + 3 * MIN, record: '{"push":true,"reminderTitle":false,"reminderTitleChosen":true}' },
      { op: 'raw', now: T0 + 4 * MIN, key: 'aregoland_fsk', value: '{"level":16,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'saveSettings', now: T0 + 5 * MIN, record: '{"push":true,"reminderTitle":true,"reminderTitleChosen":true}' },
      { op: 'raw', now: T0 + 6 * MIN, key: 'aregoland_notifications', value: '{"push":true,"reminderTitle":true,"reminderTitleKept":true}' },
      { op: 'raw', now: T0 + 7 * MIN, key: 'aregoland_notifications', value: '{"push":true,"reminderTitle":false,"reminderTitleKept":true}' },
      { op: 'raw', now: T0 + 8 * MIN, key: 'aregoland_fsk', value: '{"level":18,"verified":true,"verifiedAt":null,"method":"eudi"}' },
      { op: 'raw', now: T0 + 9 * MIN, key: 'aregoland_notifications', value: '{"push":true,"reminderTitle":false}' },
      { op: 'raw', now: T0 + 10 * MIN, key: 'aregoland_fsk', value: null },
      { op: 'raw', now: T0 + 11 * MIN, key: 'aregoland_notifications', value: '{"push":true,"reminderTitle":true,"reminderTitleKept":true}' },
    ],
  },
  {
    name: 'content-and-preview-gate',
    steps: [
      { op: 'look', now: T0 },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"caller_name":true,"chat_preview":"full"}' },
      { op: 'raw', now: T0, key: 'aregoland_fsk', value: '{"level":18,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"caller_name":"true","chat_preview":"sender"}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"chat_preview":"bogus","chat_content":true}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"chat_sender":true}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"chat_content":true,"chat_sender":true}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '{"chat_content":1}' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: 'null' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '"x"' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: '[]' },
      { op: 'raw', now: T0, key: 'aregoland_notif_content', value: 'kaputt' },
      { op: 'saveContent', now: T0 + MIN, record: '{"caller_name":true,"chat_preview":"full"}' },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_fsk', value: '{"level":16,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland_fsk', value: '{"level":"18"}' },
      { op: 'raw', now: T0 + 4 * MIN, key: 'aregoland_fsk', value: 'kaputt' },
      { op: 'saveContent', now: T0 + 5 * MIN, record: '{"chat_preview":"sender","caller_name":false,"more":[1]}' },
    ],
  },
  {
    name: 'quiet-own-and-guardian',
    steps: [
      { op: 'look', now: T0 },
      { op: 'saveQuiet', now: T0, record: JSON.stringify({ enabled: true, windows: [SCHOOL, SLEEP_MON] }) },
      { op: 'saveQuiet', now: T0 + MIN, record: JSON.stringify({ enabled: false, windows: [SCHOOL] }) },
      { op: 'saveGuardianQuiet', now: T0 + 2 * MIN, record: JSON.stringify({ enabled: true, windows: [SLEEP_SUN] }) },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland_fsk', value: '{"level":6,"verified":true,"verifiedAt":null,"method":"parent"}' },
      { op: 'raw', now: T0 + 4 * MIN, key: 'aregoland_fsk', value: '{"level":12,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'raw', now: T0 + 5 * MIN, key: 'aregoland_fsk', value: null },
      { op: 'saveQuiet', now: T0 + 6 * MIN, record: JSON.stringify({ enabled: true, windows: [SLEEP_SUN, SCHOOL] }) },
      { op: 'raw', now: T0 + 7 * MIN, key: 'aregoland_quiet_hours', value: QUIET_RAW },
      { op: 'raw', now: T0 + 8 * MIN, key: 'aregoland_quiet_hours_guardian', value: '[]' },
      { op: 'raw', now: T0 + 9 * MIN, key: 'aregoland_quiet_hours_guardian', value: '{"enabled":true,"windows":"no"}' },
      { op: 'raw', now: T0 + 10 * MIN, key: 'aregoland_quiet_hours_guardian', value: 'null' },
      { op: 'raw', now: T0 + 11 * MIN, key: 'aregoland_quiet_hours_guardian', value: 'kaputt' },
      { op: 'raw', now: T0 + 12 * MIN, key: 'aregoland_quiet_hours', value: '{"enabled":"","windows":[{"start":"00:00","end":"23:59","days":[0,1,2,3,4,5,6]}]}' },
      { op: 'raw', now: T0 + 13 * MIN, key: 'aregoland_quiet_hours', value: '{"enabled":[],"windows":[{"start":"00:00","end":"23:59","days":[0,1,2,3,4,5,6]}]}' },
      { op: 'saveGuardianQuiet', now: T0 + 14 * MIN, record: '{"windows":[],"enabled":false,"x":1}' },
    ],
  },
  {
    name: 'a-store-that-refuses',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_fsk', value: '{"level":18,"verified":true,"verifiedAt":null,"method":"self"}' },
      { op: 'saveSettings', now: T0, record: '{"push":true,"messages":true}' },
      { op: 'saveContent', now: T0, record: '{"caller_name":false,"chat_preview":"none"}' },
      { op: 'saveQuiet', now: T0, record: JSON.stringify({ enabled: false, windows: [] }) },
      { op: 'full', now: T0 + MIN, on: true },
      { op: 'saveSettings', now: T0 + 2 * MIN, record: '{"push":false,"messages":false}' },
      { op: 'saveContent', now: T0 + 3 * MIN, record: '{"caller_name":true,"chat_preview":"full"}' },
      { op: 'saveQuiet', now: T0 + 4 * MIN, record: JSON.stringify({ enabled: true, windows: [SCHOOL] }) },
      { op: 'saveGuardianQuiet', now: T0 + 5 * MIN, record: JSON.stringify({ enabled: true, windows: [SLEEP_MON] }) },
      // A refused lowering counts as well: the caller name off, the preview none.
      { op: 'saveContent', now: T0 + 5 * MIN, record: '{"caller_name":false,"chat_preview":"sender"}' },
      { op: 'full', now: T0 + 6 * MIN, on: false },
      { op: 'saveSettings', now: T0 + 7 * MIN, record: '{"push":true,"messages":false}' },
    ],
  },
  {
    // The guardian's quiet hours under a refusing store (3642bt): set and
    // lifted from the guardian's channel, each counts from the shelf.
    name: 'a-store-that-refuses-the-guardian',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_fsk', value: '{"level":6,"verified":true,"verifiedAt":null,"method":"parent"}' },
      { op: 'full', now: T0 + MIN, on: true },
      { op: 'saveGuardianQuiet', now: T0 + 2 * MIN, record: JSON.stringify({ enabled: true, windows: [SCHOOL, SLEEP_MON] }) },
      { op: 'full', now: T0 + 3 * MIN, on: false },
      { op: 'saveGuardianQuiet', now: T0 + 4 * MIN, record: JSON.stringify({ enabled: true, windows: [SCHOOL] }) },
      { op: 'full', now: T0 + 5 * MIN, on: true },
      { op: 'saveGuardianQuiet', now: T0 + 6 * MIN, record: JSON.stringify({ enabled: false, windows: [] }) },
      { op: 'saveQuiet', now: T0 + 7 * MIN, record: JSON.stringify({ enabled: true, windows: [SLEEP_MON] }) },
    ],
  },
  {
    name: 'gate',
    steps: [
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_calendar_time_blocks', value: block('vibration') },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_calendar_time_blocks', value: block('normal') },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_calendar_time_blocks', value: block('laut') },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_calendar_time_blocks', value: block('silent') },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_calendar_time_blocks', value: block('vibration') },
      { op: 'saveSettings', now: MON_10, record: '{"push":true,"messages":false,"calls":true,"sounds":false,"files":0,"moments":null}' },
      ...gateRound(MON_10),
      { op: 'saveSettings', now: MON_10, record: '{"push":false,"calls":true}' },
      ...gateRound(MON_10),
      { op: 'saveSettings', now: MON_10, record: '{"calls":false}' },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_identity', value: '{"is_child":true}' },
      { op: 'raw', now: MON_10, key: 'aregoland_notifications', value: null },
      ...gateRound(MON_10),
      { op: 'raw', now: MON_10, key: 'aregoland_identity', value: null },
      { op: 'saveQuiet', now: MON_23, record: JSON.stringify({ enabled: true, windows: [SLEEP_MON] }) },
      ...gateRound(MON_23),
      ...gateRound(MON_10),
    ],
  },
];

export async function build() {
  const env = installEnv('notif-vectors-3642bh');
  const savedTz = process.env.TZ;
  process.env.TZ = ZONE;
  const restoreClock = installClock();
  const realSetItem = localStorage.setItem;
  let full = false;
  // A full store: every write throws, as a browser's quota does.
  localStorage.setItem = function setItem(this: Storage, k: string, v: string) {
    if (full) throw new DOMException('the store is full', 'QuotaExceededError');
    return realSetItem.call(this, k, v);
  };
  try {
    const settings = await import('../../../src/app/lib/notif-settings');
    const content = await import('../../../src/app/lib/notif-content');
    const gate = await import('../../../src/app/lib/notif-gate');
    const quiet = await import('../../../src/app/lib/quiet-hours');
    const lock = await import('../../../src/app/lib/child-lock');
    const blockDnd = await import('../../../src/app/lib/block-dnd');
    // 4025: a time block's do-not-disturb runs in the cards module; before it
    // stands there is none — the app reads it after the start, so does this.
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const store = await import('../../../src/app/lib/local-store');

    const times = TIMES.map(([y, mo, d, h, mi]) => {
      const date = new Date(y, mo, d, h, mi);
      return { date, day: date.getDay(), minute: date.getHours() * 60 + date.getMinutes() };
    });

    const reset = () => {
      full = false;
      for (const k of ALL_KEYS) store.dropLocal(k);
      localStorage.clear();
      lock.resetServerAccountState();
    };

    const scenarios = [];
    for (const sc of SCENARIOS) {
      reset();
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        let ret: unknown = null;
        let dnd: unknown;
        switch (step.op) {
          case 'look': break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else realSetItem.call(localStorage, step.key as string, step.value as string);
            break;
          case 'full': full = step.on as boolean; break;
          // Records as text: the file sorts object members, the store keeps the writer's order.
          case 'saveSettings': settings.saveNotifSettings(JSON.parse(step.record as string)); break;
          case 'saveContent': content.saveNotifContentSettings(JSON.parse(step.record as string)); break;
          case 'saveQuiet': quiet.saveQuietHours(JSON.parse(step.record as string)); break;
          case 'saveGuardianQuiet': quiet.saveGuardianQuietHours(JSON.parse(step.record as string)); break;
          case 'gate': {
            const opts: Record<string, unknown> = {};
            if ('chatId' in step) opts.chatId = step.chatId;
            if ('senderDeviceId' in step) opts.senderDeviceId = step.senderDeviceId;
            if ('muted' in step) opts.muted = step.muted;
            // The quiet mode the gate reads (card 5's block DND, quiet hours,
            // chat mute) — recorded, because the core takes it as an input.
            dnd = opts.muted ? null : blockDnd.getEffectiveDndForSender((opts.chatId ?? opts.senderDeviceId ?? null) as string | null);
            ret = JSON.stringify(gate.decideNotif(step.category as never, opts));
            break;
          }
          default: throw new Error(`notif vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret,
          ...(dnd !== undefined ? { dnd } : {}),
          after: {
            store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])),
            shelf: Object.fromEntries(KEYS.map((k) => [k, store.readLocal(k)])),
            child: lock.isChildAccount(),
            level: lock.loadFskLevel(),
            settings: JSON.stringify(settings.loadNotifSettings()),
            defaultPush: settings.defaultPushEnabled(),
            content: JSON.stringify(content.loadNotifContentSettings()),
            callerName: content.showCallerName(),
            optIn: content.chatPreviewOptInAllowed(),
            effective: content.effectiveChatPreviewLevel(),
            quiet: JSON.stringify(quiet.loadQuietHours()),
            guardianQuiet: JSON.stringify(quiet.loadGuardianQuietHours()),
            armed: JSON.stringify(quiet.armedQuietWindows()),
            quietActive: times.map((t) => quiet.isQuietHoursActive(t.date)),
          },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    reset();

    const windows = WINDOWS.map((w) => ({
      window: JSON.stringify(w),
      active: times.map((t) => quiet.isWindowActive(w as never, t.date)),
    }));

    return {
      about: 'notification switches, content, quiet hours and the foreground gate, step by step; and a window table (3642bh)',
      times: times.map((t) => ({ day: t.day, minute: t.minute })),
      defaults: {
        settings: JSON.stringify(settings.NOTIF_SETTINGS_DEFAULTS),
        content: JSON.stringify(content.NOTIF_CONTENT_DEFAULTS),
        quiet: JSON.stringify(quiet.QUIET_HOURS_DEFAULTS),
        chatPreviewOrder: [...content.CHAT_PREVIEW_ORDER],
      },
      scenarios,
      windows,
    };
  } finally {
    localStorage.setItem = realSetItem;
    restoreClock();
    if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('notif: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.after.quietActive.some(Boolean)) || !steps.some((s) => s.after.quietActive.some((a) => !a))) {
    problems.push('notif: quiet hours are never on (or never off)');
  }
  if (!steps.some((s) => s.after.effective === 'full')) problems.push('notif: the FSK-18 preview never opens');
  // 3642bt: a refused save counts — the readers follow the shelf, not the store.
  const refusing = doc.scenarios.find((sc) => sc.name === 'a-store-that-refuses')?.steps ?? [];
  const raise = refusing.find((s) => s.op === 'saveContent' && s.after.shelf.aregoland_notif_content !== s.after.store.aregoland_notif_content);
  if (!raise || raise.after.effective !== 'full') problems.push('notif: a refused preview raise of an 18 account does not count');
  const guardian = doc.scenarios.find((sc) => sc.name === 'a-store-that-refuses-the-guardian')?.steps ?? [];
  const refusedGuardian = guardian.filter((s) => s.op === 'saveGuardianQuiet' && s.after.shelf.aregoland_quiet_hours_guardian !== s.after.store.aregoland_quiet_hours_guardian);
  if (refusedGuardian.length !== 2 || !refusedGuardian[0].after.quietActive.some(Boolean) || refusedGuardian[1].after.guardianQuiet !== JSON.stringify({ enabled: false, windows: [] })) {
    problems.push('notif: the guardian\'s refused quiet hours do not count');
  }
  return problems;
}
