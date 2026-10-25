/**
 * Password vault vectors (N2, 3642z; card 13 13.1–13.5, card 0.134): the
 * vault's entries and their 2FA codes as the web app keeps and shows them,
 * written by the web app's own functions —
 *
 *   * the stored list `aregoland_passwords` after every writer of
 *     `src/app/lib/passwords/entries.ts` (create, edit, delete, the Google
 *     transfer), step by step, with each writer's answer as TEXT (the file
 *     sorts object members, the store and the mirror keep the writer's
 *     order), the change events it fired, and what is read back
 *     (`loadPasswordEntries`, again as text);
 *   * what is read from any stored text: broken JSON, rows of the wrong
 *     shape, foreign members, numbers JavaScript rewrites, lone surrogates;
 *   * the small rules over values a screen hands in (`hasOtpSecret`,
 *     `entryNameFor`, `countPasswordEntries`, `isPasswordEntry`);
 *   * a store that refuses the write (P16: the refused list stays on the
 *     door's shelf, the answer says nothing landed);
 *   * the one-time codes (`totp.ts` with `base32.ts`): RFC 4226 and RFC 6238
 *     vectors, keys as people type them, keys that are refused.
 *
 * The clock is set per step (`now`); the ids `crypto.randomUUID()` draws are
 * recorded per step (`uuids`), the core takes them as inputs. Since 3642z the
 * entry functions are adapters over the core, so writing this file runs the
 * core — and the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_passwords.rs`).
 * `totp.ts`/`base32.ts` stay the pure TypeScript copy the browser extension
 * uses; `check` holds the web app's code path (the core) to them.
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEY = 'aregoland_passwords';
const EVENT = 'aregoland-passwords-changed';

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

const iso = (ms: number) => new Date(ms).toISOString();
const otp = (secret: string, issuer: string, account = 'me@example.com', extra: Record<string, unknown> = {}) =>
  ({ secret, issuer, account, algorithm: 'SHA1', digits: 6, period: 30, ...extra });
const text = (v: unknown) => JSON.stringify(v);

/** A stored row as another device or an older app may have written it. */
const row = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, tone: 'teal', createdAt: iso(T0), updatedAt: iso(T0), ...extra });

