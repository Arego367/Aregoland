/**
 * The account's proof fingerprint on every device (2941cq, decision B of 2941cj).
 *
 * A remote suspension (`device-suspension.ts`, 1159) carries the fingerprint of
 * the EUDI proof that opens the target again. Nobody could check that this
 * fingerprint belongs to the account: the server never sees the proof, and the
 * target usually does not hold it. So a confirmed device in the wrong hands
 * could sign a made-up fingerprint and lock a target for good — there is no
 * remote way back (S4/S11).
 *
 * Since 2941cq every device keeps the account's fingerprint itself and refuses
 * a suspension that carries a different one. The server learns nothing new: the
 * value travels end to end — in the pairing anchor (same envelope as the
 * account secret) and over the device sync (pot `account_proof_fp`, sealed with
 * the account secret).
 *
 * ── Who may change it ────────────────────────────────────────────────────────
 * Any device on the sync channel could claim a fingerprint, the stolen one too.
 * So a stored fingerprint is only REPLACED by a record that proves knowledge of
 * the proof behind the stored one: each record carries `commit` =
 * H(commit | H(renew | proof)), and a successor carries the inner value
 * (`reveal`) of its predecessor. Revealing it gives away neither the old nor
 * the new proof. This is the legitimate renewal (`renewRecoveryProof`, a fresh
 * proof after removing a device): the renewing device held the old proof.
 * `reveals` keeps the last few, so a device that slept through two renewals
 * still finds its own step.
 *
 * ── The gaps, named (P14) ────────────────────────────────────────────────────
 * - A device that never received a fingerprint (offline since before 2941cq,
 *   no sync partner) accepts any suspension, as before. The first record it
 *   receives is taken as is.
 * - A reveal is public once sent. Until every device has taken the renewal, a
 *   device still holding the old commit would also take a forged successor
 *   that copies the reveal. The window closes as soon as the renewal arrives.
 * - A device that invents its own proof while another device holds the
 *   account's (two proofs in one account) cannot replace the fingerprint. Its
 *   suspensions would be refused, so the issuing screen does not offer them
 *   (`ownProofMatchesAccount`).
 */

import { normalizeEudiProofValue, type EudiProof } from "@/app/auth/eudi-recovery";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { Argon2Record } from "@/app/lib/crypto/argon2";

// 3996a: the record, the replacement rule with its hashes, the own proof's
// adoption and the verdicts live in the core's account card (part `proofFp`,
// start module); here stay the proof's normalisation and the change event.

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { proofFp: question });
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { proofFp: action });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** The proof as the core hashes it: its source and its normalised value. */
function normalized(proof: EudiProof): { source: string; value: string } {
  return { source: proof.source, value: normalizeEudiProofValue(proof.value, proof.source) };
}

function announce(): void {
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(ACCOUNT_PROOF_FP_EVENT)); } catch { /* noop */ }
  }
}

/** The record. Travels in pot `account_proof_fp` (`account-proof-fp-sync.ts`). */
export const ACCOUNT_PROOF_FP_KEY = localKey("aregoland_account_proof_fp", {
  travels: "pot",
  pot: "account_proof_fp",
});

