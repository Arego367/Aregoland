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

import { signData } from "@/app/auth/crypto";
import { getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900af: the kinds, the canonical form, the signed payload and its fit, and
// the check of an arriving notice are the core's (card 2, part `childAccount`).
function accountAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childAccount: question });
}

/** The notice kinds that are signed (pure information, small payloads). */
export const SIGNED_NOTICE_KINDS: ReadonlySet<string> = {
  has: (t: string) => accountAsk<boolean>({ q: "noticeKind", t: String(t) }),
} as unknown as ReadonlySet<string>;

/** Fields the signature travels in — never part of what is signed. */

// (3900af: `canonical` and the domain `aregoland-child-notice:v1:` are the core's.)

/** The exact string the child signs and the guardian checks. */
export function childNoticeSignedData(payload: Record<string, unknown>): string {
  return accountAsk<string>({ q: "noticeData", payload: JSON.stringify(payload ?? {}) });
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
    const signed = accountAsk<{ payload: string; fits: boolean }>({ q: "noticeSigned", payload: JSON.stringify(payload), sig, jwk: JSON.stringify(identity.publicKeyJwk) });
    return signed.fits ? (JSON.parse(signed.payload) as Record<string, unknown>) : payload;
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
  return accountAsk<ChildNoticeCheck>({ q: "noticeCheck", child: String(childId ?? ""), inner: JSON.stringify(inner ?? {}), known: knownKey ?? null });
}