// Ids in `update`/`remove`/`get` steps: `@<n>` = the id of the n-th entry
// read back right before the step (resolved and recorded as `id`).
const SCENARIOS: Scenario[] = [
  {
    name: 'create-edit-delete',
    steps: [
      { op: 'add', now: T0, input: text({ name: '   ' }) },
      { op: 'add', now: T0 + MIN, input: text({ name: ' GitHub ', username: ' aras ', password: ' pw with spaces ', url: 'github.com', otp: otp('JBSWY3DPEHPK3PXP', 'GitHub') }) },
      // The fields come in any order; the record has the writer's.
      { op: 'add', now: T0 + 2 * MIN, input: text({ note: '  PIN 1234 ', url: ' bank.de ', password: 'x', username: '', name: 'Bank' }) },
      { op: 'update', now: T0 + 3 * MIN, id: '@0', input: text({ name: 'GitHub', username: '', password: 'new', url: 'github.com' }) },
      { op: 'update', now: T0 + 4 * MIN, id: 'nope', input: text({ name: 'x' }) },
      { op: 'update', now: T0 + 5 * MIN, id: '@1', input: text({ name: '  ' }) },
      { op: 'get', now: T0 + 5 * MIN, id: '@1' },
      { op: 'get', now: T0 + 5 * MIN, id: 'nope' },
      { op: 'remove', now: T0 + 6 * MIN, id: 'nope' },
      { op: 'remove', now: T0 + 7 * MIN, id: '@0' },
      { op: 'count', now: T0 + 7 * MIN },
      { op: 'remove', now: T0 + 8 * MIN, id: '@0' },
      { op: 'remove', now: T0 + 9 * MIN, id: '@0' },
    ],
  },
  {
    name: 'what-clean-keeps',
    steps: [
      // JavaScript's trim: NBSP, BOM, line separators; the password exactly.
      { op: 'add', now: T0, input: text({ name: ' ﻿Konto ', username: '\tich\n', password: '  ', note: '　' }) },
      // A lone surrogate in a name, a character outside the BMP in the note.
      { op: 'add', now: T0 + MIN, input: text({ name: 'Ab\ud800', note: 'Tresor 🔐' }) },
      // A password that is no string is kept as it came (only it is not trimmed).
      { op: 'add', now: T0 + 2 * MIN, input: text({ name: 'Zahl', password: 5 }) },
      { op: 'add', now: T0 + 3 * MIN, input: text({ name: 'Null', password: 0, otp: null }) },
      // A 2FA account is taken as handed in — member order and foreign members
      // included; one of the wrong shape is stored and then not read back.
      { op: 'add', now: T0 + 4 * MIN, input: text({ name: 'Order', otp: { period: 30, digits: 6, algorithm: 'SHA256', issuer: 'I', account: 'a', secret: 'GEZDGNBVGY3TQOJQ', x: [1, 2.5] } }) },
      { op: 'add', now: T0 + 5 * MIN, input: text({ name: 'Bad otp', otp: otp('GEZDGNBVGY3TQOJQ', 'X', 'a', { digits: 7 }) }) },
      { op: 'add', now: T0 + 6 * MIN, input: text({ name: 'Otp text', otp: 'JBSWY3DPEHPK3PXP' }) },
      // Members nobody reads are not taken.
      { op: 'add', now: T0 + 7 * MIN, input: text({ name: 'Extra', id: 'mine', tone: 'pink', createdAt: 'x', foo: 1 }) },
      // A field that is not text: JavaScript throws before anything is written.
      { op: 'add', now: T0 + 8 * MIN, input: text({ name: 'Throws', username: null }) },
      { op: 'add', now: T0 + 9 * MIN, input: text({ name: 7 }) },
      { op: 'add', now: T0 + 10 * MIN, input: text({ name: 'Url', url: 12 }) },
      { op: 'update', now: T0 + 11 * MIN, id: '@0', input: text({ name: 'Throws', note: false }) },
      { op: 'count', now: T0 + 12 * MIN },
    ],
  },
  {
    name: 'tones-and-transfer',
    steps: [
      { op: 'import', now: T0, accounts: text([]), fallback: '2FA-Code' },
      {
        op: 'import', now: T0 + MIN, fallback: '2FA-Code',
        accounts: text([
          otp('GEZDGNBVGY3TQOJQ', 'Google', 'a@b.de'),
          otp('JBSWY3DPEHPK3PXP', '', 'nur-konto'),
          otp('MFRGGZDFMZTWQ2LK', '', ''),
          otp('ONSWG4TFOQ', 'Dropbox', 'x', { period: 60, digits: 8, algorithm: 'SHA512' }),
          { account: 'z', issuer: 0, secret: 'KRSXG5A', algorithm: 'SHA1', digits: 6, period: 30 },
          otp('GEZDGNBVGY3TQOJR', 'Fünf'),
          otp('GEZDGNBVGY3TQOJS', 'Sechs'),
          otp('GEZDGNBVGY3TQOJT', 'Sieben'),
          otp('GEZDGNBVGY3TQOJU', 'Acht'),
        ]),
      },
      { op: 'add', now: T0 + 2 * MIN, input: text({ name: 'Zehn' }) },
      { op: 'hasOtp', now: T0 + 3 * MIN, secret: 'JBSWY3DPEHPK3PXP' },
      { op: 'hasOtp', now: T0 + 3 * MIN, secret: 'JBSWY3DPEHPK3PXQ' },
      { op: 'hasOtp', now: T0 + 3 * MIN, secret: '' },
      { op: 'count', now: T0 + 4 * MIN },
      { op: 'import', now: T0 + 5 * MIN, accounts: text([null]), fallback: 'x' },
      { op: 'import', now: T0 + 6 * MIN, accounts: text([{ secret: 'A' }]), fallback: 'Ersatz' },
    ],
  },
  {
    name: 'read-from-any-stored-text',
    steps: [
      { op: 'raw', now: T0, value: 'kaputt' },
      { op: 'raw', now: T0, value: '' },
      { op: 'raw', now: T0, value: 'null' },
      { op: 'raw', now: T0, value: '{"id":"a"}' },
      { op: 'raw', now: T0, value: '[1,null,"x",[],{}]' },
      {
        op: 'raw', now: T0,
        value: text([
          row('ok-1', 'Gut', { foreign: { b: 1, a: 2 }, username: 'u' }),
          row('bad-tone', 'Rot', { tone: 'red' }),
          row('bad-note', 'Null-Notiz', { note: null }),
          row('bad-otp', 'Kurz', { otp: otp('', 'x') }),
          row('ok-otp', 'Code', { otp: otp('JBSWY3DPEHPK3PXP', 'Y', 'a', { period: 60, digits: 8 }) }),
          { id: 'no-stamp', name: 'Ohne', tone: 'blue', createdAt: iso(T0) },
          row('num-id', 'Zahl', { id: 5 }),
          ['arr'],
        ]),
      },
      // JavaScript rewrites what it parses: 6.0 is 6, 3e1 is 30, A is A,
      // the last of two equal members wins at the first one's place.
      { op: 'raw', now: T0, value: '[{"id":"n","name":"N\\u0041","tone":"cyan","createdAt":"c","updatedAt":"u","otp":{"secret":"AB","account":"","issuer":"","algorithm":"SHA1","digits":6.0,"period":3e1},"name":"Zweiter","x":-0,"y":1e21,"z":0.1}]' },
      { op: 'raw', now: T0, value: '[{"id":"s","name":"\\ud83d","tone":"pink","createdAt":"c","updatedAt":"u","note":"\\udc00x"}]' },
      { op: 'raw', now: T0, value: '[{"id":"d","name":"D","tone":"pink","createdAt":"c","updatedAt":"u","otp":{"secret":"AB","account":"","issuer":"","algorithm":"SHA1","digits":"6","period":30}}]' },
      // An edit writes the list as it reads it: broken rows are gone after it.
      {
        op: 'raw', now: T0,
        value: text([row('keep', 'Bleibt', { b: 2, a: 1 }), row('drop', 'Fällt', { tone: 7 }), row('edit', 'Edit', { password: 'p' })]),
      },
      { op: 'update', now: T0 + MIN, id: 'edit', input: text({ name: 'Edited', password: 'p2' }) },
      { op: 'get', now: T0 + MIN, id: 'keep' },
      { op: 'raw', now: T0 + 2 * MIN, value: text([row('only', 'Eins'), row('bad', 'Kaputt', { updatedAt: 1 })]) },
      { op: 'remove', now: T0 + 3 * MIN, id: 'bad' },
      { op: 'remove', now: T0 + 4 * MIN, id: 'only' },
      { op: 'raw', now: T0 + 5 * MIN, value: null },
    ],
  },
  {
    name: 'refused-writes',
    steps: [
      { op: 'add', now: T0, input: text({ name: 'Vorher', password: 'a' }) },
      { op: 'refuse', now: T0, on: true },
      { op: 'add', now: T0 + MIN, input: text({ name: 'Bank' }) },
      { op: 'update', now: T0 + 2 * MIN, id: '@0', input: text({ name: 'Umbenannt' }) },
      { op: 'remove', now: T0 + 3 * MIN, id: '@0' },
      { op: 'import', now: T0 + 4 * MIN, accounts: text([otp('GEZDGNBVGY3TQOJQ', 'X')]), fallback: '2FA-Code' },
      { op: 'refuse', now: T0 + 5 * MIN, on: false },
      // The shelf's list is what the next write starts from.
      { op: 'add', now: T0 + 6 * MIN, input: text({ name: 'Danach' }) },
      { op: 'count', now: T0 + 7 * MIN },
    ],
  },
];

