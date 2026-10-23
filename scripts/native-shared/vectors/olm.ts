/**
 * Olm vectors (N1, 3640g): the 1:1 line on vodozemac as the web app puts it
 * on the wire. The Olm bytes come from the core's own WebAssembly module —
 * the one the app loads (`src/app/lib/core/wasm/`), with its randomness from
 * the seeded stream, so the file is the same on every run; the envelopes come
 * from the app's own functions and shapes:
 *
 *   inbox   `{olm_message:{type, body}}` — `olm/one-to-one.ts` (house sync,
 *           sender-key share); body = standard base64.
 *   relay   `{t:'olm', type, body}` — `olm/sessions.ts` `olmEncryptText`,
 *           sent by `p2p-manager.ts` `encryptForRelay`; a tagged payload is
 *           wrapped as `{_st:<app type>, _sp:<text>}` inside.
 *   frame   the data channel's binary frame `[0x01][0x10|0x11][Olm body]`
 *           (`wire-frame.ts` `encodeFrame`/`olmFrameType`) around the packed
 *           plaintext (`packPlaintext`: app type, then text / base64 /
 *           UTF-16 segments).
 *
 * The native core must open every message of `line` in order with the given
 * pickles (Bob's account opens the first, pre-key message; then each side's
 * session reads the other's) to exactly the given plaintext and app type, and
 * must read the sender's identity key out of the pre-key message.
 */
import { readFileSync } from 'node:fs';
import { loadOlm, useOlmBytesForTests, OLM_PRE_KEY } from '../../../src/app/lib/olm/index';
import { decodeFrame, encodeFrame, olmFrameType, olmTypeOfFrame, packPlaintext, unpackPlaintext } from '../../../src/app/lib/wire-frame';
import { b64, hex, installEnv, pattern, unb64, unhex } from './env';

const WASM = new URL('../../../src/app/lib/core/wasm/aregoland_core_bg.wasm', import.meta.url);

/** Pickle keys: 32 bytes each, fixed. */
const ALICE_PICKLE_KEY = pattern(32, 60);
const BOB_PICKLE_KEY = pattern(32, 61);

type Envelope = 'inbox' | 'relay' | 'frame';
interface Step { from: 'alice' | 'bob'; envelope: Envelope; appType: string | null; text: string }

/**
 * The line, in order. Texts chosen to reach every segment kind of the packed
 * plaintext: plain UTF-8 (umlauts), a base64 run (a photo-like blob) and a
 * lone UTF-16 surrogate.
 */
const LINE: Step[] = [
  { from: 'alice', envelope: 'inbox', appType: null, text: JSON.stringify({ t: 'space_sync', space: 'vektor-haus', rev: 1 }) },
  { from: 'bob', envelope: 'relay', appType: 'msg_ack', text: JSON.stringify(['m-0001']) },
  { from: 'alice', envelope: 'frame', appType: null, text: JSON.stringify({ _t: 'msg', id: 'm-0002', text: 'Grüße aus Köln – ein Test äöüß', at: 1792584000000 }) },
  { from: 'alice', envelope: 'frame', appType: 'file', text: JSON.stringify({ id: 'a-1', i: 0, d: b64(pattern(96, 7)) }) },
  { from: 'bob', envelope: 'frame', appType: null, text: `einzelne Hälfte \ud83d endet` },
  { from: 'bob', envelope: 'inbox', appType: null, text: 'zurück über den Briefkasten' },
];

const wrap = (appType: string | null, text: string): string => (appType ? JSON.stringify({ _st: appType, _sp: text }) : text);

