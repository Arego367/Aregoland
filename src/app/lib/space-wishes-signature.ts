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

/*
 * 4016a: the checks run on the core (`core/src/cards/house/wishes_proof.rs`,
 * card 6 6.141 part 9a, start module), asked with the same questions as
 * `space-role-signature.ts` — the chain check, this device's signer, the
 * certificate and the signature (`roleRules`); the node key's ECDSA check is
 * the core's own, as is the five minutes a stamp may lie ahead. A check that
 * holds answers the record's own `writeProof`.
 */

import { roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";
import type { WishKind, WishRecord } from "@/app/lib/space-wishes";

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
  return houseRoles<boolean>('isWishNodeProof', { p: T(p) });
}

/** The string that is signed — defined in ONE place. */
export function wishWriteCanonical(
  p: Pick<WishWriteProof, "space_id" | "record_kind" | "record_id" | "signer_id">,
  record: WishRecord,
): string {
  return houseRoles<string>('wishWriteCanonical', { p: T(p), record: T(record) });
}

/**
 * Sign a record with the own account key. `null` when this device cannot sign
 * (no account key, no certificate yet): the record then stays on this device
 * and no member takes it — `space-wishes.ts` says so instead of hiding it.
 * No fingerprint window: voting is an ordinary tap.
 */
export async function createWishWriteProof(kind: WishKind, record: WishRecord): Promise<WishWriteProof | null> {
  return houseRolesAsync<WishWriteProof | null>('createWishWriteProof', { kind: T(kind), record: T(record) }, roleRules);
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
  const ok = await houseRolesAsync<boolean>('verifyWishWriteProof', { record: T(record), expected: T(expected) }, roleRules);
  return ok ? (record as unknown as { writeProof: WishWriteProof }).writeProof : null;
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
  const ok = await houseRolesAsync<boolean>('verifyWishNodeProof', { record: T(record), expected: T(expected) }, roleRules);
  return ok ? (record as unknown as { writeProof: WishNodeProof }).writeProof : null;
}