/** Values a screen or the sync engine hands in (`isPasswordEntry`). */
const SHAPES: unknown[] = [
  null, 0, 'x', [], {},
  row('a', 'A'),
  row('a', ''),
  row('a', 'A', { username: undefined }),
  row('a', 'A', { url: 3 }),
  row('a', 'A', { tone: 'amber' }),
  row('a', 'A', { tone: 'Amber' }),
  row('a', 'A', { otp: otp('S', 'i') }),
  row('a', 'A', { otp: otp('S', 'i', 'a', { algorithm: 'sha1' }) }),
  row('a', 'A', { otp: otp('S', 'i', 'a', { period: 45 }) }),
  row('a', 'A', { otp: otp('S', 'i', 'a', { account: 1 }) }),
  row('a', 'A', { otp: [] }),
  row('a', 'A', { otp: null }),
  row('a', 'A', { createdAt: null }),
];

/** `entryNameFor(account, fallback)` — accounts as a scanner hands them. */
const NAMES: Array<[unknown, string]> = [
  [otp('S', 'GitHub', 'me'), 'F'],
  [otp('S', '', 'me'), 'F'],
  [otp('S', '', ''), 'F'],
  [{ issuer: 0, account: 0 }, 'F'],
  [{ issuer: 'I' }, ''],
  [{}, ''],
];

