/**
 * 2944c #18 — child→guardian NOTICES carry the child device's own signature.
 *
 * The pure notice of the bridge (a child under 12 connected its own cloud;
 * until 3023 also an FSK-12 child's calendar subscription and its decision on a
 * contact request — from 12 nothing goes to a guardian any more) travels inside the sealed `guardian_relay` envelope. Since 2943 (C HIGH 2) the
 * frame around it is server-attested: the outer `child_id` comes from the proven
 * child session, and the guardian takes nothing from the open relay. Against
 * everyone EXCEPT the server that already proves the sender. The envelope itself
 * does not (PWCv1 is sealed with the guardian's half-public key), so the server
 * could still build one. This signature closes that last gap for every child
 * device that can sign in the background.
 *
 * WHAT IS SIGNED: the whole inner payload as it is sealed — `t`, `child_id`,
 * `relay_id` and every field — in a canonical form (sorted keys), behind its
 * own domain. Nothing in it can be swapped without breaking the signature.
 *
 * DECIDED (2944 r2, helper U): an UNSIGNED notice is still taken.
 *  - The live client lags main by seven days, and its children send unsigned.
 *  - A child whose identity key needs a touch per signature (passkey) can never
 *    sign a notice in the background (`requiresTouchToSign`) — for those
 *    devices unsigned is not a transition but the normal case. An Android
 *    keystore child signs silently since 3712, except on a locked phone.
 *  - The frame is server-attested either way: an unsigned notice is exactly as
 *    trustworthy as every notice was before this change. No lower-trust marker
 *    is shown — a permanent „unverified" next to every notice of a passkey child
 *    would be noise without a decision attached (it only fills a log).
 * A notice that CARRIES a signature which does not verify (or under a key that
 * is not this child's) is dropped and not acknowledged.
 */

import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { guardianRelayPayloadFits } from "@/app/lib/guardian-relay-crypto";

/** The notice kinds that are signed (pure information, small payloads). */
export const SIGNED_NOTICE_KINDS: ReadonlySet<string> = new Set([
  "child_cloud_service_added",
]);

const NOTICE_DOMAIN = "aregoland-child-notice:v1:";
/** Fields the signature travels in — never part of what is signed. */
const SIG_FIELD = "notice_sig";
const JWK_FIELD = "notice_jwk";

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(",")}}`;
}

/** The exact string the child signs and the guardian checks. */
export function childNoticeSignedData(payload: Record<string, unknown>): string {
  const { [SIG_FIELD]: _sig, [JWK_FIELD]: _jwk, ...rest } = payload;
  return NOTICE_DOMAIN + canonical(rest);
}

/**
 * Child side, at seal time: the payload with its signature, or unchanged when
 * this kind is not signed or this device cannot sign without a touch (or the
 * signing fails — the notice then goes unsigned rather than not at all, P16).
 */
export async function signChildNotice(
  identity: UserIdentity,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!SIGNED_NOTICE_KINDS.has(String(payload.t ?? ""))) return payload;
  if (requiresTouchToSign(identity) || !identity.publicKeyJwk) return payload;
  try {
    const sig = await signData(getSigningKey(identity), childNoticeSignedData(payload));
    const signed = { ...payload, [SIG_FIELD]: sig, [JWK_FIELD]: identity.publicKeyJwk };
    // The envelope has a fixed size and refuses by throwing; a signed notice
    // that would not fit goes unsigned instead of hanging in the queue.
    return guardianRelayPayloadFits(signed) ? signed : payload;
  } catch {
    return payload;
  }
}

export type ChildNoticeCheck = "signed" | "unsigned" | "bad";

/**
 * Guardian side: is this opened notice signed by exactly this child device?
 * The key is the child's known one, else the carried one only if it certifies
 * itself onto the child id (same rule as `openChildGuardianState`).
 */
export async function checkChildNotice(
  childId: string,
  inner: Record<string, unknown>,
  knownKey: JsonWebKey | null,
): Promise<ChildNoticeCheck> {
  const sig = inner[SIG_FIELD];
  if (sig === undefined) return "unsigned";
  if (typeof sig !== "string" || !sig) return "bad";
  const carried = inner[JWK_FIELD] && typeof inner[JWK_FIELD] === "object" ? (inner[JWK_FIELD] as JsonWebKey) : null;
  let key = knownKey;
  if (!key && carried && (await isKeySelfCertifying(childId, carried).catch(() => false))) key = carried;
  if (!key) return "bad";
  const ok = await verifyAnyIdentitySignature(key, sig, childNoticeSignedData(inner)).catch(() => false);
  return ok ? "signed" : "bad";
}
