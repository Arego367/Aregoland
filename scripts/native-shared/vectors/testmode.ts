/**
 * Test-mode vectors (N2, 3642bl; card 0.130): the rules two platforms' test
 * apps must agree on, written by the web app's own functions —
 *
 *   * the test texts between partner devices (`testmode/test-text.ts`): the
 *     test text, its receipt and the busy receipt, the trail answer, the test
 *     picture's file name, the house invitation and the test house's name —
 *     written, and read back over a table of hostile and broken inputs; the
 *     red call's and the red announcement's error texts (UTF-16 cuts);
 *   * the capabilities from the probe's facts and the partner switch
 *     (`capabilities.ts`);
 *   * the scenario selection (`scenarios.ts`): `runnableScenarios` over the
 *     real catalog and a made-up one (capabilities, the plan's switches,
 *     `everyMs` with the last-run times, category order), `sectionTouched`,
 *     `orderRound`, the change that lifts a scenario (`liftOf`) and the whole
 *     queue from now (`roundQueue`);
 *   * the partner half's pure decisions (`partner-half.ts`): `callBusy` over a
 *     product of states, `callerDevice`, the busy line `noteWaiting` step by
 *     step, `busyNonce`, `pausedNonce`, what a restarted partner half does
 *     with an announcement it finds (`announceAction`);
 *   * the scenario table: every catalog scenario's id, category, needs,
 *     sections, steps and `everyMs` (`catalog.ts`), with the vocabularies.
 *
 * Since 3642bl these functions are adapters over the core's test module
 * (`aregoland_testmode`, cargo feature `test-module`), so writing this file
 * runs that module — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_testmode.rs`).
 * Built in a process of its own (`isolated.ts`): it imports the test mode's
 * modules, which need a page's globals.
 */

function pageGlobals(): void {
  const store = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g.localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k) : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  g.window = globalThis;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.dispatchEvent = () => true;
  try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
  g.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:', hash: '', search: '', pathname: '/' };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
}

const LONE = '\ud800';
const PAIR = '😀';

/** Inputs a partner (or anything else in a chat) could send. */
const TEXTS = [
  '[Testlauf] chat.text abcd1234',
  '  [Testlauf] chat.text abcd1234  ',
  '\n[Testlauf] calls.accept a1b2\t',
  '[Testlauf] calls.video-accept 0123456789abcdef',
  '[Testlauf] calls.trail 0123456789abcdefg',
  '[Testlauf] chat.text abc',
  '[Testlauf] chat.text ABCD1234',
  '[Testlauf] Chat.text abcd1234',
  '[Testlauf] chattext abcd1234',
  '[Testlauf] chat. abcd1234',
  '[Testlauf] .text abcd1234',
  '[Testlauf] chat.te_xt abcd1234',
  '[Testlauf] chat.text abcd1234 extra',
  'vorher [Testlauf] chat.text abcd1234',
  '[Testlauf]  chat.text abcd1234',
  '[Testlauf] chat.text  abcd1234',
  '[Testlauf] chat.text abcd1234\nzweite Zeile',
  '[Testlauf] chat.text abcd1234',
  ' ﻿[Testlauf] chat.text abcd1234 ',
  '[Testlauf] chat.text abcd12ü4',
  `[Testlauf] chat.text abcd${LONE}`,
  `[Testlauf] chat.text abcd1234${PAIR}`,
  '[Testlauf-Quittung] abcd1234',
  '[Testlauf-Quittung] abcd1234b',
  '[testlauf] chat.text abcd1234',
  '[Testlauf] a.b-c-- 1234',
  '[Testlauf] house.leave zzzz',
  '',
  '   ',
];

const FILE_NAMES: (string | undefined)[] = [
  'testlauf-media.picture-abcd1234.png',
  'testlauf-media.pictures-0123456789abcdef.png',
  'testlauf-media.picture-abc.png',
  'testlauf-media.picture-abcd1234.PNG',
  'testlauf-media.picture-abcd1234.png.exe',
  ' testlauf-media.picture-abcd1234.png',
  'testlauf-media.picture-abcd1234.png ',
  'testlauf-Media.picture-abcd1234.png',
  'testlauf-mediapicture-abcd1234.png',
  'testlauf-media.pic-ture-abcd1234.png',
  'testlauf-media.picture-abcd-1234.png',
  'testlauf-media.picture-abcd12345678901234.png',
  'Foto.png',
  '',
  undefined,
];

