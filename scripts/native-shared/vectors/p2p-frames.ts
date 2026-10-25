/**
 * P2P line frames (N2 step "P2P and calls"): what two platforms must agree on
 * byte for byte, written from the web app's own code.
 *
 *  1. The data channel's compact frame (`src/app/lib/wire-frame.ts`): the
 *     packer over the edge cases JavaScript strings bring (lone surrogates,
 *     a byte order mark, base64 runs at and around the threshold, padding),
 *     the proof on the whole, the reader over broken input (bad UTF-8,
 *     truncated or oversized lengths), the outer frame and the Olm types.
 *  2. The ECDH layer (`src/app/lib/p2p-crypto.ts`): which `ek` are taken, how
 *     a text form is read (the browser's forgiving `atob`, `TextDecoder`'s
 *     U+FFFD and byte order mark), with fixed keys; the IVs come from the
 *     seeded stream.
 *  3. The media keys: the LiveKit frame key — our `PerParticipantKeyProvider`
 *     (`src/app/lib/livekit-manager.ts`, cut and run) hands the raw sender
 *     key to livekit-client's own e2ee worker code (`deriveKeys`, cut out of
 *     `node_modules/livekit-client/dist/livekit-client.e2ee.worker.mjs` and
 *     run); and the mesh frame of `src/app/lib/e2ee-worker.ts`, run as the
 *     worker it is (a stand-in `self`, web streams for the transform).
 *
 * Every answer is recorded as the app gives it; a call that throws is
 * `{ threw: <message> }` (the message is part of what the core says).
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { cut, drive, ts } from '../../../tests/harness/source-reader.mjs';
import * as W from '../../../src/app/lib/wire-frame';
import * as P2P from '../../../src/app/lib/p2p-crypto';
import { hex, installEnv, p256FromScalar, pattern, unhex } from './env';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const LK_WORKER = 'node_modules/livekit-client/dist/livekit-client.e2ee.worker.mjs';

/** UTF-16LE hex of a JS string — every unit, lone surrogates included. */
function utf16Hex(s: string): string {
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    b[2 * i] = s.charCodeAt(i) & 0xff;
    b[2 * i + 1] = s.charCodeAt(i) >> 8;
  }
  return hex(b);
}

