/**
 * 3534e — the chooser for the 1:1 envelopes that travel through the server's
 * inbox (the house sync `space-sync-crypto.ts`, the sender-key share
 * `sender-key-distribution.ts`). One place decides Olm or the Signal port, so
 * every caller moves together:
 *
 *  - SEND: Olm when the target can (its learned bundle carries Olm keys, or a
 *    session stands — `olmUsableFor`), as `olm_message`; otherwise the Signal
 *    port, as `signal_message` exactly as before (an older device reads only
 *    that). A Signal send is counted (`legacy-signal-count.ts`).
 *  - RECEIVE: both, always. `olm_message` opens through `olmDecrypt`, which
 *    binds a first message to the sender id by the account-signed bundle
 *    (sessions.ts) — no first-use grant on these paths, the inbox sender id is
 *    only claimed. `signal_message` opens as before.
 *
 * Why a field of its own: Olm's message types are 0 and 1, Signal's 1 and 3 —
 * a type-1 message under one name could not say which it is.
 *
 * Nothing about the server changes: it relays the payload unread.
 */
import type { LegacyPath } from "./legacy-signal-count";

export interface WireMessage { type: number; body: string }

/** What an envelope carries: one of the two. */
export interface OneToOneSealed {
  signal_message?: WireMessage;
  olm_message?: WireMessage;
}

function isWire(m: unknown): m is WireMessage {
  const w = m as Partial<WireMessage> | null;
  return !!w && typeof w === "object" && typeof w.type === "number" && typeof w.body === "string";
}

/** Same base64 form as `LocalSignalBundle.signalIdentityKey` (key-manager). */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * Seals `plaintext` for `targetId` under the own identity `scope` (the store
 * scope of the identity that talks — `signalStoreScope`). `null` when neither
 * an Olm nor a Signal session can be had (no bundle learned for the target).
 */
export async function sealOneToOne(
  scope: string | null,
  targetId: string,
  plaintext: string,
  path: LegacyPath,
): Promise<OneToOneSealed | null> {
  try {
    const olm = await import("./sessions");
    if (await olm.olmUsableFor(targetId, scope)) {
      const m = await olm.olmEncryptText(targetId, plaintext, scope);
      return { olm_message: { type: m.type, body: m.body } };
    }
  } catch (err) {
    // An Olm failure is no reason to lose the send: the Signal port below
    // still reaches a peer that reads both.
    console.warn("[1:1] Olm-Versiegelung fehlgeschlagen, Signal-Port", targetId, err);
  }
  const signal = await import("@/app/lib/signal");
  const identity = await signal.initializeSignal(scope);
  let session = signal.getSessionCipher(identity.store, targetId, 1);
  if (!(await signal.hasSignalSession(identity.store, targetId, 1))) {
    const built = await signal.establishSession(identity.store, targetId, 1);
    if (!built) return null;
    session = built;
  }
  const signalMessage = await signal.signalEncrypt(session, plaintext);
  const { noteLegacySignal } = await import("./legacy-signal-count");
  noteLegacySignal("sent", path, targetId);
  return { signal_message: signalMessage };
}

/**
 * Opens what `senderId` sealed for the own identity `scope`. `null` when the
 * envelope carries neither form, or — on the Signal port with
 * `bindSignalPreKey` (2945) — a first-contact message whose identity key is
 * not the one of the sender's learned bundle. Decrypt errors are thrown.
 */
export async function openOneToOne(
  sealed: { signal_message?: unknown; olm_message?: unknown } | null | undefined,
  senderId: string,
  scope: string | null,
  path: LegacyPath,
  opts: { bindSignalPreKey?: boolean } = {},
): Promise<string | null> {
  if (isWire(sealed?.olm_message)) {
    const olm = await import("./sessions");
    const m = sealed!.olm_message as WireMessage;
    return olm.olmDecryptText(senderId, { t: "olm", type: m.type, body: m.body }, scope);
  }
  if (!isWire(sealed?.signal_message)) return null;
  const message = sealed!.signal_message as WireMessage;
  const signal = await import("@/app/lib/signal");
  // 2945: bind a FIRST-CONTACT message to its claimed sender before the
  // library sees it — libsignal 0.0.16 does not enforce `isTrustedIdentity`
  // on that path (see `preKeyMessageIdentityKey`). The identity key in the
  // message must be the one in the self-certifying bundle learned for exactly
  // that id. A type-1 message cannot be forged without the session keys.
  if (opts.bindSignalPreKey && message.type === 3) {
    const claimed = signal.preKeyMessageIdentityKey(message.body);
    const learned = await signal.getLearnedBundle(senderId);
    if (!claimed || !learned || learned.deviceId !== senderId || bytesToBase64(claimed) !== learned.signalIdentityKey) {
      console.warn("[1:1] Erstkontakt ohne passendes Bundle verworfen von", senderId);
      return null;
    }
  }
  const identity = await signal.initializeSignal(scope);
  const session = signal.getSessionCipher(identity.store, senderId, 1);
  const text = await signal.signalDecrypt(session, message);
  const { noteLegacySignal } = await import("./legacy-signal-count");
  noteLegacySignal("received", path, senderId);
  return text;
}