const INVITES = [
  '[Testlauf-Haus] abcd1234 ABCD2345',
  '  [Testlauf-Haus] abcd1234 ABCD  ',
  '[Testlauf-Haus] abcd1234 ABC',
  '[Testlauf-Haus] abcd1234 ABCDEFGHJ',
  '[Testlauf-Haus] abcd1234 ABCD0123',
  '[Testlauf-Haus] abcd1234 ABCD1234',
  '[Testlauf-Haus] abcd1234 abcd2345',
  `[Testlauf-Haus] abcd1234 QR${'A'.repeat(26)}`,
  `[Testlauf-Haus] abcd1234 QR${'A'.repeat(25)}`,
  `[Testlauf-Haus] abcd1234 QR${'A'.repeat(27)}`,
  `[Testlauf-Haus] abcd1234 QR${'2'.repeat(26)}`,
  '[Testlauf-Haus] abc ABCD2345',
  '[Testlauf-Haus] ABCD1234 ABCD2345',
  '[Testlauf-Haus] abcd1234 ABCD2345 mehr',
  '[Testlauf-Haus] abcd1234\nABCD2345',
  '[Testlauf] house.family abcd1234',
  '',
];

const HOUSE_NAMES: (string | undefined)[] = [
  'Testlauf-Haus abcd1234',
  'Testlauf-Haus abc',
  'Testlauf-Haus 0123456789abcdef',
  'Testlauf-Haus 0123456789abcdefg',
  'Testlauf-Haus ABCD1234',
  ' Testlauf-Haus abcd1234',
  'Testlauf-Haus abcd1234 ',
  'Testlauf-Haus  abcd1234',
  'Meine Familie',
  '',
  undefined,
];

const TRAILS: [string, string][] = [
  ['[Testlauf-Spur] abcd1234 Anruf von x: angenommen', 'abcd1234'],
  ['[Testlauf-Spur] abcd1234 ', 'abcd1234'],
  ['[Testlauf-Spur] abcd1234', 'abcd1234'],
  ['[Testlauf-Spur] abcd12345 Text', 'abcd1234'],
  [' [Testlauf-Spur] abcd1234 Text', 'abcd1234'],
  ['[Testlauf-Spur] abcd1234 mit Ümlaut und ' + PAIR + ' und ' + LONE, 'abcd1234'],
  ['[Testlauf-Spur] ü' + PAIR + ' Rest', 'ü' + PAIR],
  ['[Testlauf-Spur] abcd1234  zwei Leerzeichen', 'abcd1234'],
  ['[Testlauf-Spur]  abcd1234 Text', ''],
  ['', 'abcd1234'],
];

const CALL_ERRORS: [string, string, string | null, number][] = [
  ['elternteil hat nicht angenommen', 'Schritt 1 › Schritt 2', 'Notiz A › Notiz B', 500],
  ['x', 'A'.repeat(900) + ' Ende', 'Notiz ' + 'B'.repeat(900), 500],
  ['x', 'A'.repeat(900) + ' Ende', null, 500],
  ['x', 'kurz', null, 500],
  ['x', 'kurz', '', 500],
  ['x', 'kurz', 'kurz', 20],
  ['ein sehr langer Fehlertext', 'abc', 'def', 10],
  ['ein sehr langer Fehlertext', 'abc', null, 10],
  ['x', PAIR.repeat(300), PAIR.repeat(300), 500],
  ['x', 'a' + PAIR.repeat(300), 'b' + PAIR.repeat(300), 501],
  ['x', PAIR.repeat(300), null, 333],
  ['x', 'Ü'.repeat(600), 'ß'.repeat(600), 499],
  ['x', 'A'.repeat(100), 'B'.repeat(1000), 200],
  ['x', 'A'.repeat(1000), 'B'.repeat(10), 200],
  ['x', 'A'.repeat(1000), 'B'.repeat(10), 0],
  ['x', 'A'.repeat(10), 'B'.repeat(10), -5],
];

