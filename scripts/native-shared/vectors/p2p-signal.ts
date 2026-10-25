/**
 * P2P signaling shapes (N2 step "P2P and calls", second part): the frames a
 * 1:1 line and a house call send through the signaling server, written from
 * the web app's own code (`src/app/lib/p2p-signal.ts`).
 *
 *  1. The pair room: offer/answer with the `ek`, ICE, reoffer, the two blind
 *     relays — built, and every frame the line may be handed read (taken,
 *     refused with its reason, or not the line's).
 *  2. The introduction `{t:"id"}`: the payload `sendIdHandshake` builds (the
 *     capabilities, the bundle, the name rule of 3207/2943, the MLS key
 *     packages from a stored pool or the single legacy one) and what the
 *     receiver reads from a peer's (capabilities, compact frame version,
 *     withheld name, key packages).
 *  3. A call signal: the text that is sealed, and an opened text read.
 *  4. The house call's SDP/ICE (448bs): sealed under the sender's call key
 *     (`{v:1,iv,ct}`, AES-256-GCM, IV from the seeded stream), opened, and
 *     the `space_call_sdp` / `space_call_ice` frames built and read.
 *
 * Every answer is recorded as the app gives it; a call that throws is
 * `{ threw: <message> }`, an opening that fails `{ threw: true }` (WebCrypto
 * and the core name a failed opening differently).
 */
import * as S from '../../../src/app/lib/p2p-signal';
import { hex, installEnv, p256FromScalar, pattern, unhex } from './env';

const threw = (e: unknown) => ({ threw: e instanceof Error ? e.message : String(e) });
function attempt<T>(f: () => T): T | { threw: string } {
  try { return f(); } catch (e) { return threw(e); }
}

