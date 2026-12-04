/**
 * A new recovery key made WITHOUT the old one (CEO 5356x, option A): it is a
 * pending successor of the account record (`account-proof-fp.ts`) and becomes
 * the record only after 7 days on each device — counted from when THAT device
 * first saw it — unless an own device answers „Nein" (a stop). A stop holds
 * until a signed renewal; the maker may withdraw it without blocking.
 *
 * The rules are the core's (card 2 part `proofPending`, cards module,
 * `core/src/cards/account/proof_pending.rs`); this file declares its store
 * keys. The device signatures are made and checked here against the roster
 * (5356ah).
 */
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard, whenCards } from "@/app/lib/core/app-core";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster } from "@/app/lib/account-devices";
import { ACCOUNT_PROOF_FP_EVENT, getAccountProofRecord } from "@/app/auth/account-proof-fp";
import type { Argon2Record } from "@/app/lib/crypto/argon2";

/** The pending successor with its stop or withdrawal. Travels in pot `account_proof_pending`. */
export const ACCOUNT_PROOF_PENDING_KEY = localKey("aregoland_account_proof_pending", {
  travels: "pot",
  pot: "account_proof_pending",
});

/** LWW stamp of the value pot (managed by the sync engine via `atKey`). */
export const ACCOUNT_PROOF_PENDING_AT_KEY = localKey("aregoland_account_proof_pending_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** When THIS device first saw the pending key: its own 7 days start there. */
export const ACCOUNT_PROOF_PENDING_SEEN_KEY = localKey("aregoland_account_proof_pending_seen", {
  stays: "device",
  why: "Jedes Gerät zählt die 7 Tage ab dem Moment, in dem es den neuen Schlüssel selbst gesehen hat — ein vordatierter Eintrag gewinnt so nichts.",
});

// ── The adapter (5356ah) ─────────────────────────────────────────────────────


/** A pending key was made, taken, stopped, withdrawn or came into force here. */
export const ACCOUNT_PROOF_PENDING_EVENT = "aregoland-account-proof-pending-changed";

export interface PendingRecoveryKey {
  v: 1;
  fp: string;
  pub: string;
  kdf: Argon2Record;
  base: string;
  by: string;
  sig: string;
  stop?: { by: string; sig: string };
  withdrawn?: { sig: string };
}

/** What this device shows about a pending key. */
export type PendingState =
  | { state: "none" }
  | { state: "waiting"; fp: string; base: string; until: number; mine: boolean }
  | { state: "stopped"; fp: string; mine: boolean };

type Kind = "pending" | "stop" | "withdraw";

async function ask<T>(question: Record<string, unknown>): Promise<T> {
  await whenCards();
  return queryCard<T>(CoreCard.Account, { proofPending: question });
}

async function act<T>(action: Record<string, unknown>): Promise<T> {
  await whenCards();
  return actCard<T>(CoreCard.Account, { proofPending: action });
}

function announce(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(ACCOUNT_PROOF_PENDING_EVENT)); } catch { /* noop */ }
}

async function message(kind: Kind, fp: string, base: string): Promise<string> {
  const text = await ask<string | null>({ q: "message", kind, fp, base });
  if (!text) throw new Error(`proofPending: no message for ${kind}`);
  return text;
}

/** This device's signature over the signed text of `kind`. */
async function sign(kind: Kind, fp: string, base: string): Promise<{ by: string; sig: string } | null> {
  const identity = loadIdentity();
  if (!identity) return null;
  try {
    return { by: identity.deviceId, sig: await signData(getSigningKey(identity), await message(kind, fp, base)) };
  } catch {
    return null;
  }
}

/** Is `sig` the signature of own device `by` over the text of `kind`? Checked against the own roster. */
async function signedByOwnDevice(kind: Kind, fp: string, base: string, by: unknown, sig: unknown): Promise<boolean> {
  if (typeof by !== "string" || typeof sig !== "string" || !by || !sig) return false;
  const self = loadIdentity();
  const key = by === self?.deviceId ? self.publicKeyJwk : getAccountRoster().find((d) => d.deviceId === by)?.publicKeyJwk;
  if (!key) return false;
  try {
    return await verifyAnyIdentitySignature(key, sig, await message(kind, fp, base));
  } catch {
    return false;
  }
}