const WAITS = [
  { partnerBusy: 4, partnerPaused: 0, armedHere: 1, inCallHere: 0, hiddenHere: 2, unanswered: 0 },
  { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 4 },
  { partnerBusy: 2, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 1 },
  { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 },
  { partnerBusy: 0, partnerPaused: 0, armedHere: 3, inCallHere: 0, hiddenHere: 0, unanswered: 7 },
  { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 1, hiddenHere: 0, unanswered: 2 },
  { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 5, unanswered: 1 },
  { partnerBusy: 1.5, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 },
  { partnerBusy: 14, partnerPaused: 14, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 },
  { partnerBusy: 5, partnerPaused: 2, armedHere: 1, inCallHere: 1, hiddenHere: 0, unanswered: 3 },
  { partnerBusy: 0, partnerPaused: 1, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 2 },
  { partnerBusy: 2, partnerPaused: 0.5, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 },
];

const PROBES = [
  { videoInputs: 0, audioInputs: 0, geolocation: false, webrtc: false, wakeWhenClosed: false, systemNotifications: false },
  { videoInputs: 2, audioInputs: 1, geolocation: true, webrtc: true, wakeWhenClosed: true, systemNotifications: true },
  { videoInputs: 0, audioInputs: 0, geolocation: false, webrtc: true, wakeWhenClosed: false, systemNotifications: false },
  { videoInputs: 0, audioInputs: 1, geolocation: false, webrtc: false, wakeWhenClosed: false, systemNotifications: true },
  { videoInputs: 1, audioInputs: 3, geolocation: true, webrtc: true, wakeWhenClosed: false, systemNotifications: false },
  { videoInputs: -1, audioInputs: 0.5, geolocation: false, webrtc: true, wakeWhenClosed: true, systemNotifications: false },
  { videoInputs: 1, audioInputs: 0, geolocation: true, webrtc: true, wakeWhenClosed: false, systemNotifications: true },
];

const CAP_SETS = [[], ['calls', 'camera'], ['partner'], ['camera', 'partner', 'calls'], ['microphone', 'calls', 'partner', 'push', 'notifications', 'location', 'camera']];

const SECTION_PAIRS: [string, string][] = [
  ['6.73', '6.73'], ['6.73', '6.73.2'], ['6.7', '6.73'], ['0.*', '0.1.104'], ['6.*', '60.1'], ['6.*', '6'], ['6.*', '6.'],
  ['6.*', '6.1'], ['*', 'x'], ['.*', ''], ['.*', '.1'], ['', ''], ['', '.1'], ['6.73.', '6.73.'], ['4.30', '4.3'],
  ['2.4.11', '2.4.11.1'], ['2.4', '2.4.11'], ['ü.*', 'ü.1'], [PAIR + '.*', PAIR], ['6.**', '6.*.1'],
];

const ROOMS: [string | undefined, string][] = [
  ['aaa111:zzz999', 'zzz999'], ['aaa111:zzz999', 'aaa111'], [undefined, 'me'], ['nocolon', 'me'], ['', 'me'],
  ['me:me', 'me'], ['a:b:c', 'a'], ['a:b:c', 'b'], [':me', 'me'], ['me:', 'me'], ['x:y', 'z'],
];

/** A made-up catalog: unknown category, repeated categories, everyMs edge values. */
const FAKE = [
  { id: 'calls.ring', category: 'calls', needs: ['calls'] },
  { id: 'chat.text', category: 'chat', needs: [] },
  { id: 'odd.one', category: 'odd', needs: [] },
  { id: 'media.photo', category: 'media', needs: ['camera'] },
  { id: 'connection.version', category: 'connection', needs: [] },
  { id: 'connection.form', category: 'connection', needs: [], everyMs: 3_600_000 },
  { id: 'chat.read', category: 'chat', needs: [], everyMs: 0 },
  { id: 'location.gps', category: 'location', needs: ['location', 'partner'], everyMs: 60_000 },
  { id: 'house.daily', category: 'house', needs: [], everyMs: 86_400_000 },
];

