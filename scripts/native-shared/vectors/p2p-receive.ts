/**
 * The P2P line's receive rules (N2 step "P2P and calls", third part): what
 * `decryptForConn` does with a frame before and after a session opens it,
 * written from the web app's own code (`src/app/lib/p2p-receive.ts`).
 *
 *  1. read: which way a frame opens — binary (Olm types 0x10/0x11 or Signal,
 *     both packed), the Olm text envelope (checked, its body read with
 *     `atob`), the Signal text envelope, everything else as ECDH — or how it
 *     is refused.
 *  2. gate: whether an ECDH frame may be opened on a line in each state
 *     (2943 G MED 8: none after a Signal/Olm frame; 2912w: on a line with a
 *     session only the introduction), and the ciphertext as `String()` gives it.
 *  3. opened: what an opened frame says — a packed plaintext (app type, else
 *     the chat envelope `sig`), an Olm text (TextDecoder, then `_st`/`_sp`), a
 *     Signal text (`_st`/`_sp`, else the envelope itself).
 *  4. ecdh: whole frames on a line key from two fixed P-256 scalars — as
 *     sealed, under another line's key, forged, replayed, and on lines whose
 *     state refuses them.
 *
 * Every answer is recorded as the app gives it; a call that throws is
 * `{ threw: <message> }` for the rule's own refusals and `{ threw: true }`
 * for the platform's (JSON, `atob`, the frame reader, a failed opening), which
 * word the same refusal differently.
 */
import * as R from '../../../src/app/lib/p2p-receive';
import * as P2P from '../../../src/app/lib/p2p-crypto';
import { encodeFrame, packPlaintext } from '../../../src/app/lib/wire-frame';
import { hex, installEnv, p256FromScalar, pattern, utf8 } from './env';

/** The rule's own refusals; any other message is the platform's. */
export const RULE_REFUSALS = [
  'malformed olm envelope',
  'ECDH frame after Signal on this channel',
  'No session key',
  'ECDH frame on a Signal line dropped (fail-closed)',
];

/** A refusal: the rule's own by its message, the platform's (JSON, `atob`, a failed opening) as `true`. */
const threw = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return { threw: RULE_REFUSALS.includes(m) ? m : true };
};

/** JSON with sorted members — the files are written that way. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

type Raw = { text: string } | { hex: string };
const rawOf = (r: Raw): string | Uint8Array => ('text' in r ? r.text : new Uint8Array(Buffer.from(r.hex, 'hex')));

function frameJson(f: R.LineFrame) {
  switch (f.kind) {
    case 'olm': return { kind: f.kind, olmType: f.olmType, bodyHex: hex(f.body), packed: f.packed };
    case 'signal': return { kind: f.kind, frameType: f.frameType, bodyHex: hex(f.body) };
    default: return { kind: f.kind, outer: JSON.stringify(f.outer) };
  }
}

/** An opened frame as JSON: a text that is not there (`_sp` missing) is `noText`. */
function openedJson(o: R.OpenedLineFrame) {
  return { ...(o.text === undefined ? { noText: true } : { text: o.text }), innerMsg: o.innerMsg };
}

// ── 1. read ─────────────────────────────────────────────────────────────────

