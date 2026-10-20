// 3304 — the app half of the EUDI round trip against the federal sandbox
// (server: `signaling-server/eudi-sandbox.js`, doors `/eudi/sandbox/*`).
//
// The app never sees the presentation: the wallet talks to the server
// directly. The app only opens the round trip (signed, so nobody can push
// their own ID card through someone else's account), shows the wallet link,
// and asks how it went. The level itself is then read from `/whoami` with
// owner proof — the round trip's status is the trigger, not the number (**S17**).

import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { applyWalletProvenFsk, mirrorProvenAge } from "@/app/auth/fsk";
import { noteServerAccountState } from "@/app/lib/child-lock";
import { askAccountTruth } from "@/app/lib/account-truth";

/** Whether this server can run the round trip now (lever on AND certificate in). */
export async function eudiSandboxReady(): Promise<boolean> {
  try {
    const r = await fetch("/eudi/sandbox/info", { cache: "no-store" });
    if (!r.ok) return false;
    const data = (await r.json()) as { ready?: unknown };
    return data?.ready === true;
  } catch {
    return false;
  }
}

export type EudiStart =
  | { ok: true; transactionId: string; walletUrl: string; expiresAt: number }
  | { ok: false; errorCode: string };

export async function startEudiSandbox(identity: UserIdentity): Promise<EudiStart> {
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    // Word for word what the server checks (`POST /eudi/sandbox/start`).
    signature = await signData(getSigningKey(identity), identity.deviceId + "eudi_sandbox_start" + timestamp);
  } catch {
    return { ok: false, errorCode: "sign" };
  }
  let resp: Response;
  try {
    resp = await fetch("/eudi/sandbox/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: identity.deviceId, signature, timestamp, public_key_jwk: identity.publicKeyJwk }),
    });
  } catch {
    return { ok: false, errorCode: "offline" };
  }
  let data: { transaction_id?: unknown; wallet_url?: unknown; expires_at?: unknown; error?: unknown } = {};
  try { data = await resp.json(); } catch { /* no JSON body */ }
  if (!resp.ok) return { ok: false, errorCode: typeof data.error === "string" ? data.error : `http_${resp.status}` };
  const expiresAt = Date.parse(String(data.expires_at ?? ""));
  if (typeof data.transaction_id !== "string" || typeof data.wallet_url !== "string" || !data.wallet_url.startsWith("openid4vp://") || !Number.isFinite(expiresAt)) {
    return { ok: false, errorCode: "bad_answer" };
  }
  return { ok: true, transactionId: data.transaction_id, walletUrl: data.wallet_url, expiresAt };
}

export type EudiStatus =
  | { state: "pending" }
  | { state: "done"; provenAge: number; provenFsk: number; raised: boolean }
  | { state: "failed"; reason: string }
  | { state: "unknown" };

export async function readEudiSandboxStatus(transactionId: string): Promise<EudiStatus> {
  try {
    const r = await fetch(`/eudi/sandbox/status/${encodeURIComponent(transactionId)}`, { cache: "no-store" });
    if (r.status === 404) return { state: "failed", reason: "expired" };
    if (!r.ok) return { state: "unknown" };
    const d = (await r.json()) as { state?: unknown; proven_age?: unknown; proven_fsk?: unknown; raised?: unknown; reason?: unknown };
    if (d.state === "pending") return { state: "pending" };
    if (d.state === "done" && typeof d.proven_fsk === "number") {
      return { state: "done", provenAge: typeof d.proven_age === "number" ? d.proven_age : d.proven_fsk, provenFsk: d.proven_fsk, raised: d.raised === true };
    }
    if (d.state === "failed") return { state: "failed", reason: typeof d.reason === "string" ? d.reason : "failed" };
    return { state: "unknown" };
  } catch {
    return { state: "unknown" };
  }
}

/**
 * After a round trip that raised the account: read the level from the
 * server with owner proof and mirror it as proven. Returns the level the
 * server holds, or null when it could not be read (the next `/whoami` brings
 * it then, labelled as taken over from the account).
 */
export async function mirrorWalletProvenFsk(identity: UserIdentity): Promise<number | null> {
  const truth = await askAccountTruth(identity);
  if (truth.status !== "ok") return null;
  noteServerAccountState({ level: truth.fsk });
  applyWalletProvenFsk(truth.fsk);
  // 3304i: the age comes the same way — from the owner answer, not the status.
  mirrorProvenAge(truth.ageProven);
  return truth.fsk;
}
