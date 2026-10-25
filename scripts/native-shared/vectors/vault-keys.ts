/**
 * Vault keys vectors (N2, 3828c; card 13 13.3/13.4/13.11, card 0.134): the
 * passkeys, the 2FA scanner's link readers and the password generator, as the
 * web app keeps and reads them, written by the web app's own functions —
 *
 *   * the stored list `aregoland_vault_passkeys` after every writer of
 *     `src/app/lib/passwords/passkeys.ts` (store, delete one, delete an
 *     entry's), step by step, with each answer as TEXT, the change events and
 *     what is read back; any stored text; a refusing store; the shape check;
 *   * `otpauth.ts`: one-account links (`otpauth://`) as services and people
 *     write them, the link built back from an account, and Google's transfer
 *     (`otpauth-migration://`) — well-formed, split over several codes, and
 *     broken in every place the reader looks — with the collector that joins
 *     the codes of one transfer;
 *   * `generator.ts`: passwords for every option set, each case from its own
 *     random stream (`stream`: the bytes are SHA-256(`<stream>|<n>`), n = 0,
 *     1, …, one block after the other — `env.ts`'s `Stream`); the core takes
 *     the same bytes as its randomness and must draw the same password.
 *
 * Since 3828c the functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_vault_keys.rs`).
 */
