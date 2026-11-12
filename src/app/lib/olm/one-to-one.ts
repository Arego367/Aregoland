/**
 * 3534e — the 1:1 envelopes that travel through the server's inbox (the house
 * sync `space-sync-crypto.ts`, the sender-key share
 * `sender-key-distribution.ts`). One place seals and opens them, so every
 * caller moves together:
 *
 *  - SEND: Olm when the target can (its learned bundle carries Olm keys, or a
 *    session stands — `olmUsableFor`), as `olm_message`. 3534g: there is no
 *    other way any more — a target without Olm gets nothing (`null`), the
 *    caller skips it, as it always did for a target without a bundle.
 *  - RECEIVE: `olm_message` opens through `olmDecrypt`, which binds a first
 *    message to the sender id by the account-signed bundle (sessions.ts) — no
 *    first-use grant on these paths, the inbox sender id is only claimed. An
 *    envelope of the old Signal port (`signal_message`) is not read (`null`).
 *
 * Nothing about the server changes: it relays the payload unread.
 */

export interface WireMessage { type: number; body: string }

/** What an envelope carries. */
export interface OneToOneSealed {
  olm_message: WireMessage;
}

function isWire(m: unknown): m is WireMessage {
  const w = m as Partial<WireMessage> | null;
  return !!w && typeof w === "object" && typeof w.type === "number" && typeof w.body === "string";
}

/**
 * Seals `plaintext` for `targetId` under the own identity `scope` (the store
 * scope of the identity that talks — `signalStoreScope`). `null` when no Olm
 * session can be had (no Olm keys learned for the target, the module does not
 * load).
 */
export async function sealOneToOne(
  scope: string | null,
  targetId: string,
  plaintext: string,
): Promise<OneToOneSealed | null> {
  try {
    const olm = await import("./sessions");
    if (!(await olm.olmUsableFor(targetId, scope))) return null;
    const m = await olm.olmEncryptText(targetId, plaintext, scope);
    return { olm_message: { type: m.type, body: m.body } };
  } catch (err) {
    console.warn("[1:1] Olm-Versiegelung fehlgeschlagen", targetId, err);
    return null;
  }
}

/**
 * Opens what `senderId` sealed for the own identity `scope`. `null` when the
 * envelope carries no Olm message (3534g: also one of the old Signal port).
 * Decrypt errors are thrown.
 */
export async function openOneToOne(
  sealed: { olm_message?: unknown } | null | undefined,
  senderId: string,
  scope: string | null,
): Promise<string | null> {
  if (!isWire(sealed?.olm_message)) return null;
  const olm = await import("./sessions");
  const m = sealed!.olm_message as WireMessage;
  return olm.olmDecryptText(senderId, { t: "olm", type: m.type, body: m.body }, scope);
}
