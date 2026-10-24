/**
 * Echtheit — the proof of a saved report (3375bk, card 0.1.104).
 *
 * The FINGERPRINT is SHA-256 over a canonical form of exactly what the report
 * carries when it is sent — target, reasons, note, every message with its
 * words, sender, time and the SHA-256 of its media original. The form is
 * written twice, here and in signaling (`reportCanonical` in
 * signaling-server/report-intake.js), with the same cleaning of the words the
 * server applies; the smoke holds both to the same bytes. So the server can
 * build the fingerprint again from what arrives and say whether it is the one
 * it confirmed — „unverändert seit <Zeit>".
 *
 * The device signs the fingerprint with its own key and hands only the
 * fingerprint to us (`POST /support/report-proof`); we answer the time and the
 * AL-ID we confirm it for. No content leaves the device for this.
 */
import { getSessionToken } from "@/app/auth/session-token";
import { signData } from "@/app/auth/crypto";
import { getSigningKey, loadIdentity } from "@/app/auth/identity";
import { reportsAsk, reportsReady } from "@/app/lib/reports-core";
export { reportCanonical, reportFingerprint, REPORT_PROOF_VERSION } from "@/app/lib/report-canonical";

const BASE = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL ?? "";

/** What the device signs — signaling's `reportProofSignedString` (3642bi: the core's). */
export function reportProofSignedString(deviceId: string, fingerprint: string): string {
  return reportsAsk<string>({ q: "proofString", deviceId, fingerprint });
}

export interface ReportProof {
  fingerprint: string;
  /** The device that signed, and its signature over `reportProofSignedString`. */
  deviceId: string;
  signature: string;
  /** Our confirmation — null while it did not reach us yet. */
  confirmedAt: number | null;
  confirmedAlId: string | null;
}

/** Signs the fingerprint on this device. Null when there is no identity to sign with. */
export async function signReportProof(fingerprint: string): Promise<Omit<ReportProof, "confirmedAt" | "confirmedAlId"> | null> {
  await reportsReady();
  const identity = loadIdentity();
  if (!identity) return null;
  const signature = await signData(getSigningKey(identity), reportProofSignedString(identity.deviceId, fingerprint));
  return { fingerprint, deviceId: identity.deviceId, signature };
}

/** Asks us to confirm a signed fingerprint. Null when we could not be reached or refused. */
export async function confirmReportProof(proof: Pick<ReportProof, "fingerprint" | "signature">): Promise<{ confirmedAt: number; alId: string } | null> {
  const token = getSessionToken();
  const identity = loadIdentity();
  if (!token || !identity) return null;
  try {
    const res = await fetch(`${BASE}/support/report-proof`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token },
      body: JSON.stringify({ fingerprint: proof.fingerprint, signature: proof.signature, public_key_jwk: identity.publicKeyJwk }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { confirmedAt?: unknown; alId?: unknown };
    return typeof j.confirmedAt === "number" && typeof j.alId === "string" ? { confirmedAt: j.confirmedAt, alId: j.alId } : null;
  } catch {
    return null;
  }
}