import { FIXED_NOW, Stream, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEY = 'aregoland_vault_passkeys';
const EVENT = 'aregoland-vault-passkeys-changed';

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
const text = (v: unknown) => JSON.stringify(v);

const JWK = { kty: 'EC', crv: 'P-256', d: 'ZGVhZGJlZWY', x: 'eHh4eA', y: 'eXl5eQ', ext: true, key_ops: ['sign'] };
/** A passkey as the Android provider hands it in (no `updatedAt`). */
const pk = (id: string, entryId: string, rpId: string, extra: Record<string, unknown> = {}) =>
  ({ id, entryId, rpId, userName: 'aras', userHandle: 'dXNlcg', privateKey: JWK, createdAt: iso(T0), createdOn: 'Pixel 8', ...extra });
const stored = (id: string, entryId: string, rpId: string, extra: Record<string, unknown> = {}) =>
  ({ ...pk(id, entryId, rpId), updatedAt: iso(T0), ...extra });

const SCENARIOS: Scenario[] = [
  {
    name: 'store-and-delete',
    steps: [
      { op: 'add', now: T0, input: text(pk('cred-1', 'e-gh', 'GitHub.com')) },
      // The site is kept in lower case (JavaScript's full mapping).
      { op: 'add', now: T0 + MIN, input: text(pk('cred-2', 'e-gh', 'ACCOUNTS.GOOGLE.COM', { userName: 'ich@gmail.com' })) },
      { op: 'add', now: T0 + 2 * MIN, input: text(pk('cred-3', 'e-bank', 'BANK.İ.DE')) },
      // The same credential again replaces the old one (it moves to the end).
      { op: 'add', now: T0 + 3 * MIN, input: text(pk('cred-1', 'e-gh', 'github.com', { userName: 'neu' })) },
      // Member order as handed in; a foreign member stays.
      { op: 'add', now: T0 + 4 * MIN, input: text({ createdOn: 'Mac', privateKey: { y: 'eQ', x: 'eA', d: 'ZA', crv: 'P-256', kty: 'EC' }, id: 'cred-4', entryId: 'e-x', rpId: 'x.org', userName: '', userHandle: 'AA', createdAt: 'c', zz: 1 }) },
      // Refused: they would not pass the shape check.
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred+5', 'e', 'a.b')) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', '', 'a.b')) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', 'e', 'localhost')) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', 'e', 'a.b', { userHandle: 'a=' })) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', 'e', 'a.b', { privateKey: { ...JWK, crv: 'P-384' } })) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', 'e', 'a.b', { privateKey: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' } })) },
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('cred-5', 'e', 'a.b', { createdOn: 3 })) },
      // A site that is no text: JavaScript throws before anything is written.
      { op: 'add', now: T0 + 6 * MIN, input: text(pk('cred-6', 'e', 'a.b', { rpId: 7 })) },
      { op: 'add', now: T0 + 6 * MIN, input: text({ id: 'cred-7' }) },
      { op: 'of', now: T0 + 7 * MIN, entryId: 'e-gh' },
      { op: 'of', now: T0 + 7 * MIN, entryId: 'nope' },
      { op: 'remove', now: T0 + 8 * MIN, id: 'nope' },
      { op: 'remove', now: T0 + 9 * MIN, id: 'cred-2' },
      { op: 'removeOf', now: T0 + 10 * MIN, entryId: 'nope' },
      { op: 'removeOf', now: T0 + 11 * MIN, entryId: 'e-gh' },
      { op: 'removeOf', now: T0 + 12 * MIN, entryId: 'e-bank' },
    ],
  },
  {
    name: 'read-from-any-stored-text',
    steps: [
      { op: 'raw', now: T0, value: 'kaputt' },
      { op: 'raw', now: T0, value: '' },
      { op: 'raw', now: T0, value: '{"id":"a"}' },
      { op: 'raw', now: T0, value: '[1,null,"x",[],{}]' },
      {
        op: 'raw', now: T0,
        value: text([
          stored('ok-1', 'e', 'a.de', { foreign: { b: 1, a: 2 } }),
          stored('ok-2', 'e', 'UPPER.DE'),
          stored('bad/id', 'e', 'a.de'),
          stored('', 'e', 'a.de'),
          stored('no-entry', '', 'a.de'),
          stored('no-dot', 'e', 'ade'),
          stored('bad-handle', 'e', 'a.de', { userHandle: '' }),
          stored('no-key', 'e', 'a.de', { privateKey: null }),
          stored('rsa', 'e', 'a.de', { privateKey: { ...JWK, kty: 'RSA' } }),
          stored('no-stamp', 'e', 'a.de', { updatedAt: undefined }),
          stored('num-name', 'e', 'a.de', { userName: 1 }),
        ]),
      },
      { op: 'of', now: T0, entryId: 'e' },
      // A delete writes the list as it reads it: broken rows are gone after it.
      { op: 'raw', now: T0 + MIN, value: text([stored('keep', 'e', 'a.de'), stored('drop', 'e', 'nodot'), stored('go', 'e', 'b.de')]) },
      { op: 'remove', now: T0 + 2 * MIN, id: 'go' },
      { op: 'raw', now: T0 + 3 * MIN, value: text([stored('k1', 'e1', 'a.de'), stored('k2', 'e2', 'a.de'), stored('bad', 'e1', 'x')]) },
      { op: 'removeOf', now: T0 + 4 * MIN, entryId: 'e1' },
      { op: 'raw', now: T0 + 5 * MIN, value: '[{"id":"s","entryId":"\\ud83d","rpId":"a.b","userName":"\\udc00","userHandle":"AA","privateKey":{"kty":"EC","crv":"P-256","d":"d","x":"x","y":"y"},"createdAt":"c","createdOn":"o","updatedAt":"u","rpId":"Z.B"}]' },
      { op: 'raw', now: T0 + 6 * MIN, value: null },
    ],
  },
  {
    name: 'refused-writes',
    steps: [
      { op: 'add', now: T0, input: text(pk('before', 'e1', 'a.de')) },
      { op: 'refuse', now: T0, on: true },
      { op: 'add', now: T0 + MIN, input: text(pk('during', 'e1', 'b.de')) },
      { op: 'remove', now: T0 + 2 * MIN, id: 'before' },
      { op: 'removeOf', now: T0 + 3 * MIN, entryId: 'e1' },
      { op: 'refuse', now: T0 + 4 * MIN, on: false },
      // The shelf's list is what the next write starts from.
      { op: 'add', now: T0 + 5 * MIN, input: text(pk('after', 'e2', 'c.de')) },
    ],
  },
];