function read() {
  const body = pattern(40, 140);
  const t = (text: string): Raw => ({ text });
  const b = (bytes: Uint8Array): Raw => ({ hex: hex(bytes) });
  const cases: Array<[string, Raw]> = [
    ['binary Olm pre-key', b(encodeFrame(0x10, body))],
    ['binary Olm normal', b(encodeFrame(0x11, body))],
    ['binary Signal normal', b(encodeFrame(1, body))],
    ['binary Signal pre-key', b(encodeFrame(3, body))],
    ['binary, an unknown type is Signal', b(encodeFrame(0x12, body))],
    ['binary, empty body', b(encodeFrame(0x11, new Uint8Array(0)))],
    ['binary, empty', b(new Uint8Array(0))],
    ['binary, one byte', b(Uint8Array.of(1))],
    ['binary, another version', b(Uint8Array.of(9, 1, 1, 2, 3))],
    ['olm envelope pre-key', t(JSON.stringify({ t: 'olm', type: 0, body: Buffer.from(body).toString('base64') }))],
    ['olm envelope normal, members in another order', t(JSON.stringify({ body: 'AQID', type: 1, t: 'olm', extra: [1] }))],
    ['olm envelope, forgiving atob (white space, no padding)', t(JSON.stringify({ t: 'olm', type: 1, body: ' AQ ID\nBA ' }))],
    ['olm envelope, empty body', t(JSON.stringify({ t: 'olm', type: 1, body: '' }))],
    ['olm envelope, type 2', t(JSON.stringify({ t: 'olm', type: 2, body: 'AQID' }))],
    ['olm envelope, type "1"', t(JSON.stringify({ t: 'olm', type: '1', body: 'AQID' }))],
    ['olm envelope, type 1.0 in the text', t('{"t":"olm","type":1.0,"body":"AQID"}')],
    ['olm envelope, no body', t(JSON.stringify({ t: 'olm', type: 1 }))],
    ['olm envelope, body a list', t(JSON.stringify({ t: 'olm', type: 1, body: [1, 2] }))],
    ['olm envelope, body not base64', t(JSON.stringify({ t: 'olm', type: 1, body: 'A*B' }))],
    ['olm envelope, body 4n+1 characters', t(JSON.stringify({ t: 'olm', type: 1, body: 'AAAAA' }))],
    ['olm envelope, base64url alphabet', t(JSON.stringify({ t: 'olm', type: 1, body: 'A-_B' }))],
    ['signal envelope', t(JSON.stringify({ t: 'sig', type: 3, body: 'MwgB' }))],
    ['signal envelope without members', t(JSON.stringify({ t: 'sig' }))],
    ['ECDH introduction', t(JSON.stringify({ t: 'id', ct: 'AAAA' }))],
    ['ECDH untagged', t(JSON.stringify({ ct: 'AAAA' }))],
    ['ECDH with another tag', t(JSON.stringify({ t: 'call', ct: 'AAAA', x: { y: null } }))],
    ['t a number', t(JSON.stringify({ t: 7, ct: 'AAAA' }))],
    ['t "OLM"', t(JSON.stringify({ t: 'OLM', type: 1, body: 'AQID' }))],
    ['a list', t('[1,2]')],
    ['a number', t('7')],
    ['a string', t('"olm"')],
    ['true', t('true')],
    ['null', t('null')],
    ['not JSON', t('{"t":')],
    ['empty text', t('')],
    ['a lone surrogate escaped', t('{"t":"id","ct":"\\ud800"}')],
    ['a duplicate member: the last wins', t('{"t":"olm","t":"id","ct":"AAAA"}')],
  ];
  return cases.map(([label, raw]) => {
    let got;
    try { got = frameJson(R.readLineFrame(rawOf(raw))); } catch (e) { got = threw(e); }
    return { label, raw, got };
  });
}

// ── 2. gate ─────────────────────────────────────────────────────────────────

