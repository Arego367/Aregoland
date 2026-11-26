/**
 * P2P line vectors (N2, 3642k): the ECDH layer of a 1:1 line
 * (`src/app/lib/p2p-crypto.ts`) and the frame it carries alone — the first
 * introduction `{t:'id'}` of `src/app/lib/p2p-manager.ts`, on the data
 * channel or wrapped as `{type:'id_relay', payload}` for the server's blind
 * relay.
 *
 * The key functions are exported and run as they are. The id frame is built
 * by the manager's private `sendIdHandshake` → `encryptForRelay`, and read by
 * its private `decryptForConn`: those are cut out of the file and run
 * unchanged (`tests/harness/source-reader.mjs`), with a stand-in connection
 * (no RTCPeerConnection, no Signal store). The offer/answer messages are laid
 * out here as `startWebRTC` sends them — that method needs a real
 * RTCPeerConnection, which node does not have; only their `ek` is crypto, and
 * that comes from `exportECDHPublicKey`.
 */
import { readFileSync } from 'node:fs';
import { createECDH } from 'node:crypto';
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import * as P2P from '../../../src/app/lib/p2p-crypto';
import { idPayload, relayFrame } from '../../../src/app/lib/p2p-signal';
import { ecdhCiphertext, openedOlmText, openedPacked, readLineFrame } from '../../../src/app/lib/p2p-receive';
import { wireAppType } from '../../../src/app/lib/wire-tags';
import { COMPACT_WIRE_VERSION, decodeFrame, olmTypeOfFrame, unpackPlaintext } from '../../../src/app/lib/wire-frame';
import { deriveDeviceIdFromJwk } from '../../../src/app/auth/crypto';
import { hex, installEnv, p256FromScalar, pattern, unb64 } from './env';

const { decryptMessage, deriveSessionKey, encryptMessage, exportECDHPublicKey, generateEphemeralKeyPair, importECDHPublicKey } = P2P;
/** N2 P2P step: the ECDH frame is sealed by the core (absent before it — the equivalence run takes the old file). */
const sealEcdhFrame = (P2P as Record<string, unknown>).sealEcdhFrame;
type SessionKey = Awaited<ReturnType<typeof deriveSessionKey>>;

import { CoreCard, queryCard } from '../../../src/app/lib/core/app-core';
const MANAGER = 'src/app/lib/p2p-manager.ts';
const ROOM = 'AL-P2P-ALICE:AL-P2P-BOB';
const SDP = 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
const POOL = ['TUxTLUtleVBhY2thZ2UtMQ==', 'TUxTLUtleVBhY2thZ2UtMg=='];

type Fn = (...a: never[]) => unknown;

function load() {
  const sent: Array<{ room: string; msg: Record<string, unknown> }> = [];
  const scope: Record<string, unknown> = {
    wireAppType, encryptMessage, decryptMessage, sealEcdhFrame, COMPACT_WIRE_VERSION, decodeFrame, olmTypeOfFrame, unpackPlaintext,
    // N2 P2P step, second part: the introduction and the relay frame are built by the core.
    idPayload, relayFrame,
    // Third part: the receive rules (decryptForConn) are the core's.
    readLineFrame, ecdhCiphertext, openedPacked, openedOlmText,
    readLocal: (k: string) => (k === 'aregoland_mls_handshake_pool' ? JSON.stringify(POOL) : null),
    // 4703p: decryptForConn asks whether the peer is stuck outside Olm; these
    // lines are never Olm lines, so the cut method returns at its first check.
    isOlmLine: (s: unknown) => !!s && (s as { olm?: unknown }).olm === true,
    OLM_REINTRO_EVERY_MS: 60_000, logDiag: () => {}, diagShortId: (id: string) => id,
    // 4931h: the introduction's way and the reintroduction's minute are the core's (`id_frame.rs`).
    idFrame: (q: string, a: Record<string, unknown>) => queryCard(CoreCard.App, { idframe: { q, a: JSON.stringify(a) } }),
  };
  const method = (name: string): Fn => {
    const c = cut(MANAGER, name);
    if (!c.node) throw new Error(`p2p vectors: ${name} is gone from ${MANAGER}`);
    return drive(c.text, scope, { strict: true, name: MANAGER }).value as Fn;
  };
  const methods: Record<string, Fn> = {};
  for (const m of ['sendIdHandshake', 'encryptForRelay', 'decryptForConn', 'storeOf', 'bundleOf', 'reintroduceOverOlmWedge']) methods[m] = method(m);
  const self: Record<string, unknown> = {
    ...methods,
    // The identity store is there (signalCapable), no bundle yet, no session: the first introduction.
    signalStore: {}, localSignalBundle: null,
    mux: { isRoomJoined: () => true, sendToRoom: (room: string, msg: Record<string, unknown>) => { sent.push({ room, msg }); return true; } },
  };
  const call = (m: string, ...args: unknown[]) => (methods[m] as unknown as (...a: unknown[]) => Promise<unknown>).apply(self, args);
  return { sent, call };
}