/** The made-up catalog with sections, for the queue. */
const QUEUE_SECTIONS: Record<string, string[]> = {
  'calls.ring': ['4.39'], 'chat.text': ['4.41'], 'odd.one': [], 'media.photo': ['4.72'], 'connection.version': ['0.130'],
  'connection.form': ['2.3.10', '4.41'], 'chat.read': ['4.129'], 'location.gps': ['3.6'], 'house.daily': ['6.*'],
};

export async function build() {
  pageGlobals();
  const text = await import('../../../src/app/lib/testmode/test-text');
  const caps = await import('../../../src/app/lib/testmode/capabilities');
  const sc = await import('../../../src/app/lib/testmode/scenarios');
  const ph = await import('../../../src/app/lib/testmode/partner-half');
  const { SCENARIO_CATALOG } = await import('../../../src/app/lib/testmode/catalog');
  type Sc = Parameters<typeof sc.runnableScenarios>[0][number];
  type Cap = Parameters<typeof caps.withPartner>[0] extends ReadonlySet<infer C> ? C : never;
  const fake = FAKE.map((f) => ({ ...f, sections: [], steps: [], run: async () => {} })) as unknown as Sc[];
  const ids = (l: readonly { id: string }[]) => l.map((s) => s.id);

  const NOW = 10_000_000;
  const lastAts: Record<string, number>[] = [
    {},
    { 'connection.form': NOW - 60_000, 'chat.read': NOW - 1, 'location.gps': NOW - 59_999, 'house.daily': NOW - 86_400_000 },
    { 'connection.form': NOW - 3_600_000, 'location.gps': NOW - 60_001, 'chat.text': NOW, 'house.daily': NOW + 5 },
    { 'connection.form': NOW - 3_599_999, 'location.gps': -Infinity, 'house.daily': 0 },
  ];
  const runnable = [];
  for (const set of CAP_SETS) {
    for (const disabled of [[], ['chat.text', 'media.photo'], ['nope']]) {
      for (const at of lastAts) {
        const got = sc.runnableScenarios(fake, new Set(set as Cap[]), { disabled }, (id) => at[id], NOW);
        runnable.push({ caps: set, disabled, lastAt: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Number.isFinite(v) ? v : String(v)])), ids: ids(got) });
      }
    }
  }
  const real = CAP_SETS.map((set) => ({ caps: set, ids: ids(sc.runnableScenarios(SCENARIO_CATALOG, new Set(set as Cap[]))) }));
  const noPlan = ids(sc.runnableScenarios(fake, new Set(['calls', 'camera', 'location', 'partner'] as Cap[])));

  const list = [
    { id: 'a', sections: ['4.28'] },
    { id: 'b', sections: ['4.30', '4.41'] },
    { id: 'c', sections: ['6.73'] },
    { id: 'd', sections: ['6.91', '0.1'] },
    { id: 'e', sections: [] },
  ].map((s) => ({ ...s, category: 'chat', needs: [], steps: [], run: async () => {} })) as unknown as Sc[];
  const runs: Record<string, { at: number; loadedAt: number } | undefined> = {
    a: { at: 100, loadedAt: 50 }, b: { at: 300, loadedAt: 50 }, c: { at: 200, loadedAt: 50 }, d: { at: 400, loadedAt: 450 }, e: undefined,
  };
  const ORDER_CASES: { touched: Record<string, number>; runs: Record<string, { at: number; loadedAt: number } | undefined>; pageLoadedAt: number }[] = [
    { touched: {}, runs, pageLoadedAt: 1000 },
    { touched: {}, runs: { ...runs, d: undefined }, pageLoadedAt: 1000 },
    { touched: { '4.30': 500, '6.91': 450 }, runs, pageLoadedAt: 1000 },
    { touched: { '6.*': 500 }, runs, pageLoadedAt: 1000 },
    { touched: { '4.30': 500 }, runs: { ...runs, b: { at: 600, loadedAt: 550 } }, pageLoadedAt: 1000 },
    { touched: { '4.30': 500 }, runs: { ...runs, b: { at: 600, loadedAt: 50 } }, pageLoadedAt: 1000 },
    { touched: { '4.30': 1500 }, runs, pageLoadedAt: 1000 },
    { touched: { '4.30': 1000 }, runs, pageLoadedAt: 1000 },
    { touched: { '4.30': 500 }, runs: { ...runs, b: { at: 600, loadedAt: 500 } }, pageLoadedAt: 1000 },
    { touched: { '0.*': 300, '4.*': 300, '6.73': 200 }, runs, pageLoadedAt: 1000 },
    { touched: { '4.28': 10, '4.30': 10 }, runs: { a: undefined, b: undefined, c: undefined, d: undefined, e: undefined }, pageLoadedAt: 1000 },
    { touched: { '9': 5, '4.28': 7 }, runs: { ...runs, a: { at: 100, loadedAt: 6 } }, pageLoadedAt: 1000 },
    { touched: { '6.73': 100, '6.*': 50 }, runs: { ...runs, c: { at: 200, loadedAt: 75 } }, pageLoadedAt: 1000 },
  ];
  const lift = ORDER_CASES.flatMap((c) => list.map((s) => ({
    id: s.id,
    touched: c.touched,
    ...(c.runs[s.id] ? { last: c.runs[s.id] } : {}),
    pageLoadedAt: c.pageLoadedAt,
    ret: sc.liftOf(s, Object.entries(c.touched), c.runs[s.id], c.pageLoadedAt),
  })));
  const order = ORDER_CASES.map((c) => ({ ...c, runs: Object.fromEntries(Object.entries(c.runs).filter(([, v]) => v)), ids: ids(sc.orderRound(list, c.touched, (id) => c.runs[id], c.pageLoadedAt)) }));

  const t = 1_000_000;
  // The whole queue from now (3815), over the made-up catalog with sections and over the real one.
  const queueFake = FAKE.map((f) => ({ ...f, sections: QUEUE_SECTIONS[f.id], steps: [], run: async () => {} })) as unknown as Sc[];
  const QUEUE_RUNS: Record<string, { at: number; loadedAt: number }>[] = [
    {},
    { 'connection.form': { at: NOW - 60_000, loadedAt: NOW - 120_000 }, 'chat.text': { at: NOW - 10, loadedAt: NOW - 500 }, 'location.gps': { at: NOW - 59_999, loadedAt: 0 }, 'house.daily': { at: NOW - 1_000, loadedAt: NOW - 2_000 } },
    { 'connection.form': { at: NOW - 3_600_000, loadedAt: NOW - 4_000_000 }, 'chat.read': { at: NOW - 1, loadedAt: NOW - 1 }, 'house.daily': { at: NOW - 3_000, loadedAt: NOW - 4_000 }, 'calls.ring': { at: 5, loadedAt: 1 } },
  ];
  const QUEUE_TOUCHED: Record<string, number>[] = [{}, { '4.41': NOW - 3_000, '6.*': NOW - 5_000 }, { '4.*': NOW - 100, '0.130': NOW + 10 }, { '2.3.10': NOW - 200_000, '4.41': NOW - 3_000_000 }];
  const queue = [];
  for (const set of CAP_SETS) {
    for (const runs of QUEUE_RUNS) {
      for (const touched of QUEUE_TOUCHED) {
        queue.push({ caps: set, runs, touched, pageLoadedAt: NOW, now: NOW, ret: sc.roundQueue(queueFake, new Set(set as Cap[]), touched, (id) => runs[id], NOW, NOW) });
      }
    }
  }
  const queueReal = CAP_SETS.map((set) => ({
    caps: set,
    ret: sc.roundQueue(SCENARIO_CATALOG, new Set(set as Cap[]), { '4.*': 900, '6.73': 800, '0.130': 2_000 }, (id) => (id === 'house.call' ? { at: 1_500, loadedAt: 1_000 } : undefined), 1_500, 1_600),
  }));

  // What a restarted partner half does with an announcement it finds (3775).
  const ANNOUNCED = [t - 5_000, t - ph.ANNOUNCE_FRESH_MS, t - ph.ANNOUNCE_FRESH_MS - 1, t + 5, -Infinity, undefined];
  const MINE: string[][] = [
    [],
    [text.receiptText('n1')],
    [text.receiptText(ph.busyNonce('n1'))],
    [text.receiptText('n1'), text.receiptText(ph.busyNonce('n1'))],
    [text.receiptText('n2'), text.receiptText(ph.busyNonce('n2')), ' ' + text.receiptText('n1')],
    [text.receiptText(ph.pausedNonce('n1'))],
  ];
  const announce = ANNOUNCED.flatMap((at) => MINE.map((mine) => ({
    nonce: 'n1',
    at: at === undefined ? 'undefined' : Number.isFinite(at) ? at : String(at),
    mine,
    ret: ph.announceAction({ nonce: 'n1', at, mine: new Set(mine), now: t }),
  })));

  // callBusy over a product of states (the line, the armed calls, its own call).
  const ARMED: [string, { until: number }][][] = [[], [['x', { until: t + 60_000 }]], [['other', { until: t + 60_000 }]], [['other', { until: t }], ['x', { until: t - 1 }]]];
  const WAITING: [string, { since: number; last: number }][][] = [
    [],
    [['x', { since: t - 60_000, last: t - 5_000 }]],
    [['other', { since: t - 60_000, last: t - 5_000 }]],
    [['other', { since: t - 60_000, last: t - 90_001 }], ['x', { since: t - 10_000, last: t - 1_000 }]],
    [['other', { since: t - 5_000, last: t - 1_000 }], ['x', { since: t - 10_000, last: t - 1_000 }]],
    [['other', { since: t - 10_000, last: t - 90_000 }]],
  ];
  const busy = [];
  for (const own of [null, 'announcing', 'calling', 'waiting'] as const) {
    for (const target of [null, 'x', 'other']) {
      for (const myId of ['a', 'z', 'x']) {
        for (let ai = 0; ai < ARMED.length; ai++) {
          for (let wi = 0; wi < WAITING.length; wi++) {
            for (const ownSince of [undefined, null, t - 30_000, t - 120_000]) {
              if (own !== 'waiting' && ownSince !== undefined && ownSince !== null) continue;
              const o = { own, target, myId, from: 'x', armed: ARMED[ai], now: t, waiting: WAITING[wi], ownSince };
              busy.push({ own, target, myId, armed: ai, waiting: wi, ownSince: ownSince === undefined ? 'undefined' : ownSince, busy: ph.callBusy(o) });
            }
          }
        }
      }
    }
  }
  const FLAGS = [{ hidden: true }, { paused: true }, { serving: true }, { hidden: false, paused: false, serving: false }, { waiting: undefined }];
  const busyFlags = FLAGS.map((f) => ({ ...f, waiting: 'waiting' in f ? 'undefined' : 'none', busy: ph.callBusy({ own: null, target: null, myId: 'm', from: 'x', armed: [], now: t, ...f }) }));

  // The busy line, step by step on one Map.
  const line = new Map<string, { since: number; last: number }>();
  const LINE_STEPS: [string, number][] = [['freund', t], ['grosseltern', t + 5_000], ['freund', t + 30_000], ['grosseltern', t + 50_000], ['kind', t + 125_000], ['freund', t + 125_001], ['neu', t + 300_000], ['neu', t + 300_000 + 90_000], ['alt', t + 300_000 + 90_001]];
  const noteSteps = LINE_STEPS.map(([from, now]) => {
    ph.noteWaiting(line, from, now);
    return { from, now, line: [...line].map(([peer, w]) => [peer, w.since, w.last]) };
  });

  return {
    about: 'the test mode\'s rules between test devices (3642bl, card 0.130): the test texts written and read, the error texts, the capabilities, the scenario selection and order, the partner half\'s busy decision and line, the scenario table',
    prefixes: { test: text.TEST_PREFIX, receipt: text.RECEIPT_PREFIX, trail: text.TRAIL_PREFIX, houseInvite: text.HOUSE_INVITE_PREFIX },
    vocab: { categories: [...sc.CATEGORIES], capabilities: [...caps.CAPABILITIES], waitingTtlMs: ph.WAITING_TTL_MS, announceFreshMs: ph.ANNOUNCE_FRESH_MS },
    table: SCENARIO_CATALOG.map((s) => ({ id: s.id, category: s.category, needs: [...s.needs], sections: [...s.sections], steps: [...s.steps], everyMs: s.everyMs })),
    texts: {
      write: [['chat.text', 'abcd1234'], ['calls.trail', 'zz99'], ['', ''], ['ü' + PAIR, LONE]].map(([scenario, nonce]) => ({
        scenario, nonce,
        test: text.testText(scenario, nonce),
        receipt: text.receiptText(nonce),
        busy: text.receiptText(ph.busyNonce(nonce)),
        paused: text.receiptText(ph.pausedNonce(nonce)),
        trail: text.trailText(nonce, 'gesehen › ' + scenario),
        file: text.testFileName(scenario, nonce),
        invite: text.houseInviteText(nonce, 'ABCD2345'),
        house: text.testHouseName(nonce),
      })),
      read: TEXTS.map((t) => ({ text: t, ret: text.readTestText(t) })),
      readFile: FILE_NAMES.map((name) => ({ name: name ?? null, ret: text.readTestFileName(name) })),
      readInvite: INVITES.map((t) => ({ text: t, ret: text.readHouseInviteText(t) })),
      isHouse: HOUSE_NAMES.map((name) => ({ name: name ?? null, ret: text.isTestHouseName(name) })),
      readTrail: TRAILS.map(([t, nonce]) => ({ text: t, nonce, ret: text.readTrailText(t, nonce) })),
      callError: CALL_ERRORS.map(([failed, caller, callee, max]) => ({ failed, caller, callee, max, ret: text.callErrorText(failed, caller, callee, max) })),
      announce: WAITS.flatMap((w) => [['kind', 3], ['elternteil', 5.5]].map(([role, minutes]) => ({ role, minutes, waits: w, ret: text.announceGaveUpText(role as string, minutes as number, w) }))),
    },
    capabilities: {
      probes: PROBES.map((p) => ({ probe: p, caps: [...caps.capabilitiesFrom(p)] })),
      partner: [[], ['calls'], ['partner'], ['calls', 'partner', 'push']].flatMap((set) => [0, 1, null, 2, -1].map((n) => ({ caps: set, partnerCount: n, ret: [...caps.withPartner(new Set(set as Cap[]), n)] }))),
    },
    selection: {
      fake: FAKE,
      now: NOW,
      runnable,
      noPlan,
      real,
      sectionTouched: SECTION_PAIRS.map(([touched, section]) => ({ touched, section, ret: sc.sectionTouched(touched, section) })),
      orderList: list.map((s) => ({ id: s.id, sections: s.sections })),
      order,
      lift,
      queueFake: FAKE.map((f) => ({ ...f, sections: QUEUE_SECTIONS[f.id] })),
      queue,
      queueReal,
    },
    partner: {
      now: t,
      armed: ARMED,
      waiting: WAITING,
      busy,
      busyFlags,
      callerDevice: ROOMS.map(([roomId, myId]) => ({ roomId: roomId ?? null, myId, ret: ph.callerDevice(roomId, myId) })),
      noteWaiting: noteSteps,
      announce,
    },
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.table.length < 50) problems.push('testmode: the scenario table lost rows');
  if (new Set(doc.table.map((s) => s.id)).size !== doc.table.length) problems.push('testmode: a scenario id is in the table twice');
  if (!doc.texts.read.some((r) => r.ret) || !doc.texts.read.some((r) => !r.ret)) problems.push('testmode: the test-text reader never says yes and no');
  if (!doc.partner.busy.some((b) => b.busy) || !doc.partner.busy.some((b) => !b.busy)) problems.push('testmode: callBusy never changes');
  if (new Set(doc.partner.announce.map((a) => a.ret)).size !== 3) problems.push('testmode: announceAction does not give all three answers');
  if (!doc.selection.queue.some((q) => q.ret.some((e) => e.st === 'vorn')) || !doc.selection.queue.some((q) => q.ret.some((e) => e.st === 'pause'))) problems.push('testmode: the queue never lifts or pauses');
  return problems;
}