/** LWW stamp of the value pot (managed by the sync engine via `atKey`). */
export const ACCOUNT_PROOF_FP_AT_KEY = localKey("aregoland_account_proof_fp_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** Local change of the record — the sync engine distributes on it. */
export const ACCOUNT_PROOF_FP_EVENT = "aregoland-account-proof-fp-changed";

export interface AccountProofRecordV1 {
  v: 1;
  /** `eudiProofFingerprint` of the account's proof — what a suspension carries. */
  fp: string;
  /** H(commit | reveal) — what a successor has to open. */
  commit: string;
  /** Reveals of the predecessors, oldest first. */
  reveals: string[];
}

/**
 * 5356o (plan 5148w): the account's recovery key. Only its public half —
 * the key itself (7 words / QR) is shown once and kept by the person. A
 * successor is taken only when the old key signed it (`links`), or, from
 * v:1, when `v1` opens the stored commit. The core checks both.
 */
export interface AccountProofRecordV2 {
  v: 2;
  /** SHA-256("aregoland/recovery-pub/v1" ‖ pub), hex — what a suspension carries. */
  fp: string;
  /** Raw P-256 public key, base64url. */
  pub: string;
  /** The Argon2id record the key is derived under. */
  kdf: Argon2Record;
  /** The reveal that opened the v:1 commit this key replaced. */
  v1?: string;
  /** The predecessors, oldest first: each signs the next fingerprint. */
  links: { pub: string; sig: string }[];
}

export type AccountProofRecord = AccountProofRecordV1 | AccountProofRecordV2;

export function parseAccountProofRecord(raw: unknown): AccountProofRecord | null {
  const text = ask<string | null>({ q: "parse", raw: wire(raw) });
  return text === null ? null : JSON.parse(text) as AccountProofRecord;
}

export function getAccountProofRecord(): AccountProofRecord | null {
  const text = ask<string | null>({ q: "get" });
  return text === null ? null : JSON.parse(text) as AccountProofRecord;
}

/** Writes the record. Returns false when the store refused it. */
export function storeAccountProofRecord(rec: AccountProofRecord, announceIt = true): boolean {
  const stored = act<boolean>({ op: "store", rec: wire(rec) });
  if (stored && announceIt) announce();
  return stored;
}

/**
 * May `incoming` stand in place of `stored`? Yes without a stored record, yes
 * for the same fingerprint, otherwise only with a reveal that opens the stored
 * commit.
 */
export async function mayReplaceAccountProof(
  stored: AccountProofRecord | null,
  incoming: AccountProofRecord | null,
): Promise<boolean> {
  return ask<boolean>({ q: "may", stored: wire(stored ?? undefined), incoming: wire(incoming ?? undefined) });
}

/** A record from another device (pairing anchor). Stored only where it may stand. */
export async function takeIncomingAccountProof(raw: unknown): Promise<boolean> {
  const { ok, wrote } = act<{ ok: boolean; wrote: boolean }>({ op: "take", raw: wire(raw) });
  if (wrote) announce();
  return ok;
}

/**
 * This device's own proof (new, renewed, typed in on a restore). Becomes the
 * account's record where nothing stands yet, or where `prevProof` opens the
 * stored commit. Otherwise the stored record stays (`kept`): two proofs in one
 * account, the account's wins.
 */
export async function adoptOwnProof(
  proof: EudiProof,
  prevProof: EudiProof | null,
): Promise<"stored" | "same" | "kept"> {
  const { ret, wrote } = act<{ ret: "stored" | "same" | "kept"; wrote: boolean }>({
    op: "adopt", proof: wire(normalized(proof)), prev: wire(prevProof ? normalized(prevProof) : undefined),
  });
  if (wrote) announce();
  return ret;
}

/**
 * 5356o: a new recovery key becomes the account's record — where nothing
 * stands yet, where `link` (the old key's signature over the new fingerprint,
 * `signRecoverySuccessor`) continues the stored key, or where `prevProof`
 * (this device's written-down v:1 proof) opens the stored v:1 commit.
 * Otherwise `kept`: the account's record stays.
 */
export function adoptRecoveryKey(
  key: { publicKey: string; record: Argon2Record },
  link: { pub: string; sig: string } | null,
  prevProof: EudiProof | null,
): "stored" | "same" | "kept" {
  const { ret, wrote } = act<{ ret: "stored" | "same" | "kept"; wrote: boolean }>({
    op: "adoptKey",
    pub: wire(key.publicKey),
    kdf: wire(key.record),
    link: wire(link ?? undefined),
    prev: wire(prevProof ? normalized(prevProof) : undefined),
  });
  if (wrote) announce();
  return ret;
}

/**
 * The target's question to a verified suspension flag. `missing` = this device
 * holds no fingerprint and accepts as before 2941cq.
 */
export function suspensionFingerprintVerdict(fp: string): "match" | "differs" | "missing" {
  return ask<"match" | "differs" | "missing">({ q: "verdict", fp: wire(fp) });
}

/**
 * Would a suspension with this proof be taken by devices that hold the
 * account's fingerprint? `true` without a stored record (nothing to differ
 * from). The issuing screen offers the suspension only then.
 */
export async function ownProofMatchesAccount(proof: EudiProof | null): Promise<boolean> {
  return ask<boolean>({ q: "matches", proof: wire(proof ? normalized(proof) : undefined) });
}