/** Every signature a record carries holds (pending and withdrawal by its maker, the stop by an own device). */
async function signaturesHold(rec: PendingRecoveryKey): Promise<boolean> {
  if (!(await signedByOwnDevice("pending", rec.fp, rec.base, rec.by, rec.sig))) return false;
  if (rec.stop && !(await signedByOwnDevice("stop", rec.fp, rec.base, rec.stop.by, rec.stop.sig))) return false;
  if (rec.withdrawn && !(await signedByOwnDevice("withdraw", rec.fp, rec.base, rec.by, rec.withdrawn.sig))) return false;
  return true;
}

function asRecord(raw: unknown): PendingRecoveryKey | null {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try { v = JSON.parse(raw); } catch { return null; }
  }
  const r = v as Partial<PendingRecoveryKey> | null;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.fp !== "string" || typeof r.base !== "string") return null;
  return r as PendingRecoveryKey;
}

/** The stored record (stale or not) — what the pot sends. */
export async function getPendingRecord(): Promise<PendingRecoveryKey | null> {
  const text = await ask<string | null>({ q: "get" });
  return text === null ? null : (JSON.parse(text) as PendingRecoveryKey);
}

/** May a record from another device stand here? Its signatures, then the core's rules. */
export async function mayTakePending(raw: unknown): Promise<boolean> {
  const rec = asRecord(raw);
  if (!rec || !(await signaturesHold(rec))) return false;
  return ask<boolean>({ q: "may", incoming: JSON.stringify(rec) });
}

/** A record from another device (pot, pairing): stored only where it may stand. */
export async function takePending(raw: unknown): Promise<boolean> {
  const rec = asRecord(raw);
  if (!rec || !(await signaturesHold(rec))) return false;
  const { ok, wrote } = await act<{ ok: boolean; wrote: boolean }>({ op: "take", raw: JSON.stringify(rec) });
  if (wrote) announce();
  return ok;
}

/**
 * „Habe ich nicht mehr": a new key made without the old one waits 7 days on
 * every device. `false` when the core refuses (one already waits, or a stop
 * holds until a signed renewal).
 */
export async function makePendingKey(key: { publicKey: string; record: Argon2Record; fingerprint: string }): Promise<boolean> {
  const base = getAccountProofRecord()?.fp;
  if (!base) return false;
  const signed = await sign("pending", key.fingerprint, base);
  if (!signed) return false;
  const { ok, wrote } = await act<{ ok: boolean; wrote: boolean }>({
    op: "make", pub: JSON.stringify(key.publicKey), kdf: JSON.stringify(key.record), base, by: signed.by, sig: signed.sig,
  });
  if (wrote) announce();
  return ok;
}

/** „Nein" on this device: the pending key never comes into force (until a signed renewal). */
export async function stopPendingKey(): Promise<boolean> {
  const rec = await getPendingRecord();
  if (!rec) return false;
  const signed = await sign("stop", rec.fp, rec.base);
  if (!signed) return false;
  const { ok, wrote } = await act<{ ok: boolean; wrote: boolean }>({ op: "stop", by: signed.by, sig: signed.sig });
  if (wrote) announce();
  return ok;
}

/** „Neuen Schlüssel zurücknehmen" on the device that made it: gone, without blocking a new one. */
export async function withdrawPendingKey(): Promise<boolean> {
  const rec = await getPendingRecord();
  const self = loadIdentity();
  if (!rec || !self || rec.by !== self.deviceId) return false;
  const signed = await sign("withdraw", rec.fp, rec.base);
  if (!signed) return false;
  const { ok, wrote } = await act<{ ok: boolean; wrote: boolean }>({ op: "withdraw", sig: signed.sig });
  if (wrote) announce();
  return ok;
}

/** What this device shows. */
export async function pendingState(): Promise<PendingState> {
  return ask<PendingState>({ q: "state", selfId: loadIdentity()?.deviceId ?? "" });
}

/**
 * Has this device's own 7 days passed without a stop? Then the pending key
 * becomes the account record here. Asked at start and every hour.
 */
export async function promotePendingKey(): Promise<boolean> {
  const { promoted } = await act<{ promoted: boolean }>({ op: "promote" });
  if (promoted) {
    announce();
    if (typeof window !== "undefined") {
      try { window.dispatchEvent(new Event(ACCOUNT_PROOF_FP_EVENT)); } catch { /* noop */ }
    }
  }
  return promoted;
}