/** The connection fields the cut methods read; no channel open → the id goes as `id_relay`. */
const conn = (sessionKey: SessionKey, identityPayload?: string) => ({
  roomId: ROOM, channel: undefined, sessionKey, signalSession: null, signalProven: false, identityPayload, own: undefined,
});

/** ECDH x coordinate = the AES-256 key `deriveSessionKey` makes (non-extractable there). */
function sessionKeyHex(privateJwk: JsonWebKey, peer: JsonWebKey): string {
  const e = createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(privateJwk.d!, 'base64url'));
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(peer.x!, 'base64url'), Buffer.from(peer.y!, 'base64url')]);
  return hex(e.computeSecret(pub));
}

async function introduction(identity: { privateJwk: JsonWebKey; publicJwk: JsonWebKey }, name: string) {
  const deviceId = await deriveDeviceIdFromJwk(identity.publicJwk);
  return JSON.stringify({ deviceId, displayName: name, publicKeyJwk: identity.publicJwk });
}

export async function build() {
  const env = installEnv('p2p');
  try {
    const m = load();
    const a = await generateEphemeralKeyPair();
    const aPriv = env.generated[env.generated.length - 1].privateJwk!;
    const b = await generateEphemeralKeyPair();
    const bPriv = env.generated[env.generated.length - 1].privateJwk!;
    const ekA = await exportECDHPublicKey(a.publicKey);
    const ekB = await exportECDHPublicKey(b.publicKey);
    const keyA = await deriveSessionKey(a.privateKey, await importECDHPublicKey(ekB));
    const keyB = await deriveSessionKey(b.privateKey, await importECDHPublicKey(ekA));
    const keyHex = sessionKeyHex(aPriv, ekB);
    if (keyHex !== sessionKeyHex(bPriv, ekA)) throw new Error('p2p vectors: the two sides derive different keys');

    // Initiator (Alice) and responder (Bob) each send their first introduction.
    const alicePayload = await introduction(p256FromScalar(pattern(32, 70)), 'Alice');
    const bobPayload = await introduction(p256FromScalar(pattern(32, 71)), 'Bob');
    await m.call('sendIdHandshake', conn(keyA, alicePayload));
    await m.call('sendIdHandshake', conn(keyB, bobPayload));
    if (m.sent.length !== 2) throw new Error('p2p vectors: sendIdHandshake sent nothing');
    const frames = m.sent.map(({ msg }) => msg);
    const openText = async (key: SessionKey, frame: string) => (await m.call('decryptForConn', conn(key), frame)) as { text: string; innerMsg: { t?: string } };
    const idA = String(frames[0].payload);
    const idB = String(frames[1].payload);
    const textA = (await openText(keyB, idA)).text;
    const textB = (await openText(keyA, idB)).text;

    // An untagged and a tagged control frame over the same layer (`encryptForRelay`).
    const untagged = await m.call('encryptForRelay', conn(keyA), 'hallo', 'untagged:message') as string;
    const receipt = JSON.stringify({ type: 'msg_ack', id: 'm-1' });
    const tagged = await m.call('encryptForRelay', conn(keyA), receipt, 'msg_ack') as string;

    const ct = JSON.parse(untagged).ct as string;
    return {
      format: 'p2p',
      sources: ['src/app/lib/p2p-crypto.ts', `${MANAGER} (sendIdHandshake, encryptForRelay, decryptForConn — cut and run; offer/answer layout of startWebRTC)`],
      note: 'ek = exportKey("jwk") of an ephemeral ECDH P-256 public key, carried unsigned in offer/answer. Session key = ECDH x coordinate (32 bytes) used AS the AES-256-GCM key (no KDF, both directions). Text form: base64(iv(12) ‖ ct ‖ tag), no AAD; frame = JSON.stringify({t, ct}) or {ct} untagged; the id over the relay = {type:"id_relay", payload: frame}.',
      initiator: { privateJwk: aPriv, ek: ekA },
      responder: { privateJwk: bPriv, ek: ekB },
      sessionKeyHex: keyHex,
      offer: { type: 'offer', sdp: SDP, ek: ekA, signalCapable: true },
      answer: { type: 'answer', sdp: SDP, ek: ekB, signalCapable: true },
      idFrames: [
        { note: 'Initiator → responder, the first introduction (no name over ECDH, 3207).', from: 'initiator', relay: frames[0], frame: idA, plaintext: textA },
        { note: 'Responder → initiator.', from: 'responder', relay: frames[1], frame: idB, plaintext: textB },
      ],
      untagged: { frame: untagged, plaintext: 'hallo', ivHex: hex(unb64(ct).subarray(0, 12)) },
      tagged: { frame: tagged, t: 'msg_ack', plaintext: receipt },
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

interface OpenDoc {
  initiator: { privateJwk?: JsonWebKey; ek: JsonWebKey };
  responder: { privateJwk: JsonWebKey; ek: JsonWebKey };
  idFrames: Array<{ from: 'initiator' | 'responder'; relay: { type: string; payload: string }; frame: string; plaintext: string }>;
  untagged?: { frame: string; plaintext: string };
  tagged?: { frame: string; t: string; plaintext: string };
}

// Extractable: since the N2 P2P step `deriveSessionKey` hands the private half to the core (the app's own ephemeral keys are extractable too).
const importPriv = (jwk: JsonWebKey) => crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);

/** Each side derives its key from its private half and the other's `ek` with the app's functions, then reads every frame. */
async function openAll(doc: OpenDoc, label: string, seed: string): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv(seed);
  try {
    const m = load();
    const keyOfResponder = await deriveSessionKey(await importPriv(doc.responder.privateJwk), await importECDHPublicKey(doc.initiator.ek));
    const keyOfInitiator = doc.initiator.privateJwk ? await deriveSessionKey(await importPriv(doc.initiator.privateJwk), await importECDHPublicKey(doc.responder.ek)) : null;
    const decrypt = async (key: SessionKey, frame: string) => (await m.call('decryptForConn', conn(key), frame)) as { text: string; innerMsg: { t?: string } };
    // A frame that does not open is a failure sentence, not a throw.
    const read = (key: SessionKey, frame: string) => decrypt(key, frame).catch(() => ({ text: null as string | null, innerMsg: {} as { t?: string } }));
    for (const [i, f] of doc.idFrames.entries()) {
      const key = f.from === 'initiator' ? keyOfResponder : keyOfInitiator;
      if (!key) continue;
      if (f.relay.type !== 'id_relay' || f.relay.payload !== f.frame) bad.push(`${label}: id frame ${i} is not wrapped as id_relay`);
      const got = await read(key, f.relay.payload);
      if (got.text !== f.plaintext || got.innerMsg?.t !== 'id') bad.push(`${label}: id frame ${i} does not open to its introduction`);
      // A key that is not the line's does not open it.
      const stranger = await generateEphemeralKeyPair();
      const wrong = await deriveSessionKey(stranger.privateKey, await importECDHPublicKey(doc.initiator.ek));
      if (await decrypt(wrong, f.frame).then(() => true, () => false)) bad.push(`${label}: id frame ${i} opens under another key`);
    }
    if (doc.untagged) {
      const got = await read(keyOfResponder, doc.untagged.frame);
      if (got.text !== doc.untagged.plaintext) bad.push(`${label}: the untagged frame does not open`);
    }
    if (doc.tagged) {
      const got = await read(keyOfResponder, doc.tagged.frame);
      if (got.text !== doc.tagged.plaintext || got.innerMsg?.t !== doc.tagged.t) bad.push(`${label}: the tagged frame does not open`);
    }
  } finally {
    env.restore();
  }
  return bad;
}

export function check(doc: Doc): Promise<string[]> {
  return openAll(doc as unknown as OpenDoc, 'p2p', 'p2p|check');
}

/**
 * `p2p-core.json`, the other way: a line the native core opened as initiator
 * (`core/examples/p2p_vectors.rs`) — its `ek`, its id frame and control
 * frames; the responder's private half is given so the web side can take the
 * responder's seat and read them with its own functions.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/p2p-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => openAll(doc as OpenDoc, 'p2p-core', 'p2p-core|check'),
};