const PASSKEY_SHAPES: unknown[] = [
  null, 0, 'x', [], {},
  stored('a', 'e', 'a.b'),
  stored('a_b-C9', 'e', 'a.b'),
  stored('a b', 'e', 'a.b'),
  stored('ä', 'e', 'a.b'),
  stored('a', 'e', '.'),
  stored('a', 'e', 'A.B'),
  stored('a', 'e', 'a.b', { userHandle: 'a/b' }),
  stored('a', 'e', 'a.b', { privateKey: [] }),
  stored('a', 'e', 'a.b', { privateKey: { ...JWK, d: 1 } }),
  stored('a', 'e', 'a.b', { privateKey: 'jwk' }),
  stored('a', 3, 'a.b'),
  stored('a', 'e', 'a.b', { createdAt: null }),
];

// ── otpauth:// ──────────────────────────────────────────────────────────────

const URIS: string[] = [
  'otpauth://totp/GitHub:aras?secret=JBSWY3DPEHPK3PXP&issuer=GitHub',
  'otpauth://totp/ACME%20Co:john.doe@email.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30',
  '  OTPAUTH://TOTP/x?secret=jbsw y3dp ehpk 3pxp  ',
  'otpauth://totp/x?secret=jbsw+y3dp+ehpk+3pxp',
  'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP%3D%3D%3D%3D',
  'otpauth://totp/Only%20account?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/Label:acc?secret=JBSWY3DPEHPK3PXP&issuer=',
  'otpauth://totp/Label:acc?secret=JBSWY3DPEHPK3PXP&issuer=%20Other%20',
  'otpauth://totp/%20A%20:%20b%20?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a:b:c?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/Gr%C3%BC%C3%9Fe:%F0%9F%98%80?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/bad%E0%A4%A?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/bad%C0%80?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/bad%ED%A0%80?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/bad%FF?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/bad%zz?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=sha256&digits=8&period=60',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=SHA-512',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=S-H-A1',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=%C5%BFha1',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=MD5',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=7',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=%206.0%20',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=0x8',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=6e0&period=3e1',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=45',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=Infinity',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=.6e2',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=6&digits=8',
  'otpauth://totp/a?digits=8&secret=JBSWY3DPEHPK3PXP&secret=GEZDGNBV',
  'otpauth://totp/a??secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a?&&secret=JBSWY3DPEHPK3PXP&&',
  'otpauth://totp/a?secret',
  'otpauth://totp/a?secret=',
  'otpauth://totp/a?issuer=x',
  'otpauth://totp/a',
  'otpauth://totp/a?secret=JBSW1',
  'otpauth://totp/a?secret=%3D%3D',
  'otpauth://totp/a?secret=MZXW6%',
  'otpauth://totp/a?secret=%4A%42SWY3DPEHPK3PXP',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&issuer=%E0%A4',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&issuer=a+b%2Bc',
  'otpauth://hotp/a?secret=JBSWY3DPEHPK3PXP&counter=1',
  'otpauth://HOTP/a?secret=JBSWY3DPEHPK3PXP',
  'otpauth://steam/a?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp',
  'otpauth://totp1/a?secret=JBSWY3DPEHPK3PXP',
  'otpauth:/totp/a?secret=JBSWY3DPEHPK3PXP',
  'https://example.com/otpauth://totp/a?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP\nX',
  'otpauth://totp/a\nb?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP ',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP#frag',
  'otpauth://totp/a\ud800?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&issuer=x\ud800y',
  'otpauth://ſotp/a?secret=JBSWY3DPEHPK3PXP',
  '',
  '   ',
];

const ACCOUNTS: unknown[] = [
  { secret: 'JBSWY3DPEHPK3PXP', account: 'aras', issuer: 'GitHub', algorithm: 'SHA1', digits: 6, period: 30 },
  { secret: 'JBSWY3DPEHPK3PXP', account: 'john doe@x.de', issuer: 'ACME & Co', algorithm: 'SHA256', digits: 8, period: 60 },
  { secret: 'JBSWY3DPEHPK3PXP', account: 'nur-konto', issuer: '', algorithm: 'SHA512', digits: 6, period: 30 },
  { secret: 'JBSWY3DPEHPK3PXP', account: "a-_.!~*'()b", issuer: 'Grüße/😀', algorithm: 'SHA1', digits: 6, period: 30 },
  { secret: 'JBSWY3DPEHPK3PXP', account: 'x\ud800', issuer: '', algorithm: 'SHA1', digits: 6, period: 30 },
  { secret: 'JBSW\ud800', account: 'x', issuer: 'i', algorithm: 'SHA1', digits: 6, period: 30 },
  { secret: '*-._ +~', account: '', issuer: 'I:J', algorithm: 'SHA1', digits: 6, period: 30 },
];