function gate() {
  const states: R.LineState[] = [];
  for (const signalProven of [false, true]) for (const sessionKey of [false, true]) for (const signalSession of [false, true]) states.push({ signalProven, sessionKey, signalSession });
  const outers: Array<[string, unknown]> = [
    ['introduction', { t: 'id', ct: 'AAAA' }],
    ['another tag', { t: 'call', ct: 'AAAA' }],
    ['untagged', { ct: 'AAAA' }],
    ['a Signal envelope without a cipher', { t: 'sig', type: 3, body: 'MwgB' }],
    ['ct a number', { t: 'id', ct: 5 }],
    ['ct a big number', { t: 'id', ct: 1.5e21 }],
    ['ct a fraction', { t: 'id', ct: 0.1 }],
    ['ct missing', { t: 'id' }],
    ['ct null', { t: 'id', ct: null }],
    ['ct true', { t: 'id', ct: true }],
    ['ct an object', { t: 'id', ct: { a: 1 } }],
    ['ct a list', { t: 'id', ct: [1, 'b', null, [2]] }],
    ['ct an empty list', { t: 'id', ct: [] }],
    ['a list', [1, 2]],
    ['a number', 7],
    ['a string', 'AAAA'],
  ];
  const out = [];
  for (const [label, outer] of outers) {
    for (const state of states) {
      let got;
      try { got = { ct: R.ecdhCiphertext(state, outer) }; } catch (e) { got = threw(e); }
      out.push({ label, outer: JSON.stringify(outer), state, got });
    }
  }
  return out;
}

// ── 3. opened ───────────────────────────────────────────────────────────────

const TEXTS: Array<[string, string]> = [
  ['plain text', 'hallo 😀'],
  ['an embedded app type', JSON.stringify({ _st: 'call', _sp: '{"_t":"call","action":"offer"}' })],
  ['app type with members in another order', JSON.stringify({ _sp: 'x', z: 1, _st: 'id' })],
  ['_sp missing', JSON.stringify({ _st: 'id' })],
  ['_sp a number', JSON.stringify({ _st: 'id', _sp: 5 })],
  ['_sp an object', JSON.stringify({ _st: 'id', _sp: { b: 1, a: [2] } })],
  ['_sp null', JSON.stringify({ _st: 'id', _sp: null })],
  ['_st empty', JSON.stringify({ _st: '', _sp: 'x' })],
  ['_st 0', JSON.stringify({ _st: 0, _sp: 'x' })],
  ['_st 1', JSON.stringify({ _st: 1, _sp: 'x' })],
  ['_st true', JSON.stringify({ _st: true, _sp: 'x' })],
  ['_st false', JSON.stringify({ _st: false, _sp: 'x' })],
  ['_st an object', JSON.stringify({ _st: { a: 1 }, _sp: 'x' })],
  ['_st a list', JSON.stringify({ _st: [], _sp: 'x' })],
  ['_st null', JSON.stringify({ _st: null, _sp: 'x' })],
  ['JSON without _st', JSON.stringify({ text: 'hallo' })],
  ['null', 'null'],
  ['a number', '5'],
  ['a string', '"_st"'],
  ['a list', '[{"_st":"id"}]'],
  ['empty', ''],
  ['an escaped lone surrogate in _sp', '{"_st":"msg","_sp":"a\\ud800b"}'],
];

function opened() {
  const packed: Array<[string, Uint8Array]> = [
    ['untagged', packPlaintext('hallo 😀')],
    ['tagged id', packPlaintext('{"deviceId":"AL-A"}', 'id')],
    ['tagged call', packPlaintext('{"_t":"call","action":"hangup"}', 'call')],
    ['a lone surrogate', packPlaintext('a\uD800b', 'msg')],
    ['not packed', Uint8Array.of(0xff, 0xff, 0xff)],
    ['empty', new Uint8Array(0)],
  ];
  const at = (f: () => R.OpenedLineFrame) => { try { return openedJson(f()); } catch (e) { return threw(e); } };
  const outer = { t: 'sig', type: 1, body: 'MwgB', z: [true] };
  const olmBytes: Array<[string, Uint8Array]> = [
    ...TEXTS.map(([l, s]): [string, Uint8Array] => [l, utf8(s)]),
    ['bad UTF-8', Uint8Array.of(0x7b, 0xff, 0xc0, 0x80, 0x7d)],
    ['a leading byte order mark', Uint8Array.of(0xef, 0xbb, 0xbf, ...utf8('{"_st":"id","_sp":"x"}'))],
    ['two byte order marks', Uint8Array.of(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61)],
  ];
  return {
    packed: packed.map(([label, bytes]) => ({ label, hex: hex(bytes), got: at(() => R.openedPacked(bytes)) })),
    olmText: olmBytes.map(([label, bytes]) => ({ label, hex: hex(bytes), got: at(() => R.openedOlmText(bytes)) })),
    signalText: {
      outer: JSON.stringify(outer),
      cases: TEXTS.map(([label, text]) => ({ label, text, got: at(() => R.openedSignalText(text, outer)) })),
    },
  };
}

