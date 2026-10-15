/**
 * Aregoland — write proof for the house's Wünsche records (2702, protocol
 * 2702ac).
 *
 * THE SAME PROCEDURE AS THE HOUSE-CLOUD INDEX (`space-cloud-index-write-
 * signature.ts`, 1051b): the writer signs the WHOLE record with the account
 * key (`signWithAccountKey`), every receiver checks the account-key chain on
 * its own and then decides with its OWN knowledge whether this signer may
 * write that record (`mayWriteWishRecord` in `space-wishes.ts`).
 *
 * THE PROOF HANGS ON THE RECORD, NOT ON THE MESSAGE. A snapshot carries other
 * people's wishes and votes on (that is its purpose); the proof travels as the
 * field `writeProof` inside the record and is checked against its author, never
 * against whoever delivered it.
 *
 * OWN PREFIX `space-wishes-write|` — different from the index proof, so a
 * signature from one procedure cannot be read as one of the other.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { verifyData } from "@/app/auth/crypto";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import { canonicalValue } from "@/app/lib/space-cloud-index-write-signature";
import type { WishKind, WishRecord } from "@/app/lib/space-wishes";

/**
 * Clock skew allowed for an `updatedAt` from the FUTURE. A record dated ahead
 * would win every newest-wins comparison for good (a vote nobody can change
 * back); capping it would break the signature, so it is refused.
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export interface WishWriteProof {
  v: 1;
  space_id: string;
  record_kind: WishKind;
  record_id: string;
  /** Device id of the writer (hashes self-certifying to its key). */
  signer_id: string;
  signer_identity_public_key_jwk: JsonWebKey;
  signer_account_key_jwk: JsonWebKey;
  signer_account_key_cert: string;
  account_signature: string;
}

/**
 * 2702x — the proof of a HOUSE NODE (6.73) the founder let moderate the
 * Wünsche (record kind `node`, `space-wishes.ts`). A node has no account and no
 * EUDI, only its node key (ECDSA P-256, `daemon/identity.js`); it signs the SAME
 * canonical string as a member, with `signer_id` its node id (`node-…`, which no
 * device id can be). Which key that is, the receiver reads from the founder's
 * `node` record it holds — never from the proof.
 */
export interface WishNodeProof {
  v: 1;
  signer_kind: "node";
  space_id: string;
  record_kind: WishKind;
  record_id: string;
  /** The node id (`node-…`). */
  signer_id: string;
  /** ECDSA-SHA256 over {@link wishWriteCanonical}, raw r‖s, base64. */
  node_signature: string;
}

export function isWishNodeProof(p: unknown): p is WishNodeProof {
  return !!p && typeof p === "object" && (p as { signer_kind?: unknown }).signer_kind === "node";
}

/** The string that is signed — defined in ONE place. */
export function wishWriteCanonical(
  p: Pick<WishWriteProof, "space_id" | "record_kind" | "record_id" | "signer_id">,
  record: WishRecord,
): string {
  return `space-wishes-write|${p.space_id}|${p.record_kind}|${p.record_id}|${p.signer_id}|${canonicalValue(record)}`;
}

/**
 * Sign a record with the own account key. `null` when this device cannot sign
 * (no account key, no certificate yet): the record then stays on this device
 * and no member takes it — `space-wishes.ts` says so instead of hiding it.
 * No fingerprint window: voting is an ordinary tap.
 */
export async function createWishWriteProof(kind: WishKind, record: WishRecord): Promise<WishWriteProof | null> {
  const identity = hausIdentity(record?.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!record?.spaceId || !record.id) return null;
  if (!record.updatedAt || !Number.isFinite(Date.parse(record.updatedAt))) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId);
  if (!cert) return null;
  const base = { space_id: record.spaceId, record_kind: kind, record_id: record.id, signer_id: identity.deviceId };
  const account_signature = await signWithAccountKey(wishWriteCanonical(base, record), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    signer_identity_public_key_jwk: identity.publicKeyJwk,
    signer_account_key_jwk: accountKeyJwk,
    signer_account_key_cert: cert,
    account_signature,
  };
}

/**
 * Receiver check: form, binding to house/kind/id of the record, the future
 * limit and the full account-key chain over the WHOLE record. Says only WHO
 * wrote exactly this record — whether that one may, decides the caller.
 */
export async function verifyWishWriteProof(
  record: WishRecord | null | undefined,
  expected: { spaceId: string; kind: WishKind; now?: number },
): Promise<WishWriteProof | null> {
  const rec = record as (WishRecord & { writeProof?: WishWriteProof }) | null | undefined;
  if (!rec || typeof rec !== "object") return null;
  const p = rec.writeProof;
  if (!p || typeof p !== "object" || p.v !== 1) return null;
  if (p.space_id !== expected.spaceId || rec.spaceId !== expected.spaceId) return null;
  if (p.record_kind !== expected.kind) return null;
  if (typeof p.record_id !== "string" || p.record_id !== rec.id) return null;
  if (typeof p.signer_id !== "string" || !p.signer_id) return null;
  if (typeof rec.updatedAt !== "string") return null;
  const at = Date.parse(rec.updatedAt);
  if (!Number.isFinite(at)) return null;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return null;
  const okChain = await verifyStoredAccountKeyChain({
    senderDeviceId: p.signer_id,
    identityPublicKeyJwk: p.signer_identity_public_key_jwk,
    accountKeyJwk: p.signer_account_key_jwk,
    accountKeyCert: p.signer_account_key_cert,
    payload: wishWriteCanonical(p, rec),
    accountSignature: p.account_signature,
  });
  return okChain ? p : null;
}

/**
 * 2702x — receiver check of a node's proof: the same binding and future limit
 * as a member's, the signature against `nodeKeyJwk` — the key from the
 * founder's `node` record for exactly `expected.nodeId`. Says only that this
 * node wrote exactly this record; whether it may, decides the caller.
 */
export async function verifyWishNodeProof(
  record: WishRecord | null | undefined,
  expected: { spaceId: string; kind: WishKind; nodeId: string; nodeKeyJwk: JsonWebKey; now?: number },
): Promise<WishNodeProof | null> {
  const rec = record as (WishRecord & { writeProof?: unknown }) | null | undefined;
  if (!rec || typeof rec !== "object") return null;
  const p = rec.writeProof as WishNodeProof | undefined;
  if (!isWishNodeProof(p) || p.v !== 1) return null;
  if (p.space_id !== expected.spaceId || rec.spaceId !== expected.spaceId) return null;
  if (p.record_kind !== expected.kind) return null;
  if (typeof p.record_id !== "string" || p.record_id !== rec.id) return null;
  if (p.signer_id !== expected.nodeId || typeof p.node_signature !== "string" || !p.node_signature) return null;
  if (typeof rec.updatedAt !== "string") return null;
  const at = Date.parse(rec.updatedAt);
  if (!Number.isFinite(at)) return null;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return null;
  const ok = await verifyData(expected.nodeKeyJwk, p.node_signature, wishWriteCanonical(p, rec));
  return ok ? p : null;
}