// ── otpauth-migration:// ────────────────────────────────────────────────────

/** A small protobuf writer for the transfer's payloads. */
function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    out.push(b);
  } while (v > 0);
  return out;
}
const tag = (field: number, wire: number) => varint(field * 8 + wire);
const ld = (field: number, bytes: number[]) => [...tag(field, 2), ...varint(bytes.length), ...bytes];
const vf = (field: number, n: number) => [...tag(field, 0), ...varint(n)];
const utf8b = (s: string) => [...new TextEncoder().encode(s)];
const secretOf = (s: string) => utf8b(s);

interface Param { secret?: number[]; name?: string; issuer?: string; algorithm?: number; digits?: number; type?: number; nameBytes?: number[]; extra?: number[] }
function otpParams(p: Param): number[] {
  const out: number[] = [];
  if (p.secret) out.push(...ld(1, p.secret));
  if (p.nameBytes) out.push(...ld(2, p.nameBytes));
  else if (p.name !== undefined) out.push(...ld(2, utf8b(p.name)));
  if (p.issuer !== undefined) out.push(...ld(3, utf8b(p.issuer)));
  if (p.algorithm !== undefined) out.push(...vf(4, p.algorithm));
  if (p.digits !== undefined) out.push(...vf(5, p.digits));
  if (p.type !== undefined) out.push(...vf(6, p.type));
  if (p.extra) out.push(...p.extra);
  return out;
}
function payload(params: Param[], batch: { size?: number; index?: number; id?: number } = {}, extra: number[] = []): number[] {
  const out: number[] = [];
  for (const p of params) out.push(...ld(1, otpParams(p)));
  out.push(...vf(2, 1)); // version
  if (batch.size !== undefined) out.push(...vf(3, batch.size));
  if (batch.index !== undefined) out.push(...vf(4, batch.index));
  if (batch.id !== undefined) out.push(...vf(5, batch.id));
  out.push(...extra);
  return out;
}
const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
const mig = (bytes: number[], enc: (s: string) => string = encodeURIComponent) => `otpauth-migration://offline?data=${enc(b64(bytes))}`;

const GOOD = payload(
  [
    { secret: secretOf('12345678901234567890'), name: 'aras@example.com', issuer: 'Google', algorithm: 1, digits: 1, type: 2 },
    { secret: secretOf('abcdefghij'), name: 'GitHub:aras', algorithm: 0, digits: 0, type: 2 },
    { secret: secretOf('klmnopqrst'), name: 'Dropbox: ich', issuer: 'Dropbox', algorithm: 2, digits: 2, type: 2 },
    { secret: secretOf('uvwxyz0123'), name: 'nur', issuer: 'Other', algorithm: 3, digits: 1, type: 2 },
    { secret: secretOf('counter-1'), name: 'hotp', issuer: 'Bank', type: 1 },
    { name: 'leer', issuer: 'Ohne', type: 2 },
    { secret: secretOf('alg-4-key'), name: 'alg', algorithm: 4, digits: 1, type: 2 },
    { secret: secretOf('dig-3-key'), name: 'dig', digits: 3, type: 2 },
    { secret: secretOf('bom-key-01'), nameBytes: [0xef, 0xbb, 0xbf, ...utf8b('bom')], issuer: '', type: 2 },
    { secret: secretOf('bad-utf8-1'), nameBytes: [0x61, 0xff, 0xc3, 0x28, 0x62], type: 2 },
    { secret: [0, 255, 1], name: ' spaced : x ', type: 2, extra: [...vf(7, 99), ...ld(9, [1, 2]), 0x0d, 1, 2, 3, 4, 0x11, 1, 2, 3, 4, 5, 6, 7, 8] },
  ],
  { size: 1, index: 0, id: 4242 },
);