// ── 4. ecdh: whole frames ───────────────────────────────────────────────────

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

/** decryptForConn's ECDH way, as `p2p-manager.ts` runs it. */
async function receive(key: P2P.P2pSessionKey | null, line: R.LineState, raw: string) {
  try {
    const frame = R.readLineFrame(raw);
    if (frame.kind !== 'ecdh' && frame.kind !== 'signal-text') return { way: frame.kind };
    const ct = R.ecdhCiphertext(line, frame.outer);
    return openedJson({ text: await P2P.decryptMessage(key!, ct), innerMsg: frame.outer });
  } catch (e) {
    return threw(e);
  }
}

async function ecdh() {
  const own = p256FromScalar(pattern(32, 150));
  const peer = p256FromScalar(pattern(32, 151));
  const third = p256FromScalar(pattern(32, 152));
  const imp = (jwk: JsonWebKey) => crypto.subtle.importKey('jwk', jwk, ECDH, true, ['deriveKey', 'deriveBits']);
  const keyOwn = await P2P.deriveSessionKey(await imp(own.privateJwk), await P2P.importECDHPublicKey(peer.publicJwk));
  const keyPeer = await P2P.deriveSessionKey(await imp(peer.privateJwk), await P2P.importECDHPublicKey(own.publicJwk));
  const keyThird = await P2P.deriveSessionKey(await imp(third.privateJwk), await P2P.importECDHPublicKey(peer.publicJwk));

  const intro = await P2P.sealEcdhFrame(keyPeer, '{"deviceId":"AL-B","displayName":"Bea"}', 'id');
  const untagged = await P2P.sealEcdhFrame(keyPeer, 'hallo 😀');
  const call = await P2P.sealEcdhFrame(keyPeer, '{"_t":"call","action":"offer"}', 'call');
  const fromThird = await P2P.sealEcdhFrame(keyThird, '{"deviceId":"AL-B"}', 'id');
  const introCt = JSON.parse(intro).ct as string;
  const flipped = Buffer.from(introCt, 'base64');
  flipped[20] ^= 1;
  const open: R.LineState = { signalProven: false, sessionKey: true, signalSession: false };
  const onSession: R.LineState = { signalProven: false, sessionKey: true, signalSession: true };
  const proven: R.LineState = { signalProven: true, sessionKey: true, signalSession: true };
  const cases: Array<[string, R.LineState, string, boolean?]> = [
    ['introduction', open, intro],
    ['untagged', open, untagged],
    ['call', open, call],
    ['replayed: the same introduction again (the layer has no counter)', open, intro],
    ['introduction on a line with a session (the peer may not have converged)', onSession, intro],
    ['untagged on a line with a session (fail-closed)', onSession, untagged],
    ['call on a line with a session (fail-closed)', onSession, call],
    ['introduction after a Signal frame on the channel', proven, intro],
    ['introduction without a line key', { signalProven: false, sessionKey: false, signalSession: false }, intro, true],
    ['wrong session: sealed on another line', open, fromThird],
    ['forged: one ciphertext byte flipped', open, JSON.stringify({ t: 'id', ct: flipped.toString('base64') })],
    ['forged: the tag cut', open, JSON.stringify({ t: 'id', ct: Buffer.from(introCt, 'base64').subarray(0, -1).toString('base64') })],
    ['forged: the tag moved to "call" (the tag is not sealed)', open, JSON.stringify({ t: 'call', ct: introCt })],
    ['forged: the tag dropped', open, JSON.stringify({ ct: introCt })],
    ['forged: a Signal envelope around the ct', open, JSON.stringify({ t: 'sig', ct: introCt })],
    ['ct a number', open, JSON.stringify({ t: 'id', ct: 5 })],
  ];
  const out = [];
  for (const [label, line, raw, noKey] of cases) out.push({ label, line, raw, got: await receive(noKey ? null : keyOwn, line, raw) });
  return { ownD: own.privateJwk.d, peerPublic: peer.publicJwk, cases: out };
}