/** `countPasswordEntries(entries)` over lists a screen holds. */
const COUNTS: unknown[] = [
  [],
  [row('a', 'A'), row('b', 'B', { password: '' }), row('c', 'C', { password: 'p', otp: otp('S', 'i') }), row('d', 'D', { otp: otp('S', 'i') })],
  [{ password: 0, otp: 0 }, { password: 'x', otp: {} }],
];

// ── one-time codes ──────────────────────────────────────────────────────────

const ascii = (s: string) => new TextEncoder().encode(s);
const RFC_SECRETS: Record<string, string> = {
  SHA1: '12345678901234567890',
  SHA256: '12345678901234567890123456789012',
  SHA512: '1234567890123456789012345678901234567890123456789012345678901234',
};
const RFC6238_TIMES = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];

/** Keys as people type them, and keys that must be refused (`base32Decode`). */
const BASE32: string[] = [
  'JBSWY3DPEHPK3PXP', 'jbsw y3dp-ehpk 3pxp', 'JBSWY3DPEHPK3PXP====', ' JBSW\tY3DP\nEHPK 3PXP﻿',
  'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'A', 'AB', 'ABCDEFGH', 'MZXW6', 'MZXW6===', '====', '', '   ', '-',
  'JBSW=Y3DP', 'JBSWY3DP1', 'JBSWY3DP0', 'JBSWY3DP8', 'JBSWÄ', 'ıſ', 'ﬀ', 'ﬆ', 'ßﬁﬂﬃﬄﬅ', 'MZXW6ß', 'KK', 'ab\ud800',
];

const ALGOS = ['SHA1', 'SHA256', 'SHA512'] as const;