const MIGRATIONS: string[] = [
  mig(GOOD),
  mig(GOOD, (s) => s),
  mig(GOOD, (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')),
  mig(GOOD, (s) => s.replace(/(.{8})/g, '$1 ')),
  `  OTPAUTH-MIGRATION://OFFLINE?data=${encodeURIComponent(b64(GOOD))}  `,
  `otpauth-migration://offline?x=1&data=${encodeURIComponent(b64(GOOD))}&data=QQ`,
  `otpauth-migration://offline??data=${encodeURIComponent(b64(GOOD))}`,
  mig(payload([{ secret: secretOf('part-one-k'), name: 'one', type: 2 }], { size: 2, index: 0, id: 7 })),
  mig(payload([{ secret: secretOf('part-two-k'), name: 'two', type: 2 }], { size: 2, index: 1, id: 7 })),
  mig(payload([{ secret: secretOf('part-zero-'), name: 'zero', type: 2 }], { size: 0, index: 0, id: 8 })),
  mig(payload([], { id: 2 ** 40, size: 3, index: 2 })),
  mig(payload([{ secret: secretOf('x'), name: 'x', type: 2 }], {}, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])),
  mig(payload([], {}, [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01])),
  mig(payload([], {}, [0x08])),
  mig(payload([], {}, [0x0b])),
  mig(payload([], {}, [0x0a, 0x05, 0x01])),
  mig(payload([], {}, [0x0d, 1, 2])),
  mig(payload([], {}, [0x09, 1, 2, 3, 4, 5, 6, 7])),
  mig(payload([], {}, [0x0a, 0x02, 0x0a, 0x09])),
  mig(payload([{ secret: secretOf('s'), name: 'n', type: 2, extra: [0x2a] }])),
  mig([]),
  'otpauth-migration://offline?data=',
  'otpauth-migration://offline?data=%3D',
  'otpauth-migration://offline?data=QUJD%3DRA',
  'otpauth-migration://offline?data=Q',
  'otpauth-migration://offline?data=QQ%3D%3D',
  'otpauth-migration://offline?data=QQ%3D',
  'otpauth-migration://offline?data=QQ%3D%3D%3D',
  'otpauth-migration://offline?data=%C3%A4',
  'otpauth-migration://offline?data=Q*Q',
  'otpauth-migration://offline?data=CgYKAQ',
  'otpauth-migration://offline',
  'otpauth-migration://offline?',
  'otpauth-migration://online?data=QQ',
  `otpauth-migration://offline?data=${encodeURIComponent(b64(GOOD))}\nX`,
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP',
  '',
];

/** Collector runs: the transfer's codes as they are scanned. */
const COLLECT: number[][] = [
  [7, 8],
  [8, 7, 7, 8],
  [7, 9, 8],
  [9],
  [10, 0, 7],
  [0, 0],
];

// ── the generator ───────────────────────────────────────────────────────────

const GEN: unknown[] = [
  { length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: 8, lower: true, upper: false, digits: false, symbols: false, avoidAmbiguous: false },
  { length: 128, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: true },
  { length: 16, lower: false, upper: false, digits: true, symbols: false, avoidAmbiguous: true },
  { length: 12, lower: false, upper: true, digits: false, symbols: true, avoidAmbiguous: true },
  { length: 9, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: 7, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: 129, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: 20.5, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: '20', lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false },
  { length: 20, lower: false, upper: false, digits: false, symbols: false, avoidAmbiguous: false },
  { length: 20, lower: 1, upper: '', digits: 'yes', symbols: null, avoidAmbiguous: 0 },
  { length: 40, lower: true },
  { length: 64, symbols: true, avoidAmbiguous: true },
];
const GEN_SEEDS = 6;

export async function build() {
  const env = installEnv('vault-keys-vectors-3828c');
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
  const realError = console.error;
  console.error = () => undefined;
  saved.push(() => { console.error = realError; });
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
  // The generator's randomness: one stream per case, each byte it draws recorded.
  const c = globalThis.crypto;
  const hadRandom = Object.getOwnPropertyDescriptor(c, 'getRandomValues');
  saved.push(() => { if (hadRandom) Object.defineProperty(c, 'getRandomValues', hadRandom); });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const P = await import('../../../src/app/lib/passwords/passkeys');
    const O = await import('../../../src/app/lib/passwords/otpauth');
    const G = await import('../../../src/app/lib/passwords/generator');
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');

    const scenarios = [];
    for (const sc of SCENARIOS) {
      storage.clear();
      resetLocalWriteState();
      refusing = false;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) storage.removeItem(KEY);
              else realSet(KEY, step.value as string);
              ret = null;
              break;
            case 'refuse': refusing = step.on as boolean; ret = null; break;
            case 'add': ret = text(P.addPasskey(JSON.parse(step.input as string)) ?? null); break;
            case 'remove': ret = P.removePasskey(step.id as string); break;
            case 'removeOf': ret = P.removePasskeysOf(step.entryId as string); break;
            case 'of': ret = text(P.passkeysOf(step.entryId as string)); break;
            default: throw new Error(`vault-keys vectors: no op ${step.op}`);
          }
        } catch (err) {
          ret = { threw: (err as Error)?.name ?? 'error' };
        }
        out.push({ ...step, ret, events, after: { store: storage.getItem(KEY), loaded: text(P.loadPasskeys()) } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    storage.clear();
    resetLocalWriteState();

    const passkeys = PASSKEY_SHAPES.map((v) => ({ value: text(v), ok: P.isVaultPasskey(v) }));
    const of = { list: text([stored('a', 'e1', 'a.b'), stored('b', 'e2', 'a.b'), stored('c', 'e1', 'c.d'), { entryId: 'e1' }]), entryIds: ['e1', 'e2', 'e3', ''] };
    const ofLists = of.entryIds.map((id) => ({ entryId: id, got: text(P.passkeysOf(id, JSON.parse(of.list))) }));

    const uris = URIS.map((u) => ({ uri: text(u), result: text(O.parseOtpauthUri(u)) }));
    const built = ACCOUNTS.map((a) => {
      let uri: unknown;
      try {
        uri = text(O.buildOtpauthUri(a as never));
      } catch (err) {
        uri = { threw: (err as Error)?.name ?? 'error' };
      }
      return { account: text(a), uri };
    });
    const migrations = MIGRATIONS.map((u) => ({ uri: text(u), part: text(O.parseMigrationUri(u)) }));
    const collect = COLLECT.map((order) => {
      const col = new O.MigrationCollector();
      const steps = order.map((i) => {
        const part = O.parseMigrationUri(MIGRATIONS[i]);
        const added = part ? col.add(part) : null;
        return { part: i, added, read: col.read, total: col.total, complete: col.complete, accounts: text(col.accounts), refused: text(col.refused) };
      });
      return { order, steps };
    });

    const generator = [];
    let n = 0;
    for (const opts of GEN) {
      for (let s = 0; s < GEN_SEEDS; s++) {
        const label = `vault-keys-generator-3828c|${n++}`;
        const stream = new Stream(label);
        Object.defineProperty(c, 'getRandomValues', {
          configurable: true,
          writable: true,
          value: <T extends ArrayBufferView | null>(arr: T): T => {
            const view = arr as unknown as Uint8Array;
            const bytes = stream.bytes(view.length);
            view.set(bytes);
            return arr;
          },
        });
        const password = G.generatePassword(opts as never);
        generator.push({ opts: text(opts), stream: label, password: text(password) });
      }
    }
    if (hadRandom) Object.defineProperty(c, 'getRandomValues', hadRandom);

    return {
      about: 'the passkeys aregoland_vault_passkeys with their writers, the shape check and a refusing store; the otpauth:// and otpauth-migration:// readers, the link builder and the transfer collector; the password generator over recorded randomness (3828c)',
      constants: { min: G.GENERATOR_MIN, max: G.GENERATOR_MAX, defaults: G.GENERATOR_DEFAULTS },
      scenarios,
      passkeys,
      of: { list: of.list, lists: ofLists },
      uris,
      built,
      migrations,
      collect,
      generator,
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('vault-keys: a scenario is missing');
  const first = JSON.parse(doc.uris[0].result) as { ok: boolean };
  if (!first.ok) problems.push('vault-keys: the plain GitHub link is no longer read');
  return problems;
}