const utf16le = (s: string): string => {
  const out = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) out.writeUInt16LE(s.charCodeAt(i), 2 * i);
  return out.toString('hex');
};
const fromUtf16le = (h: string): string => {
  const b = Buffer.from(h, 'hex');
  let s = '';
  for (let i = 0; i < b.length; i += 2) s += String.fromCharCode(b.readUInt16LE(i));
  return s;
};
const isWellFormed = (s: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

export async function build() {
  const env = installEnv('olm');
  try {
    useOlmBytesForTests(new Uint8Array(readFileSync(WASM)));
    const olm = await loadOlm();
    const alice = new olm.OlmAccount();
    const bob = new olm.OlmAccount();
    const bobFallback = bob.generateFallbackKey()!;
    const accounts = {
      alice: { pickle: alice.pickle(ALICE_PICKLE_KEY), pickleKeyHex: hex(ALICE_PICKLE_KEY), curve25519: alice.curve25519Key(), ed25519: alice.ed25519Key() },
      bob: { pickle: bob.pickle(BOB_PICKLE_KEY), pickleKeyHex: hex(BOB_PICKLE_KEY), curve25519: bob.curve25519Key(), ed25519: bob.ed25519Key(), fallbackKey: bobFallback },
    };
    const aliceSession = alice.createOutboundSession(bob.curve25519Key(), bobFallback);
    let bobSession: ReturnType<typeof alice.createOutboundSession> | null = null;
    const line = [];
    for (const step of LINE) {
      const session = step.from === 'alice' ? aliceSession : bobSession!;
      let wire: unknown;
      let type: number;
      let bodyB64: string;
      if (step.envelope === 'frame') {
        const packed = packPlaintext(step.text, step.appType ?? undefined);
        const m = session.encrypt(packed);
        type = m.messageType;
        bodyB64 = b64(m.body);
        wire = { frameHex: hex(encodeFrame(olmFrameType(m.messageType), m.body)), packedHex: hex(packed) };
      } else {
        const m = session.encrypt(new TextEncoder().encode(step.envelope === 'relay' ? wrap(step.appType, step.text) : step.text));
        type = m.messageType;
        bodyB64 = b64(m.body);
        wire = step.envelope === 'inbox'
          ? { json: JSON.stringify({ olm_message: { type, body: bodyB64 } }) }
          : { json: JSON.stringify({ t: 'olm', type, body: bodyB64 }) };
      }
      // The other side reads it, so the line goes on as it would live. Its
      // session as it stood before reading goes into the vector: Olm draws a
      // new ratchet key at each turn, so a reader cannot rebuild it.
      const body = unb64(bodyB64);
      let receiverBefore: string | null = null;
      if (step.from === 'alice' && !bobSession) {
        const inbound = bob.createInboundSession(alice.curve25519Key(), body);
        bobSession = inbound.takeSession()!;
      } else {
        const receiver = step.from === 'alice' ? bobSession! : aliceSession;
        receiverBefore = receiver.pickle(step.from === 'alice' ? BOB_PICKLE_KEY : ALICE_PICKLE_KEY);
        receiver.decrypt(type, body);
      }
      // The text also as UTF-16LE hex: a JavaScript string may hold a lone
      // surrogate (message 4 does), which JSON readers outside JavaScript
      // refuse — there `text` is left out and only `textUtf16le` stands.
      const { text, ...rest } = step;
      line.push({ ...rest, ...(isWellFormed(text) ? { text } : {}), textUtf16le: utf16le(text), type, receiverBefore, ...(wire as object) });
    }
    return {
      format: 'olm',
      sources: ['core/src/olm.rs (via src/app/lib/core/wasm)', 'src/app/lib/olm/sessions.ts', 'src/app/lib/olm/one-to-one.ts', 'src/app/lib/wire-frame.ts', 'src/app/lib/p2p-manager.ts (encryptForConn, encryptForRelay)'],
      note: 'Olm v1 (vodozemac 0.11.1). Pickles: vodozemac encrypted pickles under the 32-byte key given in hex. Message 0 is Bob opening an inbound session from the pre-key message with his account and Alice\'s curve25519 key; every later message is read by the receiving side\'s session as it stood before it (receiverBefore, a session pickle under the receiver\'s key; Olm draws a new ratchet key at each turn, so a reader cannot rebuild that state from the start). All receiver states share one session id, the one message 0 opens. inbox = JSON {olm_message:{type,body}}; relay = JSON {t:"olm",type,body} whose plaintext is {_st:appType,_sp:text} when appType is set, else text; frame = hex of [0x01][0x10+type][body] whose plaintext is packPlaintext(text, appType), given as packedHex (wire-frame.ts: u8 len + app type, then segments kind u8 | varint len | bytes; kind 0 text UTF-8, 1 base64 run as raw bytes, 2 UTF-16LE units). body = standard base64 with padding. textUtf16le = the text as UTF-16LE hex (always); text = the same as a string, left out where it holds a lone surrogate.',
      accounts,
      // The sessions after the line, for a reader that wants to go on from there.
      after: { alice: aliceSession.pickle(ALICE_PICKLE_KEY), bob: bobSession!.pickle(BOB_PICKLE_KEY) },
      line,
    };
  } finally {
    env.restore();
  }
}

/**
 * `olm-core.json`, the other way (3640g): a line the native core wrote
 * (`core/examples/olm_vectors.rs`), committed once — vodozemac draws from the
 * system there, so it cannot be regenerated byte for byte. It passes through
 * the writer unchanged and is opened by the same `check` as `olm.json`, with
 * the web app's functions: so `pnpm build` proves the web reads the core.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/olm-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => check(doc),
};

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  useOlmBytesForTests(new Uint8Array(readFileSync(WASM)));
  const olm = await loadOlm();
  const keyOf = { alice: unhex(doc.accounts.alice.pickleKeyHex), bob: unhex(doc.accounts.bob.pickleKeyHex) };
  const alice = olm.OlmAccount.fromPickle(doc.accounts.alice.pickle, keyOf.alice);
  const bob = olm.OlmAccount.fromPickle(doc.accounts.bob.pickle, keyOf.bob);
  if (alice.curve25519Key() !== doc.accounts.alice.curve25519) bad.push("olm: Alice's pickle does not hold her key");
  if (bob.fallbackKey() !== doc.accounts.bob.fallbackKey) bad.push("olm: Bob's pickle does not hold his fallback key");
  // Bob's session as the first message opens it — every later receiver
  // state must belong to that same session.
  let bobSession: InstanceType<typeof olm.OlmSession> | null = null;
  for (const [i, m] of doc.line.entries()) {
    let type: number;
    let body: Uint8Array;
    if (m.envelope === 'frame') {
      const frame = decodeFrame(unhex((m as { frameHex: string }).frameHex));
      const t = olmTypeOfFrame(frame.type);
      if (t === null) { bad.push(`olm: message ${i} is no Olm frame`); continue; }
      type = t;
      body = frame.body;
    } else {
      const j = JSON.parse((m as { json: string }).json);
      const w = m.envelope === 'inbox' ? j.olm_message : j;
      if (m.envelope === 'relay' && j.t !== 'olm') bad.push(`olm: message ${i} relay envelope without t:'olm'`);
      type = w.type;
      body = unb64(w.body);
    }
    if (type !== m.type) bad.push(`olm: message ${i} type ${type}, not ${m.type}`);
    let plain: Uint8Array;
    if (i === 0) {
      if (type !== OLM_PRE_KEY) bad.push('olm: the first message is not a pre-key message');
      if (olm.preKeyIdentityKey(body) !== doc.accounts.alice.curve25519) bad.push('olm: the pre-key message does not name Alice');
      const inbound = bob.createInboundSession(doc.accounts.alice.curve25519, body);
      bobSession = inbound.takeSession()!;
      plain = inbound.plaintext;
    } else {
      const receiver = m.from === 'alice' ? 'bob' : 'alice';
      const before = olm.OlmSession.fromPickle(m.receiverBefore!, keyOf[receiver]);
      if (receiver === 'bob' && before.sessionId() !== bobSession!.sessionId()) bad.push(`olm: message ${i} is on another session than the line's`);
      plain = before.decrypt(type, body);
    }
    const packed = m.envelope === 'frame' ? unpackPlaintext(plain) : null;
    const got = packed ? packed.text : new TextDecoder().decode(plain);
    const stepText = fromUtf16le(m.textUtf16le);
    if ('text' in m && m.text !== stepText) bad.push(`olm: message ${i} text and textUtf16le differ`);
    const want = m.envelope === 'relay' ? wrap(m.appType, stepText) : stepText;
    if (m.envelope === 'frame' && hex(packPlaintext(stepText, m.appType ?? undefined)) !== (m as { packedHex: string }).packedHex) bad.push(`olm: message ${i} packedHex is not packPlaintext's`);
    if (got !== want) bad.push(`olm: message ${i} opens to other text`);
    if (packed && packed.appType !== m.appType) bad.push(`olm: message ${i} carries app type ${packed.appType}, not ${m.appType}`);
  }
  return bad;
}