export async function build() {
  const env = installEnv('passwords-vectors-3642z');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const saved: Array<() => void> = [];
  const setGlobal = (name: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(g, name);
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
    saved.push(() => { if (had) Object.defineProperty(g, name, had); else delete g[name]; });
  };
  let events = 0;
  setGlobal('dispatchEvent', (e: Event) => { if (e.type === EVENT) events++; return true; });
  // The pot is not registered here: the mirror is what the writer answers.
  const realError = console.error;
  console.error = () => undefined;
  saved.push(() => { console.error = realError; });
  // The ids the writer draws, step by step.
  const c = globalThis.crypto;
  const drawUuid = c.randomUUID.bind(c);
  let uuids: string[] = [];
  const hadUuid = Object.getOwnPropertyDescriptor(c, 'randomUUID');
  Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: () => { const u = drawUuid(); uuids.push(u); return u; } });
  saved.push(() => { if (hadUuid) Object.defineProperty(c, 'randomUUID', hadUuid); });
  // A store that refuses the key, as a full browser store does.
  let refusing = false;
  const storage = env.storage;
  const realSet = storage.setItem.bind(storage);
  Object.defineProperty(storage, 'setItem', {
    configurable: true,
    value: (k: string, v: string) => {
      if (refusing && k === KEY) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      realSet(k, v);
    },
  });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const E = await import('../../../src/app/lib/passwords/entries');
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');
    const { totp, totpSecondsLeft } = await import('../../../src/app/lib/passwords/totp');
    const { base32Decode, base32Encode, normalizeBase32 } = await import('../../../src/app/lib/passwords/base32');
    const { PALETTE_TONES } = await import('../../../src/app/lib/palette-color');

    const scenarios = [];
    for (const sc of SCENARIOS) {
      storage.clear();
      resetLocalWriteState();
      refusing = false;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events = 0;
        uuids = [];
        const resolved: Op = { ...step };
        if (typeof step.id === 'string' && step.id.startsWith('@')) {
          resolved.id = E.loadPasswordEntries()[Number(step.id.slice(1))]?.id ?? 'missing';
        }
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) storage.removeItem(KEY);
              else realSet(KEY, step.value as string);
              ret = null;
              break;
            case 'refuse': refusing = step.on as boolean; ret = null; break;
            case 'add': ret = text(E.addPasswordEntry(JSON.parse(step.input as string)) ?? null); break;
            case 'update': ret = text(E.updatePasswordEntry(resolved.id as string, JSON.parse(step.input as string)) ?? null); break;
            case 'remove': ret = E.removePasswordEntry(resolved.id as string); break;
            case 'import': ret = E.importOtpAccounts(JSON.parse(step.accounts as string), step.fallback as string); break;
            case 'get': ret = text(E.getPasswordEntry(resolved.id as string) ?? null); break;
            case 'hasOtp': ret = E.hasOtpSecret(E.loadPasswordEntries(), step.secret as string); break;
            case 'count': ret = E.countPasswordEntries(E.loadPasswordEntries()); break;
            default: throw new Error(`passwords vectors: no op ${step.op}`);
          }
        } catch (err) {
          ret = { threw: (err as Error)?.name ?? 'error' };
        }
        out.push({
          ...resolved,
          ret,
          uuids,
          events,
          after: { store: storage.getItem(KEY), loaded: text(E.loadPasswordEntries()) },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    storage.clear();
    resetLocalWriteState();

    const shapes = SHAPES.map((v) => ({ value: v === undefined ? null : text(v), ok: E.isPasswordEntry(v) }));
    const names = NAMES.map(([account, fallback]) => ({ account: text(account), fallback, name: text(E.entryNameFor(account as never, fallback)) }));
    const counts = COUNTS.map((list) => ({ entries: text(list), count: E.countPasswordEntries(list as never) }));

    // One-time codes, from the pure TypeScript the extension runs.
    const hotp = [];
    const b32 = base32Encode(ascii(RFC_SECRETS.SHA1));
    for (let counter = 0; counter < 10; counter++) {
      // HOTP(counter) = TOTP at counter·30 s.
      hotp.push({ secret: b32, counter, code: await totp(ascii(RFC_SECRETS.SHA1), counter * 30_000, { algorithm: 'SHA1', digits: 6, period: 30 }) });
    }
    const rfc6238 = [];
    for (const t of RFC6238_TIMES) {
      for (const algorithm of ALGOS) {
        const secret = ascii(RFC_SECRETS[algorithm]);
        rfc6238.push({ secret: base32Encode(secret), at: t * 1000, algorithm, digits: 8, period: 30, code: await totp(secret, t * 1000, { algorithm, digits: 8, period: 30 }) });
      }
    }
    const codes = [];
    const times = [0, 999, 29_999, 30_000, T0, T0 + 17_321, 1_700_000_000_123, 4_102_444_800_000, 2 ** 45 + 0.5];
    let i = 0;
    for (const secret of BASE32) {
      for (const algorithm of ALGOS) {
        const at = times[i++ % times.length];
        const digits = i % 2 ? 6 : 8;
        const period = i % 3 ? 30 : 60;
        const bytes = base32Decode(secret);
        const code = bytes?.length ? await totp(bytes, at, { algorithm, digits, period }) : null;
        // The key as text: one of them holds a lone surrogate, which a JSON file
        // reader on the other side may refuse as a raw string.
        codes.push({ secret: text(secret), at, algorithm, digits, period, code, left: code === null ? null : totpSecondsLeft(at, period) });
      }
    }
    const base32 = BASE32.map((s) => {
      const bytes = base32Decode(s);
      return { text: text(s), normal: normalizeBase32(s), hex: bytes ? Buffer.from(bytes).toString('hex') : null };
    });

    return {
      about: 'the password entries aregoland_passwords and their writers, the shape check, the small rules, a refusing store, the one-time codes (3642z)',
      constants: { tones: [...PALETTE_TONES] },
      scenarios,
      shapes,
      names,
      counts,
      otp: { hotp, rfc6238, codes, base32 },
    };
  } finally {
    restoreClock();
    while (saved.length) saved.pop()!();
    delete (storage as unknown as Record<string, unknown>).setItem;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('passwords: a scenario is missing');
  const RFC = ['94287082', '46119246', '90693936'];
  if (doc.otp.rfc6238.slice(0, 3).map((v) => v.code).join() !== RFC.join()) problems.push('passwords: TOTP no longer gives RFC 6238 at t=59');
  // The web app's code path (the core, `otp-code.ts`) gives what the
  // extension's TypeScript copy gives, for every code vector.
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { otpCode } = await import('../../../src/app/lib/passwords/otp-code');
    const all = [
      ...doc.otp.codes.map((c) => ({ ...c, secret: JSON.parse(c.secret) as string })),
      ...doc.otp.rfc6238.map((r) => ({ ...r, left: null as number | null })),
    ];
    for (const v of all) {
      const got = otpCode({ secret: v.secret, algorithm: v.algorithm as 'SHA1', digits: v.digits as 6, period: v.period as 30 }, v.at);
      if ((got?.code ?? null) !== v.code || (v.left !== null && got?.left !== v.left)) {
        problems.push(`passwords: the core's code for ${JSON.stringify(v.secret)} at ${v.at} differs from totp.ts`);
      }
    }
  } catch (e) {
    problems.push(`passwords: the core's one-time code did not run — ${(e as Error).message}`);
  }
  return problems;
}
