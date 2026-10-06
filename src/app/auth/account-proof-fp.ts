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

import {
  eudiProofFingerprint,
  normalizeEudiProofValue,
  type EudiProof,
} from "@/app/auth/eudi-recovery";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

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

/** How many predecessor reveals a record keeps. */
const MAX_REVEALS = 8;

export interface AccountProofRecord {
  v: 1;
  /** `eudiProofFingerprint` of the account's proof — what a suspension carries. */
  fp: string;
  /** H(commit | reveal) — what a successor has to open. */
  commit: string;
  /** Reveals of the predecessors, oldest first. */
  reveals: string[];
}

const HEX64 = /^[0-9a-f]{64}$/;

export function parseAccountProofRecord(raw: unknown): AccountProofRecord | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try { obj = JSON.parse(raw); } catch { return null; }
  }
  if (!obj || typeof obj !== "object") return null;
  const r = obj as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (typeof r.fp !== "string" || !HEX64.test(r.fp)) return null;
  if (typeof r.commit !== "string" || !HEX64.test(r.commit)) return null;
  const reveals = Array.isArray(r.reveals)
    ? r.reveals.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(-MAX_REVEALS)
    : [];
  return { v: 1, fp: r.fp, commit: r.commit, reveals };
}

export function getAccountProofRecord(): AccountProofRecord | null {
  return parseAccountProofRecord(readLocal(ACCOUNT_PROOF_FP_KEY));
}

/** Writes the record. Returns false when the store refused it. */
export function storeAccountProofRecord(rec: AccountProofRecord, announce = true): boolean {
  const stored = writeLocal(ACCOUNT_PROOF_FP_KEY, JSON.stringify(rec));
  if (stored && announce && typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(ACCOUNT_PROOF_FP_EVENT)); } catch { /* noop */ }
  }
  return stored;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text) as BufferSource);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, "0");
  return hex;
}

/** The inner value a successor reveals. Own domain, never the fingerprint. */
async function proofReveal(proof: EudiProof): Promise<string> {
  return sha256Hex(`aregoland/proof-renew/v1|${proof.source}|${normalizeEudiProofValue(proof.value, proof.source)}`);
}

async function revealCommit(reveal: string): Promise<string> {
  return sha256Hex(`aregoland/proof-commit/v1|${reveal}`);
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
  if (!incoming) return false;
  if (!stored) return true;
  if (incoming.fp === stored.fp) return incoming.commit === stored.commit;
  for (const reveal of incoming.reveals) {
    if (await revealCommit(reveal) === stored.commit) return true;
  }
  return false;
}

/** A record from another device (pairing anchor). Stored only where it may stand. */
export async function takeIncomingAccountProof(raw: unknown): Promise<boolean> {
  const incoming = parseAccountProofRecord(raw);
  if (!incoming) return false;
  const stored = getAccountProofRecord();
  if (stored && stored.fp === incoming.fp && stored.reveals.length >= incoming.reveals.length) return true;
  if (!(await mayReplaceAccountProof(stored, incoming))) return false;
  return storeAccountProofRecord(incoming);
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
  if (!normalizeEudiProofValue(proof.value, proof.source)) return "kept";
  const fp = await eudiProofFingerprint(proof);
  const commit = await revealCommit(await proofReveal(proof));
  const stored = getAccountProofRecord();
  if (!stored) {
    return storeAccountProofRecord({ v: 1, fp, commit, reveals: [] }) ? "stored" : "kept";
  }
  if (stored.fp === fp) return "same";
  if (!prevProof) return "kept";
  const prevReveal = await proofReveal(prevProof);
  if (await revealCommit(prevReveal) !== stored.commit) return "kept";
  const reveals = [...stored.reveals, prevReveal].slice(-MAX_REVEALS);
  return storeAccountProofRecord({ v: 1, fp, commit, reveals }) ? "stored" : "kept";
}

/**
 * The target's question to a verified suspension flag. `missing` = this device
 * holds no fingerprint and accepts as before 2941cq.
 */
export function suspensionFingerprintVerdict(fp: string): "match" | "differs" | "missing" {
  const stored = getAccountProofRecord();
  if (!stored) return "missing";
  return stored.fp === fp ? "match" : "differs";
}

/**
 * Would a suspension with this proof be taken by devices that hold the
 * account's fingerprint? `true` without a stored record (nothing to differ
 * from). The issuing screen offers the suspension only then.
 */
export async function ownProofMatchesAccount(proof: EudiProof | null): Promise<boolean> {
  const stored = getAccountProofRecord();
  if (!stored) return true;
  if (!proof) return false;
  return (await eudiProofFingerprint(proof)) === stored.fp;
}