export async function build() {
  const env = installEnv('p2p-receive');
  try {
    return {
      format: 'p2p-receive',
      sources: ['src/app/lib/p2p-receive.ts (lifted out of p2p-manager.ts: decryptForConn)'],
      note: 'raw: {text} or {hex} as it came over the data channel or a relay. read.got: {kind:"olm",olmType,bodyHex,packed} | {kind:"signal",frameType,bodyHex} | {kind:"signal-text"|"ecdh",outer:<JSON text>} | {threw}. gate: the ECDH ciphertext as String() gives it, or the refusal, for every line state. opened: {text, innerMsg} ({noText:true} where _sp is missing). ecdh: whole frames through read, gate and the line key derived from ownD and peerPublic; a failed opening is the platform\'s refusal. threw: the message of one of ruleRefusals, or true for the platform\'s refusal.',
      ruleRefusals: RULE_REFUSALS,
      read: read(),
      gate: gate(),
      opened: opened(),
      ecdh: await ecdh(),
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

/** The app's rule over the file: every case gives the same answer again. */
export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  const same = (a: unknown, b: unknown) => {
    const t = (v: any) => canon(v);
    return t(a) === t(b);
  };
  for (const c of doc.read) {
    let got;
    try { got = frameJson(R.readLineFrame(rawOf(c.raw))); } catch (e) { got = threw(e); }
    if (!same(got, c.got)) bad.push(`p2p-receive: read ${c.label}`);
  }
  for (const c of doc.gate) {
    let got;
    try { got = { ct: R.ecdhCiphertext(c.state, JSON.parse(c.outer)) }; } catch (e) { got = threw(e); }
    if (!same(got, c.got)) bad.push(`p2p-receive: gate ${c.label}`);
  }
  return bad;
}

/**
 * `p2p-receive-core.json`, the other way: ECDH frames the core sealed on a
 * line key and plaintexts it packed (`core/examples/p2p_receive_vectors.rs`),
 * received with the app's own rule and line key.
 */
export const core = {
  async build() {
    const { readFileSync } = await import('node:fs');
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/p2p-receive-core.json', import.meta.url), 'utf-8'));
  },
  async check(doc: { ownD: string; peerPublic: JsonWebKey; ownPublic: JsonWebKey; frames: Array<{ label: string; raw: string; want: unknown }>; packed: Array<{ label: string; hex: string; want: unknown }> }): Promise<string[]> {
    const bad: string[] = [];
    const { kty, crv, x, y } = doc.ownPublic;
    const own = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d: doc.ownD }, ECDH, true, ['deriveKey', 'deriveBits']);
    const key = await P2P.deriveSessionKey(own, await P2P.importECDHPublicKey(doc.peerPublic));
    const line: R.LineState = { signalProven: false, sessionKey: true, signalSession: false };
    for (const f of doc.frames) {
      if (canon(await receive(key, line, f.raw)) !== canon(f.want)) bad.push(`p2p-receive-core: frame ${f.label}`);
    }
    for (const p of doc.packed) {
      const got = openedJson(R.openedPacked(new Uint8Array(Buffer.from(p.hex, 'hex'))));
      if (canon(got) !== canon(p.want)) bad.push(`p2p-receive-core: packed ${p.label}`);
    }
    return bad;
  },
};