const SDP = 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n';
const CANDIDATE = { candidate: 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 0.0.0.0 rport 0 generation 0', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'Zb1q' };

// ── 1. The pair room ────────────────────────────────────────────────────────

async function room() {
  const peer = p256FromScalar(pattern(32, 120));
  const other = p256FromScalar(pattern(32, 121));
  // As WebCrypto exports it (`key_ops` and `ext` first) and as another platform may.
  const ek = { key_ops: [], ext: true, ...peer.publicJwk };
  const build = [
    { label: 'offer', frame: S.sdpFrame('offer', SDP, ek, true) },
    { label: 'answer without a store', frame: S.sdpFrame('answer', SDP, ek, false) },
    { label: 'offer, ek members in another order', frame: S.sdpFrame('offer', 'v=0\r\n', { y: peer.publicJwk.y, x: peer.publicJwk.x, crv: 'P-256', kty: 'EC' }, true) },
    { label: 'ice', frame: S.iceFrame(CANDIDATE) },
    { label: 'ice, members in another order', frame: S.iceFrame({ sdpMLineIndex: 1, sdpMid: null, candidate: 'candidate:1 1 tcp 1 192.0.2.1 9 typ host "ä"' } as RTCIceCandidateInit) },
    { label: 'reoffer', frame: S.reofferFrame() },
    { label: 'id relay', frame: S.relayFrame('id_relay', '{"t":"id","ct":"AAAA"}') },
    { label: 'call relay', frame: S.relayFrame('call_relay', '{"t":"olm","b":"AQID"}') },
  ].map(({ label, frame }) => ({ label, text: JSON.stringify(frame) }));

  const base = { sdp: SDP, ek: peer.publicJwk, signalCapable: true, room: 'AL-A:AL-B' };
  const cases: Array<[string, unknown]> = [
    ['offer', { type: 'offer', ...base }],
    ['answer', { type: 'answer', ...base }],
    ['offer without signalCapable', { type: 'offer', sdp: SDP, ek: peer.publicJwk }],
    ['offer, signalCapable "true" is not true', { type: 'offer', ...base, signalCapable: 'true' }],
    ['offer with WebCrypto members', { type: 'offer', ...base, ek }],
    ['offer without sdp', { type: 'offer', ek: peer.publicJwk }],
    ['offer, sdp a number', { type: 'offer', ...base, sdp: 5 }],
    ['offer, empty sdp', { type: 'offer', ...base, sdp: '' }],
    ['offer without ek', { type: 'offer', sdp: SDP }],
    ['offer, ek null', { type: 'offer', ...base, ek: null }],
    ['offer, ek a string', { type: 'offer', ...base, ek: JSON.stringify(peer.publicJwk) }],
    ['offer, ek a list', { type: 'offer', ...base, ek: [peer.publicJwk] }],
    ['offer, ek a private key', { type: 'offer', ...base, ek: peer.privateJwk }],
    ['offer, ek off the curve', { type: 'offer', ...base, ek: { ...peer.publicJwk, y: other.publicJwk.y } }],
    ['offer, ek P-384', { type: 'offer', ...base, ek: { ...peer.publicJwk, crv: 'P-384' } }],
    ['answer, ek key_ops not a list', { type: 'answer', ...base, ek: { ...peer.publicJwk, key_ops: 'deriveKey' } }],
    ['reoffer', { type: 'reoffer', room: 'AL-A:AL-B' }],
    ['reoffer with members', { type: 'reoffer', sdp: SDP }],
    ['ice', { type: 'ice', candidate: CANDIDATE }],
    ['ice without candidate', { type: 'ice' }],
    ['ice, candidate null', { type: 'ice', candidate: null }],
    ['ice, candidate a string', { type: 'ice', candidate: CANDIDATE.candidate }],
    ['ice, candidate a list', { type: 'ice', candidate: [CANDIDATE] }],
    ['ice, empty candidate object', { type: 'ice', candidate: {} }],
    ['id relay', { type: 'id_relay', payload: '{"t":"id","ct":"AAAA"}' }],
    ['id relay, empty payload', { type: 'id_relay', payload: '' }],
    ['id relay without payload', { type: 'id_relay' }],
    ['id relay, payload null', { type: 'id_relay', payload: null }],
    ['id relay, payload an object', { type: 'id_relay', payload: { t: 'id' } }],
    ['call relay', { type: 'call_relay', payload: '{"t":"olm","b":"AQID"}' }],
    ['call relay, payload a number', { type: 'call_relay', payload: 7 }],
    ['joined is the mux\'s', { type: 'joined', room: 'AL-A:AL-B', peers: 2 }],
    ['unknown type', { type: 'offer2', sdp: SDP }],
    ['type not a string', { type: 1 }],
    ['no type', { sdp: SDP }],
    ['null', null],
    ['a list', [{ type: 'offer' }]],
    ['a string', 'offer'],
  ];
  const read = [];
  for (const [label, msg] of cases) {
    const r = await S.readRoomSignal(msg);
    // The `ek` is a core handle — said as taken; which key it is, `ek` carries.
    read.push({ label, msg: JSON.stringify(msg), got: 'ek' in r ? { ...r, ek: 'taken' } : r });
  }
  return { ek: peer.publicJwk, build, read };
}

// ── 2. The introduction ────────────────────────────────────────────────────

function introduction() {
  const identity = JSON.stringify({ deviceId: 'AL-INTRO-0001', displayName: 'Aras Wilkat', publicKeyJwk: p256FromScalar(pattern(32, 122)).publicJwk, avatar: null });
  const bundle = JSON.stringify({ deviceId: 'AL-INTRO-0001', registrationId: 4711, identityKey: 'BQ==', signedPreKey: { keyId: 1, publicKey: 'BQ==', signature: 'AA==' }, olm: { curve25519: 'eA==' } });
  const pool = JSON.stringify(['TUxTLTE=', 'TUxTLTI=']);
  const parts = (p: Partial<S.IdPayloadParts>): S.IdPayloadParts => ({
    signalCapable: true, overSignal: true, own: false, nameVisible: true, bundle, mlsPool: pool, mlsLegacy: null, ...p,
  });
  const cases: Array<[string, string, S.IdPayloadParts]> = [
    ['over Signal, name visible', identity, parts({})],
    ['over ECDH: no name, no word about it', identity, parts({ overSignal: false })],
    ['over ECDH, name visible does not matter', identity, parts({ overSignal: false, nameVisible: false })],
    ['over Signal, name withheld', identity, parts({ nameVisible: false })],
    ['a further identity keeps its nickname', identity, parts({ own: true, nameVisible: false })],
    ['no store: not signal capable', identity, parts({ signalCapable: false })],
    ['no bundle', identity, parts({ bundle: null })],
    ['empty pool takes the legacy package', identity, parts({ mlsPool: '[]', mlsLegacy: 'TUxTLWxlZ2FjeQ==' })],
    ['no pool, legacy package', identity, parts({ mlsPool: null, mlsLegacy: 'TUxTLWxlZ2FjeQ==' })],
    ['no pool, no legacy', identity, parts({ mlsPool: null })],
    ['pool not a list', identity, parts({ mlsPool: '{"0":"a"}', mlsLegacy: 'TUxTLWxlZ2FjeQ==' })],
    ['pool unreadable: no packages, no legacy', identity, parts({ mlsPool: '[', mlsLegacy: 'TUxTLWxlZ2FjeQ==' })],
    ['pool with odd entries kept as they are', identity, parts({ mlsPool: '[null,5,{"k":"v"}]' })],
    ['payload already carries members: they keep their place', JSON.stringify({ compactWire: 9, deviceId: 'AL-X', signalCapable: false, nameWithheld: false, displayName: 'X', mlsKeyPackage: 'old' }), parts({ nameVisible: false })],
    ['payload with an index key and a lone surrogate', '{"b":1,"7":"x","displayName":"\\ud800"}', parts({ own: true })],
    ['payload no JSON', '{', parts({})],
    ['payload a number', '5', parts({})],
    ['payload null', 'null', parts({})],
    ['payload a list', '[1]', parts({})],
    ['bundle no JSON', identity, parts({ bundle: '{' })],
    ['bundle empty: none', identity, parts({ bundle: '' })],
    ['pool empty text: none, legacy taken', identity, parts({ mlsPool: '', mlsLegacy: 'TUxTLWxlZ2FjeQ==' })],
    ['legacy empty: none', identity, parts({ mlsPool: null, mlsLegacy: '' })],
  ];
  const build = cases.map(([label, payload, p]) => ({ label, identityPayload: payload, parts: p, got: attempt(() => S.idPayload(payload, p)) }));

  const reads: Array<[string, string]> = [
    ['everything claimed', S.idPayload(identity, parts({}))],
    ['nothing claimed', JSON.stringify({ deviceId: 'AL-OLD' })],
    ['truthy is not true', JSON.stringify({ deliveryCapable: 1, haveCapable: 'true', groupAckCapable: {}, nameWithheld: 'yes' })],
    ['compactWire 2', '{"compactWire":2}'],
    ['compactWire 2.0 is whole', '{"compactWire":2.0}'],
    ['compactWire 1e3 is whole', '{"compactWire":1e3}'],
    ['compactWire 1.5', '{"compactWire":1.5}'],
    ['compactWire a string', '{"compactWire":"1"}'],
    ['compactWire negative', '{"compactWire":-3}'],
    ['compactWire -0', '{"compactWire":-0}'],
    ['compactWire past 2^53', '{"compactWire":1e300}'],
    ['the pool wins over the single one', '{"mlsKeyPackages":["a","b"],"mlsKeyPackage":"c"}'],
    ['an empty pool wins too', '{"mlsKeyPackages":[],"mlsKeyPackage":"c"}'],
    ['the single one alone', '{"mlsKeyPackage":"c"}'],
    ['the single one empty', '{"mlsKeyPackage":""}'],
    ['the single one a number', '{"mlsKeyPackage":7}'],
    ['the pool not a list', '{"mlsKeyPackages":"ab","mlsKeyPackage":"c"}'],
    ['the pool with odd entries', '{"mlsKeyPackages":[null,{"x":1},"d"]}'],
    ['no JSON', '{"deviceId":'],
    ['a list', '[]'],
    ['null', 'null'],
  ];
  const read = reads.map(([label, text]) => ({ label, text, got: attempt(() => S.readIdCaps(text)) }));
  return { build, read };
}

// ── 3. A call signal ────────────────────────────────────────────────────────

function callSignal() {
  const writes: Array<[string, Record<string, unknown>]> = [
    ['offer', { _t: 'call', action: 'offer', callType: 'video', sdp: SDP, nonce: 'n-1' }],
    ['restart offer', { _t: 'call', action: 'offer', callType: 'audio', sdp: SDP, restart: true, nonce: 'n-2' }],
    ['ice', { _t: 'call', action: 'ice', callType: 'video', candidate: CANDIDATE, nonce: 'n-3' }],
    ['declined hangup', { _t: 'call', action: 'hangup', callType: 'audio', reason: 'rejected', nonce: 'n-4' }],
    ['hangup without a call type', { _t: 'call', action: 'hangup', nonce: 'n-5' }],
    ['members in another order', { nonce: 'n-6', sdp: SDP, callType: 'video', action: 'answer', _t: 'call' }],
    ['an unknown member is not written', { _t: 'call', action: 'ringing', callType: 'video', extra: 1, nonce: 'n-7' }],
    ['a record action', { _t: 'call', action: 'record-request', callType: 'audio', nonce: 'n-8' }],
    ['no _t', { action: 'offer', callType: 'video' }],
    ['no action', { _t: 'call', callType: 'video' }],
    ['action a number', { _t: 'call', action: 3 }],
  ];
  const write = writes.map(([label, signal]) => ({ label, signal: JSON.stringify(signal), got: attempt(() => S.callSignalText(signal)) }));
  const reads: Array<[string, string]> = [
    ['offer', JSON.stringify({ _t: 'call', action: 'offer', callType: 'video', sdp: SDP, nonce: 'n-1' })],
    ['ice', JSON.stringify({ _t: 'call', action: 'ice', callType: 'audio', candidate: CANDIDATE, nonce: 'n-2' })],
    ['restart and declined', JSON.stringify({ _t: 'call', action: 'hangup', callType: 'audio', restart: true, reason: 'rejected', nonce: 'n-3' })],
    ['an unknown action passes (older versions ignore it)', JSON.stringify({ _t: 'call', action: 'screen-share', callType: 'video' })],
    ['wrong member types count as absent', JSON.stringify({ _t: 'call', action: 'offer', callType: 'screen', sdp: 5, candidate: 'c', restart: 1, reason: 'busy', nonce: 9 })],
    ['candidate a list', JSON.stringify({ _t: 'call', action: 'ice', candidate: [CANDIDATE] })],
    ['unknown members dropped', JSON.stringify({ _t: 'call', action: 'ringing', callType: 'video', room: 'x', from: 'y' })],
    ['not a call', JSON.stringify({ _t: 'chat', action: 'offer' })],
    ['no action', JSON.stringify({ _t: 'call', callType: 'video' })],
    ['action null', JSON.stringify({ _t: 'call', action: null })],
    ['no JSON', '{"_t":"call"'],
    ['a list', '[{"_t":"call","action":"offer"}]'],
    ['null', 'null'],
  ];
  const read = reads.map(([label, text]) => ({ label, text, got: S.readCallSignal(text) }));
  return { write, read };
}

// ── 4. The house call's SDP/ICE ─────────────────────────────────────────────

/** The web's own WebCrypto opening, kept here as the independent reader of what the core seals (`p2p-signal-core.json`). */
async function webCryptoOpen(keyBytes: Uint8Array, sealed: { iv: string; ct: string }): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(sealed.iv, 'base64') }, key, Buffer.from(sealed.ct, 'base64'));
  return new TextDecoder().decode(pt);
}