function fromUtf16Hex(h: string): string {
  const b = unhex(h);
  let s = '';
  for (let i = 0; i < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
  return s;
}

const threw = (e: unknown) => ({ threw: e instanceof Error ? e.message : String(e) });
function attempt<T>(f: () => T): T | { threw: string } {
  try { return f(); } catch (e) { return threw(e); }
}
async function attemptAsync<T>(f: () => Promise<T>): Promise<T | { threw: string }> {
  try { return await f(); } catch (e) { return threw(e); }
}

// ── 1. The compact frame ────────────────────────────────────────────────────

const B64 = (n: number, salt = 0) => Buffer.from(pattern(n, salt)).toString('base64');
const run = (chars: number) => 'Q'.repeat(chars);

/** [label, text, appType?] — texts the packer meets. */
function packCases(): Array<[string, string, string | undefined]> {
  const blob = B64(300, 3);
  return [
    ['empty', '', undefined],
    ['plain with app type', 'hallo äöü 👋', 'msg_ack'],
    ['empty app type', 'x', ''],
    ['run of 63 stays text', `a ${run(63)} b`, undefined],
    ['run of 64 is bytes', `a ${run(64)} b`, undefined],
    ['run of 65 cut to 64', `a ${run(65)} b`, undefined],
    ['run of 67 cut to 64', `${run(67)}`, undefined],
    ['run with one =', `{"d":"${B64(50)}"}`, 'file'],
    ['run with two ==', `{"d":"${B64(49)}"}`, 'file'],
    ['= after a whole run is text', `${run(64)}=x`, undefined],
    ['three = take two', `${B64(49)}=`, undefined],
    ['non-canonical tail bits stay text', `${run(66)}R=`, undefined],
    ['file chunk', JSON.stringify({ type: 'file_chunk', id: 'f-1', seq: 3, data: blob }), 'file_chunk'],
    ['two runs', `${blob}|${B64(90, 9)}`, undefined],
    ['run next to non-ASCII', `ä${run(64)}ö`, undefined],
    ['lone high surrogate', `a\uD83Db${run(64)}`, undefined],
    ['lone low surrogate at end', `${run(64)}\uDC00`, undefined],
    ['pair is UTF-8', 'x😀y', undefined],
    ['BOM at start', '\uFEFFhallo', undefined],
    ['BOM after a run', `${run(64)}\uFEFFx`, undefined],
    ['control characters', 'a\u0000b\u001f\n', 'msg'],
    ['app type with lone surrogate', 'x', 'a\uD800'],
    ['app type 255 bytes', 'x', 'é'.repeat(127) + 'a'],
    ['app type 256 bytes', 'x', 'é'.repeat(128)],
  ];
}

/** [label, packed hex] — what a reader may be handed. */
const UNPACK_CASES: Array<[string, string]> = [
  ['empty', ''],
  ['type only', '00'],
  ['type truncated', '0561'],
  ['segment truncated', '00000a61'],
  ['unknown kind', '000300'],
  ['odd UTF-16', '0002030000 00'.replace(/ /g, '')],
  ['UTF-16 lone surrogate', '00020200d8'],
  ['length truncated', '000080'],
  ['length too long', '0000ffffffffff01'],
  ['length 2^32 wraps nowhere', '0000808080801061'],
  ['length 2^35 - 1', '0000ffffffff7f61'],
  ['bad UTF-8 overlong', '000002c080'],
  ['bad UTF-8 surrogate', '000003eda080'],
  ['bad UTF-8 above U+10FFFF', '000004f4908080'],
  ['bad UTF-8 truncated', '000002e282'],
  ['bad UTF-8 lone continuation', '00000180'],
  ['bad UTF-8 FF', '000003ff6162'],
  ['bad UTF-8 mixed', '000004e28261c3'],
  ['BOM kept in a segment', '000005efbbbf6869'],
  ['app type bad UTF-8', '02ff61000161'],
  ['base64 segment', '0001030102ff'],
  ['empty segments', '0000000100'],
];

const FRAME_TYPES: unknown[] = [0, 1, 3, 0x10, 0x11, 255, 256, -1, 1.5, NaN];
const DECODE_CASES: Array<[string, string]> = [
  ['too short', '0111'],
  ['unknown version', '021100'],
  ['Signal frame', '010300'],
  ['Olm frame', '0111aabb'],
];

function compactFrame() {
  const pack = packCases().map(([label, text, appType]) => {
    const packed = attempt(() => hex(W.packPlaintext(text, appType)));
    const checked = attempt(() => {
      const p = W.packPlaintextChecked(text, appType);
      return p ? hex(p) : null;
    });
    const back = typeof packed === 'string'
      ? attempt(() => {
          const u = W.unpackPlaintext(unhex(packed));
          return { textUtf16le: utf16Hex(u.text), appType: u.appType === null ? null : utf16Hex(u.appType) };
        })
      : null;
    return { label, textUtf16le: utf16Hex(text), appTypeUtf16le: appType === undefined ? null : utf16Hex(appType), packed, checked, back };
  });
  const unpack = UNPACK_CASES.map(([label, h]) => ({
    label,
    packed: h,
    got: attempt(() => {
      const u = W.unpackPlaintext(unhex(h));
      return { textUtf16le: utf16Hex(u.text), appType: u.appType === null ? null : utf16Hex(u.appType) };
    }),
  }));
  const encode = FRAME_TYPES.map((t) => ({ type: String(t), got: attempt(() => hex(W.encodeFrame(t as number, Uint8Array.of(0xaa, 0xbb)))) }));
  const decode = DECODE_CASES.map(([label, h]) => ({ label, frame: h, got: attempt(() => { const f = W.decodeFrame(unhex(h)); return { type: f.type, body: hex(f.body) }; }) }));
  const olmFrameType = [0, 1, 2, -1, 0.5].map((t) => ({ olmType: String(t), got: attempt(() => W.olmFrameType(t)) }));
  const olmTypeOfFrame = [0x10, 0x11, 1, 3, 0, 16.5].map((t) => ({ frameType: String(t), got: W.olmTypeOfFrame(t) }));
  return { pack, unpack, encode, decode, olmFrameType, olmTypeOfFrame };
}

// ── 2. The ECDH layer ───────────────────────────────────────────────────────

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

async function ecdhLayer() {
  const own = p256FromScalar(pattern(32, 80));
  const peer = p256FromScalar(pattern(32, 81));
  const ownPriv = await crypto.subtle.importKey('jwk', own.privateJwk, ECDH, true, ['deriveKey', 'deriveBits']);
  const peerPriv = await crypto.subtle.importKey('jwk', peer.privateJwk, ECDH, true, ['deriveKey']);
  const keyOwn = await P2P.deriveSessionKey(ownPriv, await P2P.importECDHPublicKey(peer.publicJwk));
  const keyPeer = await P2P.deriveSessionKey(peerPriv, await P2P.importECDHPublicKey(own.publicJwk));
  // The raw line key (the ECDH x coordinate) — node computes it to seal what
  // only a key holder could send (bad UTF-8, a byte order mark).
  const raw = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('jwk', peer.publicJwk, ECDH, true, []) }, ownPriv, 256);
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const holderSeal = async (plain: Uint8Array, iv: Uint8Array) => {
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, plain));
    return Buffer.concat([iv, ct]).toString('base64');
  };

  const ekCases: Array<[string, unknown]> = [
    ['valid', peer.publicJwk],
    ['valid with key_ops and ext', { key_ops: [], ext: true, ...peer.publicJwk }],
    ['a private key (d)', peer.privateJwk],
    ['key_ops not a list', { ...peer.publicJwk, key_ops: 'deriveKey' }],
    ['no kty', { crv: 'P-256', x: peer.publicJwk.x, y: peer.publicJwk.y }],
    ['kty OKP', { ...peer.publicJwk, kty: 'OKP' }],
    ['crv P-384', { ...peer.publicJwk, crv: 'P-384' }],
    ['off the curve', { ...peer.publicJwk, y: own.publicJwk.y }],
    ['short x', { ...peer.publicJwk, x: 'AAAA' }],
    ['no y', { kty: 'EC', crv: 'P-256', x: peer.publicJwk.x }],
    ['a string', 'ek'],
    ['null', null],
  ];
  const ek = [];
  for (const [label, jwk] of ekCases) {
    const got = await P2P.importECDHPublicKey(jwk as JsonWebKey).then(() => 'taken', () => 'refused');
    ek.push({ label, jwk: JSON.stringify(jwk), got });
  }

  const hello = await P2P.encryptMessage(keyOwn, 'hallo 😀');
  const lone = await P2P.encryptMessage(keyOwn, 'a\uD800b');
  const iv = pattern(12, 5);
  const reads: Array<[string, string]> = [
    ['as written', hello],
    ['white space inside', `${hello.slice(0, 10)} \n\t${hello.slice(10)}`],
    ['padding dropped', hello.replace(/=+$/, '')],
    ['base64url alphabet', hello.replace(/\+/g, '-').replace(/\//g, '_')],
    ['one byte flipped', Buffer.from(Buffer.from(hello, 'base64').map((b, i) => (i === 20 ? b ^ 1 : b))).toString('base64')],
    ['cut to iv + 15', Buffer.from(hello, 'base64').subarray(0, 27).toString('base64')],
    ['empty', ''],
    ['4n+1 characters', 'AAAAA'],
    ['a lone surrogate was sent', lone],
    ['bad UTF-8 from the key holder', await holderSeal(Uint8Array.of(0x68, 0xff, 0xc0, 0x80, 0xe2, 0x82), iv)],
    ['a leading byte order mark', await holderSeal(Uint8Array.of(0xef, 0xbb, 0xbf, 0x68, 0x69), iv)],
    ['two byte order marks', await holderSeal(Uint8Array.of(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x68), iv)],
  ];
  const decrypt = [];
  for (const [label, encoded] of reads) {
    const got = await attemptAsync(async () => utf16Hex(await P2P.decryptMessage(keyPeer, encoded)));
    decrypt.push({ label, encoded, got: typeof got === 'string' ? got : { threw: true } });
  }
  return { ownPrivateJwk: own.privateJwk, peerPrivateJwk: peer.privateJwk, sessionKeyHex: hex(raw), ek, encrypted: { hello, lone }, decrypt };
}

// ── 3. The media keys ───────────────────────────────────────────────────────

type KeyInfo = { key: CryptoKey; participantIdentity?: string; keyIndex?: number };

async function livekitFrameKey() {
  const lk = await import('livekit-client');
  const provCut = cut('src/app/lib/livekit-manager.ts', (n: import('typescript').Node) => ts.isClassDeclaration(n) && n.name?.text === 'PerParticipantKeyProvider');
  if (!provCut.node) throw new Error('p2p-frames: PerParticipantKeyProvider is gone from livekit-manager.ts');
  const Provider = drive(provCut.text, { BaseKeyProvider: lk.BaseKeyProvider }, { strict: true, name: 'livekit-manager.ts' }).value as new () => {
    setKeyForParticipant(identity: string, key: Uint8Array): Promise<void>;
    getOptions(): { ratchetSalt: string; keySize: number };
    on(e: string, f: (k: KeyInfo) => void): void;
  };
  const awaiter = drive(cut(LK_WORKER, '__awaiter').text, {}, { strict: true, name: 'livekit-e2ee-worker.ts' }).value;
  const getAlgoOptions = drive(cut(LK_WORKER, 'getAlgoOptions').text, {}, { strict: true, name: 'livekit-e2ee-worker.ts' }).value;
  const deriveKeys = drive(cut(LK_WORKER, 'deriveKeys').text, { __awaiter: awaiter, getAlgoOptions, ENCRYPTION_ALGORITHM: 'AES-GCM' }, { strict: true, name: 'livekit-e2ee-worker.ts' }).value as
    (m: CryptoKey, o: unknown) => Promise<{ encryptionKey: CryptoKey }>;

  const out = [];
  for (const [label, raw] of [['sender key A', pattern(32, 90)], ['sender key B', pattern(32, 91)]] as const) {
    const provider = new Provider();
    const material = await new Promise<KeyInfo>((resolve) => {
      provider.on('setKey', resolve);
      void provider.setKeyForParticipant('device-1', raw);
    });
    const { encryptionKey } = await deriveKeys(material.key, provider.getOptions());
    const iv = pattern(12, 7);
    const plain = pattern(40, 8);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encryptionKey, plain));
    out.push({ label, rawHex: hex(raw), participant: material.participantIdentity, ivHex: hex(iv), plainHex: hex(plain), ctHex: hex(ct), options: provider.getOptions() });
  }
  return out;
}

