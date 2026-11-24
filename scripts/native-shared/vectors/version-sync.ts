/**
 * How far this app is behind the live one (4928i, card App part `version`):
 * written by the web's own `version-sync.ts` —
 *
 *   * the web part's drift: no server answer (the last state stays), no
 *     server or own commit (ok), the same commit (ok, every drift mark and
 *     reload attempt cleared), another commit (soft from the first sight on,
 *     hard once the hard-after time has run; the first sight kept per own
 *     bundle across later live releases (5216), one in the future taken as
 *     now, every other mark cleared — an old pair mark too);
 *   * the hard-after time: 24 h, or the stored override when it reads as at
 *     least a minute (`parseInt`);
 *   * the native shell's state (Android only): behind the latest build soft,
 *     hard once the deadline has passed and the build is below the deadline
 *     build;
 *   * the freshness line of the diagnostics and the status block: the web
 *     app, the Mac app, the PC shell, the iPhone app, the Kotlin test shell,
 *     an Android shell up to date, behind or not comparable — and the web
 *     part's half when it runs behind the live commit.
 *
 * Each step records the answer, the drift marks as stored and the line. Since
 * 4928i the rules are the core's; the committed file is the web's behaviour
 * from before (`core/tests/vectors_version_sync.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const H = 60 * 60 * 1000;
const LOCAL = 'a'.repeat(40);
const LIVE = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);

type Step = { op: string; now: number; [k: string]: unknown };

export async function build() {
  const env = installEnv('version-sync-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor; fetch: unknown; __BUILD_COMMIT__?: string; __TAURI_INTERNALS__?: unknown; location?: unknown };
  const RealDate = Date;
  const realFetch = g.fetch;
  const hadLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const hadNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  // The shell's answer: one object, changed step by step (the bridge keeps it).
  const shell: Record<string, unknown> = { platform: 'android', versionCode: 700, applicationId: 'eu.aregoland.app', versionName: '7.0' };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    g.__BUILD_COMMIT__ = LOCAL;
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const vs = await import('../../../src/app/lib/version-sync');
    const bridge = await import('../../../src/app/lib/native/bridge');
    const edition = await import('../../../src/app/lib/edition-version');
    let answer: unknown = null;
    g.fetch = async () => {
      if (answer === 'throw') throw new TypeError('Failed to fetch');
      if (answer === 'bad') return { ok: false, status: 502, json: async () => ({}) };
      return { ok: true, json: async () => answer };
    };
    const marks = () => {
      const out: Record<string, string | null> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith('version-')) out[k] = localStorage.getItem(k);
      }
      return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
    };
    const ans = (o: Record<string, unknown>) => ({ channel: 'dev', buildTime: '2026-10-21T10:00:00Z', knownCommits: null, ...o });
    const STEPS: Step[] = [
      { op: 'fetch', now: T0, answer: 'throw' },
      { op: 'fetch', now: T0 + 1, answer: 'bad' },
      { op: 'fetch', now: T0 + 2, answer: ans({ buildCommit: null }) },
      { op: 'set', now: T0 + 3, key: `version-drift-since:${LOCAL}:${OTHER}`, value: String(T0 - 5 * H) },
      { op: 'set', now: T0 + 4, key: 'version-reload-attempt:x', value: '1' },
      { op: 'fetch', now: T0 + 5, answer: ans({ buildCommit: LIVE }) },
      { op: 'fetch', now: T0 + H, answer: ans({ buildCommit: LIVE }) },
      { op: 'fetch', now: T0 + 25 * H, answer: ans({ buildCommit: LIVE }) },
      { op: 'fetch', now: T0 + 25 * H + 1, answer: 'throw' },
      { op: 'set', now: T0 + 26 * H, key: `version-drift-since:${LOCAL}`, value: String(T0 + 100 * H) },
      { op: 'fetch', now: T0 + 26 * H + 1, answer: ans({ buildCommit: LIVE }) },
      { op: 'set', now: T0 + 26 * H + 2, key: `version-drift-since:${LOCAL}`, value: 'kaputt' },
      { op: 'fetch', now: T0 + 26 * H + 3, answer: ans({ buildCommit: LIVE }) },
      { op: 'set', now: T0 + 26 * H + 4, key: `version-drift-since:${LOCAL}`, value: ` ${T0 + 20 * H}abc` },
      { op: 'fetch', now: T0 + 26 * H + 5, answer: ans({ buildCommit: LIVE }) },
      ...['', 'abc', '30000', '59999', '60000', '7200000', ' 3600000x', '-5', '1e9', '0x10', '99999999999999999999'].map((v, i) => [
        { op: 'set', now: T0 + 27 * H + 2 * i, key: 'version-hard-after-ms', value: v },
        { op: 'fetch', now: T0 + 27 * H + 2 * i + 1, answer: ans({ buildCommit: LIVE }) },
      ]).flat(),
      { op: 'drop', now: T0 + 28 * H, key: 'version-hard-after-ms' },
      { op: 'fetch', now: T0 + 28 * H + 1, answer: ans({ buildCommit: LOCAL }) },
      { op: 'fetch', now: T0 + 28 * H + 2, answer: ans({ buildCommit: OTHER, knownCommits: [OTHER, LOCAL] }) },
      { op: 'line', now: T0 + 28 * H + 3, server: null },
      { op: 'apple', now: T0 + 28 * H + 4 },
      { op: 'line', now: T0 + 28 * H + 5 },
      { op: 'pc', now: T0 + 28 * H + 6 },
      { op: 'line', now: T0 + 28 * H + 7 },
      { op: 'shell', now: T0 + 28 * H + 8 },
      ...[
        { platform: 'android', versionCode: 700, applicationId: 'eu.aregoland.app' },
        { platform: 'android', versionCode: 690, applicationId: 'eu.aregoland.app' },
        { platform: 'android', versionCode: 690, applicationId: 'eu.aregoland.app.kotlin' },
        { platform: 'ios', versionCode: 12, applicationId: 'eu.aregoland.ios' },
        { platform: 'android', versionCode: '700', applicationId: 'eu.aregoland.app' },
      ].map((s, i) => [
        { op: 'shellIs', now: T0 + 29 * H + 10 * i, shell: s },
        { op: 'fetch', now: T0 + 29 * H + 10 * i + 1, answer: ans({ buildCommit: LOCAL, nativeLatest: 700 }) },
        { op: 'line', now: T0 + 29 * H + 10 * i + 2 },
        { op: 'fetch', now: T0 + 29 * H + 10 * i + 3, answer: ans({ buildCommit: LIVE, nativeLatest: null }) },
        { op: 'line', now: T0 + 29 * H + 10 * i + 4 },
        { op: 'fetch', now: T0 + 29 * H + 10 * i + 5, answer: ans({ buildCommit: LOCAL, nativeLatest: 710, nativeHardRequiredAfter: '2026-10-20T00:00:00Z', nativeHardRequiredCode: 695 }) },
        { op: 'fetch', now: T0 + 29 * H + 10 * i + 6, answer: ans({ buildCommit: LOCAL, nativeLatest: 710, nativeHardRequiredAfter: 'irgendwann', nativeHardRequiredCode: null }) },
      ]).flat(),
      ...[
        [700, 700, '2026-10-01T00:00:00Z', 690], [690, 700, null, null], [680, 700, '2026-12-09T00:00:00Z', 700], [680, 700, '2026-10-01T00:00:00Z', 690],
        [690, 700, '2026-10-01T00:00:00Z', 690], [690, 700, '2026-10-01T00:00:00Z', null], [690, null, '2026-10-01T00:00:00Z', 700], [690, 700, 'Thu, 01 Oct 2026 00:00:00 GMT', 695],
        [690, 700, '', 695], [690, 700, '2026-10-21T12:00:00.000Z', 695], [690, 700, '2026-10-21T12:00:00.001Z', 695],
      ].map(([l, lat, after, code], i) => ({ op: 'native', now: T0, local: l, latest: lat, after, code, i })),
      ...[[LOCAL, LIVE, false], [LOCAL, LIVE, true], ['unknown', LIVE, false], [LOCAL, null, true], [LOCAL, LOCAL, true]].flatMap(([l, s, r]) =>
        ['App-Stand: aktuell (native Hülle Build 705)', 'App-Stand: Web-App (aktualisiert sich selbst)', '⚠ VERALTET: x'].map((shellLine) => ({ op: 'web', now: T0, shellLine, local: l, server: s, ready: r }))),
      // 5216: live moves on while this bundle stays — the first sight stays, hard after 24 h.
      { op: 'fetch', now: T0 + 50 * H, answer: ans({ buildCommit: LIVE }) },
      { op: 'fetch', now: T0 + 60 * H, answer: ans({ buildCommit: OTHER }) },
      { op: 'fetch', now: T0 + 70 * H, answer: ans({ buildCommit: LIVE }) },
      { op: 'fetch', now: T0 + 74 * H, answer: ans({ buildCommit: OTHER }) },
    ];
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      const a = s as unknown as { answer: unknown; key: string; value: string; shell: Record<string, unknown>; local: unknown; latest: unknown; after: unknown; code: unknown; shellLine: string; server: string | null; ready: boolean };
      let out: unknown = null;
      switch (s.op) {
        case 'fetch': answer = a.answer; out = await vs.checkForNewerVersionNow(); break;
        case 'set': localStorage.setItem(a.key, a.value); break;
        case 'drop': localStorage.removeItem(a.key); break;
        case 'line': out = vs.nativeFreshnessLine(); break;
        case 'apple': Object.defineProperty(globalThis, 'location', { value: { protocol: 'aregoland:', href: 'aregoland://app/' }, configurable: true, writable: true }); break;
        case 'pc': {
          if (hadLocation) Object.defineProperty(globalThis, 'location', hadLocation); else delete (globalThis as { location?: unknown }).location;
          // The PC shell's system name comes from the user agent: a fixed one, not this runner's Node.
          Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)' }, configurable: true, writable: true });
          g.__TAURI_INTERNALS__ = { invoke: async (cmd: string) => (cmd.endsWith('shell_info') ? shell : '0.0.99') };
          edition.primePcEdition();
          await new Promise((r) => setTimeout(r, 0));
          await new Promise((r) => setTimeout(r, 0));
          out = edition.pcEditionLabel();
          break;
        }
        case 'shell': await bridge.initNativeBridge(); out = bridge.getShellInfo() !== null; break;
        case 'shellIs': for (const k of Object.keys(shell)) delete shell[k]; Object.assign(shell, a.shell); break;
        case 'native': out = vs.nativeDriftState(a.local as number, a.latest as number | null, a.after as string | null, a.code as number | null, T0); break;
        case 'web': out = vs.withWebPartFreshness(a.shellLine, a.local as string, a.server, a.ready); break;
        default: throw new Error(`version-sync: unknown op ${s.op}`);
      }
      // The platform's `Date.parse` of a deadline, for the replay (the core gets the number).
      const after = s.op === 'native' ? a.after : s.op === 'fetch' ? (a.answer as { nativeHardRequiredAfter?: unknown } | null)?.nativeHardRequiredAfter : undefined;
      const deadline = typeof after === 'string' && after && Number.isFinite(Date.parse(after)) ? Date.parse(after) : null;
      steps.push({ args: JSON.stringify(s), out, marks: marks(), deadline });
    }
    return { about: 'how far this app is behind the live one (4928i, card App part `version`)', steps };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    delete g.__TAURI_INTERNALS__;
    if (hadLocation) Object.defineProperty(globalThis, 'location', hadLocation);
    if (hadNavigator) Object.defineProperty(globalThis, 'navigator', hadNavigator);
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const text = JSON.stringify(doc.steps.map((s) => s.out));
  for (const want of ['"state":"hard"', '"state":"soft"', '"nativeState":"hard"', 'Kotlin-Testhülle', 'iPhone-App', 'Mac-App', 'PC-Hülle', 'Web-Teil VERALTET']) {
    if (!text.includes(want)) bad.push(`version-sync: never ${want}`);
  }
  return bad;
}
