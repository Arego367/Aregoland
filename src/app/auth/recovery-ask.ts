/**
 * „warst du das?" on the other own devices (5356cq; sheet
 * Konto-Rettung-Erneuern-5356.html, pills „Anderes Gerät" and „Kopie wird
 * geholt"; Aras Q1370: a WINDOW on opening the app, gone only after an answer).
 *
 * Two questions, one form:
 *  • a copy of the Konto-Rettung is being fetched for a new device
 *    (`recovery-copy-requests.ts`, 5356bf) — „Nein" stops it at our server,
 *    signed by this device;
 *  • a new recovery key was made WITHOUT the old one on another own device
 *    (`account-proof-pending.ts`, 5356ag) — „Nein" is this device's signed stop,
 *    which travels in the pot `account_proof_pending`.
 * The copy request comes first: it goes out sooner. „Ja, das war ich" closes
 * the question on THIS device only (each own device asks its person, as the
 * sheet says); the answer is kept here so the window does not come back.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { getOpenRecoveryCopyRequests, cancelRecoveryCopyRequest, RECOVERY_COPY_REQUESTS_EVENT } from "@/app/auth/recovery-copy-requests";
import { ACCOUNT_PROOF_PENDING_EVENT, pendingState, stopPendingKey } from "@/app/auth/account-proof-pending";

export type RecoveryAsk =
  | { kind: "copy"; id: string; releaseAt: number }
  | { kind: "key"; id: string; until: number };

/** The questions this device's person answered „Ja, das war ich" to. */
export const RECOVERY_ASK_YES_KEY = localKey("aregoland_recovery_ask_yes", {
  stays: "device",
  why: "Welche „warst du das?“-Fragen zur Konto-Rettung (Kopie geholt, neuer Schlüssel) die Person auf diesem Gerät mit „Ja“ beantwortet hat, damit das Fenster nicht wiederkommt.",
});

/** Events after which the open question may have changed. */
export const RECOVERY_ASK_EVENTS = [RECOVERY_COPY_REQUESTS_EVENT, ACCOUNT_PROOF_PENDING_EVENT] as const;

/** Kept answers: the newest few are enough — a request lives 30 days, a pending key 7. */
const YES_KEEP = 32;

function answeredYes(): string[] {
  try {
    const list = JSON.parse(readLocal(RECOVERY_ASK_YES_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function askKey(ask: RecoveryAsk): string {
  return `${ask.kind}:${ask.id}`;
}

/** The question to put now, or null. */
export async function currentRecoveryAsk(now = Date.now()): Promise<RecoveryAsk | null> {
  const yes = new Set(answeredYes());
  const copy = getOpenRecoveryCopyRequests(now)
    .map((r): RecoveryAsk => ({ kind: "copy", id: r.request_id, releaseAt: Date.parse(r.release_at) }))
    .find((a) => !yes.has(askKey(a)));
  if (copy) return copy;
  let state;
  try {
    state = await pendingState();
  } catch {
    return null;
  }
  if (state.state !== "waiting" || state.mine) return null;
  const key: RecoveryAsk = { kind: "key", id: state.fp, until: state.until };
  return yes.has(askKey(key)) ? null : key;
}

/** „Ja, das war ich": this device does not ask again. */
export function answerRecoveryAskYes(ask: RecoveryAsk): void {
  const list = answeredYes().filter((k) => k !== askKey(ask));
  list.push(askKey(ask));
  writeLocal(RECOVERY_ASK_YES_KEY, JSON.stringify(list.slice(-YES_KEEP)));
}

/** „Nein": stops the copy at our server or the new key everywhere. `false` = it did not get through. */
export async function answerRecoveryAskNo(ask: RecoveryAsk): Promise<boolean> {
  try {
    return ask.kind === "copy" ? await cancelRecoveryCopyRequest(ask.id) : await stopPendingKey();
  } catch {
    return false;
  }
}