type Frame = { data: ArrayBuffer };
let workerRun = 0;

/** The mesh worker as it runs: a stand-in `self`, the real transform over web streams. */
async function meshWorker() {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, 'self');
  const listeners: Array<(e: { data: unknown }) => Promise<void> | void> = [];
  const fake: Record<string, unknown> = { addEventListener: (_t: string, f: (e: { data: unknown }) => Promise<void>) => listeners.push(f) };
  Object.defineProperty(g, 'self', { value: fake, configurable: true, writable: true });
  try {
    await import(`${pathToFileURL(path.join(ROOT, 'src/app/lib/e2ee-worker.ts')).href}?run=${++workerRun}`);
  } finally {
    if (had) Object.defineProperty(g, 'self', had); else delete g.self;
  }
  const onTransform = fake.onrtctransform as (e: unknown) => void;
  const transform = async (operation: 'encrypt' | 'decrypt', frames: Uint8Array[]): Promise<string[]> => {
    const got: string[] = [];
    let done!: () => void;
    const closed = new Promise<void>((r) => { done = r; });
    const readable = new ReadableStream<Frame>({
      start(c) {
        for (const f of frames) c.enqueue({ data: f.slice().buffer });
        c.close();
      },
    });
    const writable = new WritableStream<Frame>({ write(f) { got.push(hex(new Uint8Array(f.data))); }, close() { done(); } });
    onTransform({ transformer: { readable, writable, options: { operation } } });
    await closed;
    return got;
  };
  const setKey = async (key: Uint8Array) => { for (const l of listeners) await l({ data: { type: 'setKey', keyData: key } }); };

  const media = [pattern(30, 1), pattern(1, 2), pattern(200, 3)];
  const steps: Array<Record<string, unknown>> = [];
  const step = async (label: string, operation: 'encrypt' | 'decrypt', frames: Uint8Array[]) => {
    const out = await transform(operation, frames);
    steps.push({ label, operation, in: frames.map(hex), out });
    return out;
  };
  await step('no key yet: nothing leaves', 'encrypt', media);
  await step('no key yet: frames pass as they came', 'decrypt', media);
  const keyA = pattern(32, 60);
  await setKey(keyA);
  steps.push({ label: 'key A set', setKey: hex(keyA) });
  const sealed = await step('three frames sealed under key A', 'encrypt', media);
  const s0 = unhex(sealed[0]);
  const flipped = Uint8Array.from(s0, (b, i) => (i === 14 ? b ^ 1 : b));
  await step('read under key A: sealed, flipped, short', 'decrypt', [...sealed.map(unhex), flipped, s0.subarray(0, 27), new Uint8Array(0)]);
  const keyB = pattern(32, 61);
  await setKey(keyB);
  steps.push({ label: 'key B set: the counter starts again', setKey: hex(keyB) });
  await step('a frame of key A under key B is dropped', 'decrypt', [s0]);
  await step('the first frame under key B', 'encrypt', [media[0]]);
  return steps;
}