async function houseCall() {
  const key = pattern(32, 130);
  const other = pattern(32, 131);
  const plains: Array<[string, string]> = [
    ['an SDP', SDP],
    ['a candidate', JSON.stringify(CANDIDATE)],
    ['empty', ''],
    ['non-ASCII', 'ä😀 '],
  ];
  const seal = [];
  for (const [label, plaintext] of plains) seal.push({ label, plaintext, sealed: await S.sealHouseSignal(key, plaintext) });

  const good = seal[0].sealed;
  const raw = Buffer.from(good.ct, 'base64');
  // What only the key holder can seal: bytes that are no UTF-8, a byte order mark.
  const holderSeal = async (plain: Uint8Array) => {
    const iv = pattern(12, 9);
    const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, plain));
    return { v: 1, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') };
  };
  const opens: Array<[string, Uint8Array, unknown]> = [
    ['as sealed', key, good],
    ['the version is not read', key, { ...good, v: 2 }],
    ['without a version', key, { iv: good.iv, ct: good.ct }],
    ['white space and no padding (forgiving atob)', key, { v: 1, iv: ` ${good.iv.replace(/=+$/, '')}\n`, ct: good.ct.replace(/=+$/, '') }],
    ['another key', other, good],
    ['one byte flipped', key, { ...good, ct: Buffer.from(raw.map((b, i) => (i === 3 ? b ^ 1 : b))).toString('base64') }],
    ['the tag cut', key, { ...good, ct: raw.subarray(0, raw.length - 1).toString('base64') }],
    ['empty ct', key, { ...good, ct: '' }],
    ['base64url alphabet', key, { ...good, ct: good.ct.replace(/\+/g, '-').replace(/\//g, '_'), iv: good.iv.replace(/\+/g, '-').replace(/\//g, '_') }],
    ['4n+1 characters', key, { ...good, ct: 'AAAAA' }],
    ['no iv', key, { v: 1, ct: good.ct }],
    ['bad UTF-8 from the key holder', key, await holderSeal(Uint8Array.of(0x73, 0xff, 0xc0, 0x80, 0x64))],
    ['a leading byte order mark', key, await holderSeal(Uint8Array.of(0xef, 0xbb, 0xbf, 0x76, 0x3d))],
    ['two byte order marks', key, await holderSeal(Uint8Array.of(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x76))],
  ];
  const open = [];
  for (const [label, k, sealed] of opens) {
    const got = await S.openHouseSignal(k, sealed).then((t) => t, () => ({ threw: true }));
    open.push({ label, keyHex: hex(k), sealed: JSON.stringify(sealed), got });
  }

  const frames = [
    { label: 'sealed offer', frame: S.houseSdpFrame('space-1', 'AL-B', 'offer', good) },
    { label: 'plain answer (no E2EE)', frame: S.houseSdpFrame('space-1', 'AL-B', 'answer', { plain: SDP }) },
    { label: 'no space id', frame: S.houseSdpFrame(null, 'AL-B', 'offer', good) },
    { label: 'sealed candidate', frame: S.houseIceFrame('space-1', 'AL-C', seal[1].sealed) },
    { label: 'plain candidate (no E2EE)', frame: S.houseIceFrame('space-1', 'AL-C', { plain: CANDIDATE }) },
  ].map(({ label, frame }) => ({ label, text: JSON.stringify(frame) }));

  const sdp = { type: 'space_call_sdp', spaceId: 'space-1', fromId: 'AL-B', sdpType: 'offer' };
  const reads: Array<[string, unknown]> = [
    ['sealed offer', { ...sdp, sealedSdp: good }],
    ['sealed answer', { ...sdp, sdpType: 'answer', sealedSdp: good }],
    ['plain SDP (a call without E2EE)', { ...sdp, sdp: SDP }],
    ['sealed wins over plain', { ...sdp, sealedSdp: good, sdp: SDP }],
    ['a sealed list is taken to be opened', { ...sdp, sealedSdp: [1] }],
    ['sealed null falls to plain', { ...sdp, sealedSdp: null, sdp: SDP }],
    ['sealed a string falls to plain', { ...sdp, sealedSdp: 'x', sdp: SDP }],
    ['neither', { ...sdp }],
    ['plain SDP a number', { ...sdp, sdp: 5 }],
    ['sdp type pranswer', { ...sdp, sdpType: 'pranswer', sealedSdp: good }],
    ['no sdp type', { type: 'space_call_sdp', fromId: 'AL-B', sealedSdp: good }],
    ['no fromId', { type: 'space_call_sdp', sdpType: 'offer', sealedSdp: good }],
    ['fromId a number', { ...sdp, fromId: 7, sealedSdp: good }],
    ['sealed candidate', { type: 'space_call_ice', fromId: 'AL-C', sealedCandidate: seal[1].sealed }],
    ['plain candidate is never taken', { type: 'space_call_ice', fromId: 'AL-C', candidate: CANDIDATE }],
    ['candidate sealed a string', { type: 'space_call_ice', fromId: 'AL-C', sealedCandidate: 'x' }],
    ['ice without fromId', { type: 'space_call_ice', sealedCandidate: seal[1].sealed }],
    ['another house frame', { type: 'space_call_joined', participants: [] }],
    ['a pair-room offer', { type: 'offer', sdp: SDP }],
    ['null', null],
  ];
  const read = reads.map(([label, msg]) => ({ label, msg: JSON.stringify(msg), got: S.readHouseSignal(msg) }));
  return { keyHex: hex(key), seal, open, frames, read };
}

export async function build() {
  const env = installEnv('p2p-signal');
  try {
    return {
      format: 'p2p-signal',
      sources: ['src/app/lib/p2p-signal.ts (lifted out of p2p-manager.ts: startWebRTC, handleSignal, sendIdHandshake, processIdFrame, sendCallSignal; and space-call-manager.ts: sealCallSignal, unsealCallSignal, resolveIncoming, the space_call_sdp/ice senders)'],
      note: 'Frames as their JSON text (what JSON.stringify writes, member order included). room.read: a frame the mux hands the line → offer/answer (ek: taken = the core read it as a P-256 key), reoffer, ice, id_relay/call_relay, refused {reason}, or other. introduction.build: sendIdHandshake\'s payload; introduction.read: what processIdFrame takes from a peer\'s. call: the sealed text and an opened text read (null = not a call signal; a member of the wrong type is absent). house: {v:1,iv,ct} = base64 of a 12-byte IV and AES-256-GCM ct‖tag of the UTF-8 text under the 32-byte sender key, IV from the seeded stream; open reads with forgiving atob and TextDecoder (U+FFFD, one leading BOM dropped), the version is not read; a failed opening is {threw: true}.',
      room: await room(),
      introduction: introduction(),
      call: callSignal(),
      house: await houseCall(),
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

/** The app's readers over the file: every built frame reads back as what was built, every sealed text opens. */
export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  for (const b of doc.room.build) {
    const r = await S.readRoomSignal(JSON.parse(b.text));
    if (r.type === 'refused' || r.type === 'other') bad.push(`p2p-signal: built ${b.label} does not read back`);
  }
  for (const c of doc.call.write) {
    if (typeof c.got !== 'string') continue;
    if (!S.readCallSignal(c.got)) bad.push(`p2p-signal: written ${c.label} does not read back`);
  }
  const key = unhex(doc.house.keyHex);
  for (const s of doc.house.seal) {
    if (await webCryptoOpen(key, s.sealed).catch(() => null) !== s.plaintext) bad.push(`p2p-signal: sealed ${s.label} does not open with WebCrypto`);
    if (await S.openHouseSignal(key, s.sealed).catch(() => null) !== s.plaintext) bad.push(`p2p-signal: sealed ${s.label} does not open`);
  }
  return bad;
}

/**
 * `p2p-signal-core.json`, the other way: SDP/ICE the core sealed under a
 * sender key and the frames it built (`core/examples/p2p_signal_vectors.rs`),
 * opened with WebCrypto as the web did before and read with the app's readers.
 */
export const core = {
  async build() {
    const { readFileSync } = await import('node:fs');
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/p2p-signal-core.json', import.meta.url), 'utf-8'));
  },
  async check(doc: { keyHex: string; sealed: Array<{ plaintext: string; sealed: { iv: string; ct: string } }>; frames: Array<{ label: string; text: string; kind: 'room' | 'house' | 'call' }> }): Promise<string[]> {
    const bad: string[] = [];
    const key = unhex(doc.keyHex);
    for (const [i, s] of doc.sealed.entries()) {
      if (await webCryptoOpen(key, s.sealed).catch(() => null) !== s.plaintext) bad.push(`p2p-signal-core: sealed ${i} does not open with WebCrypto`);
      if (await S.openHouseSignal(key, s.sealed).catch(() => null) !== s.plaintext) bad.push(`p2p-signal-core: sealed ${i} does not open`);
    }
    for (const f of doc.frames) {
      const ok = f.kind === 'room'
        ? !['refused', 'other'].includes((await S.readRoomSignal(JSON.parse(f.text))).type)
        : f.kind === 'house'
          ? S.readHouseSignal({ ...JSON.parse(f.text), fromId: 'AL-A' }).type !== 'refused'
          : S.readCallSignal(f.text) !== null;
      if (!ok) bad.push(`p2p-signal-core: ${f.label} does not read`);
    }
    return bad;
  },
};