export async function build() {
  const env = installEnv('p2p-frames');
  try {
    return {
      format: 'p2p-frames',
      sources: [
        'src/app/lib/wire-frame.ts',
        'src/app/lib/p2p-crypto.ts',
        'src/app/lib/livekit-manager.ts (PerParticipantKeyProvider, cut and run) + livekit-client e2ee worker (deriveKeys, cut and run)',
        'src/app/lib/e2ee-worker.ts (run as the worker)',
      ],
      note: 'Texts as UTF-16LE hex (lone surrogates included). packed = hex of packPlaintext, checked = packPlaintextChecked (null = proof on the whole failed, the sender takes the old text format), back = unpackPlaintext of packed. A call that throws is {threw: message}; decrypt gives {threw: true} (WebCrypto and the core name their refusal differently). ECDH: session key = x of ECDH(own, peer) used as the AES-256-GCM key; decrypt reads with forgiving atob and TextDecoder (U+FFFD, one leading BOM dropped). LiveKit: HKDF-SHA-256(raw, salt "LKFrameEncryptionKey", info 128 zero bytes) → AES-256-GCM key, shown by ctHex = AES-GCM(key, iv, plain). Mesh: frame = iv(12: u32 BE counter from 0 at each setKey ‖ 8 random) ‖ AES-GCM ct ‖ tag; decrypt passes a frame shorter than 28 bytes (and every frame while no key is set) as it came.',
      compact: compactFrame(),
      ecdh: await ecdhLayer(),
      livekit: await livekitFrameKey(),
      mesh: await meshWorker(),
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

/** The app's readers over the file: every packed text unpacks to its text, every frame decodes. */
export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  for (const c of doc.compact.pack) {
    if (typeof c.packed !== 'string') continue;
    const u = attempt(() => W.unpackPlaintext(unhex(c.packed as string)));
    if ('threw' in u) { bad.push(`p2p-frames: ${c.label} does not unpack`); continue; }
    if (utf16Hex(u.text) !== (c.back as { textUtf16le: string }).textUtf16le) bad.push(`p2p-frames: ${c.label} unpacks to another text`);
    if (c.checked !== null && typeof c.checked === 'string' && fromUtf16Hex(c.textUtf16le) !== u.text) bad.push(`p2p-frames: ${c.label} passed the proof but changed`);
  }
  for (const c of doc.compact.encode) {
    if (typeof c.got !== 'string') continue;
    const f = attempt(() => W.decodeFrame(unhex(c.got as string)));
    if ('threw' in f || f.type !== Number(c.type)) bad.push(`p2p-frames: frame of type ${c.type} does not decode`);
  }
  return bad;
}
