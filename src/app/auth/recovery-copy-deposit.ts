/**
 * The sealed recovery copy at our server — depositing it (5356ax, plan 5148p K).
 *
 * What a device needs after every other one is lost — the account secret and
 * the Nest addresses — lies at our server sealed to the account's recovery
 * PUBLIC key (the record v:2's `pub`, `account-proof-fp.ts`). Only the 7 words
 * or the QR code open it (`openRecoveryCopy`); the server stores 4190 bytes it
 * cannot read (`POST /identity/recovery-copy`, 5356aw).
 *
 * WHO DEPOSITS: every device of the account, for the profile active on it, that
 * holds the secret. It needs only the public half, so any own device
 * seals again when what it would deposit changed — a new key (made, renewed or
 * a pending one in force), a rotated account secret, other Nest addresses. A
 * memo per device (a hash of key and content) says what this device last
 * deposited; it deposits only on a change, so a device that is still on an old
 * secret stops as soon as it has it and deposits the new one then.
 *
 * WHAT IT HOLDS: `{v:1, account_secret, nest:[urls], profile}` — `profile` is
 * "main" or the separated profile's id. While a profile is active, every
 * `aregoland_*` key on the device is that profile's (`profiles.ts`): its own
 * record v:2, its own secret, its own Nest addresses — so the same path
 * deposits each profile's copy, sealed to that profile's own key (5356bl).
 *
 * THE TAG: one row per profile under an opaque tag.
 *  - main: a hash over the account's anchor, so every device writes the same
 *    row (the server could compute it — and learns only „this is the main
 *    copy", which every account has);
 *  - a separated profile: a hash over the profile's recovery PUBLIC key, which
 *    every device of the profile holds and the server never sees (it knows
 *    only the fingerprint, under another domain) — so it cannot tie the row to
 *    the profile. A new key gives a new tag; the device names the tag it last
 *    deposited under (`replaces`) and the server drops that row, so no copy
 *    sealed to an old key stays behind.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";
import { getEudiHash, loadIdentity } from "@/app/auth/identity";
import { getAccountSecret, ACCOUNT_SECRET_CHANGED_EVENT } from "@/app/auth/account-secret";
import { getSessionToken } from "@/app/auth/session-token";
import { getSigningKey } from "@/app/auth/signing-key";
import { signData } from "@/app/auth/crypto";
import { ACCOUNT_PROOF_FP_EVENT, getAccountProofRecord } from "@/app/auth/account-proof-fp";
import { getNestByteTransport, NEST_ENDPOINTS_CHANGED_EVENT } from "@/app/lib/nest/nest-byte-transport";
import { sealRecoveryCopy } from "@/app/lib/crypto/recovery-key";

export const RECOVERY_COPY_DEPOSITED_KEY = localKey("aregoland_recovery_copy_deposited", {
  stays: "cache",
  why: "Prüfwert dessen, was DIESES Gerät zuletzt als versiegelte Konto-Rettungs-Kopie hinterlegt hat — nur damit es bei einer Änderung neu versiegelt.",
});

const DOMAIN_TAG = "aregoland/recovery-copy-tag/v1|main|";
const DOMAIN_PROFILE_TAG = "aregoland/recovery-copy-tag/v1|profile|";
const DOMAIN_MEMO = "aregoland/recovery-copy-memo/v1|";

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The main copy's tag: the same on every device of the account. */
export async function mainCopyTag(eudiHash: string): Promise<string> {
  return b64url(await sha256(DOMAIN_TAG + eudiHash)).slice(0, 43);
}

/** A separated profile's tag: over its recovery public key (base64url raw). */
export async function profileCopyTag(publicKey: string): Promise<string> {
  return b64url(await sha256(DOMAIN_PROFILE_TAG + publicKey)).slice(0, 43);
}

/**
 * The content of the active profile's copy as text, keys in a fixed order and the
 * addresses sorted, so the same state always gives the same text. null when
 * this device has nothing to deposit (no secret).
 */
export function recoveryCopyContent(): string | null {
  const secret = getAccountSecret();
  if (!secret) return null;
  const nest = Array.from(new Set(getNestByteTransport().getEndpoints().map((e) => e.url))).sort();
  return JSON.stringify({ v: 1, account_secret: secret, nest, profile: activeSignalIdentityId() ?? "main" });
}

interface DepositMemo { memo: string; tag: string }

function readMemo(): DepositMemo | null {
  const raw = readLocal(RECOVERY_COPY_DEPOSITED_KEY);
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as DepositMemo;
    if (m && typeof m.memo === "string" && typeof m.tag === "string") return m;
  } catch { /* the plain memo of 5356ax */ }
  return { memo: raw, tag: "" };
}

export type DepositOutcome = "deposited" | "current" | "nothing" | "failed";

let running: Promise<DepositOutcome> | null = null;
let again = false;

/**
 * Seals and deposits the main copy when what this device would deposit is not
 * what it last deposited. Quiet: no notice, a failure is tried again at the
 * next start or change.
 */
export function depositRecoveryCopyIfStale(): Promise<DepositOutcome> {
  if (running) { again = true; return running; }
  running = (async () => {
    let out: DepositOutcome;
    do {
      again = false;
      out = await depositOnce();
    } while (again);
    return out;
  })().finally(() => { running = null; });
  return running;
}

async function depositOnce(): Promise<DepositOutcome> {
  const rec = getAccountProofRecord();
  const identity = loadIdentity();
  const eudiHash = getEudiHash();
  const content = recoveryCopyContent();
  if (!rec || rec.v !== 2 || !identity || !eudiHash || content === null) return "nothing";
  const memo = hex(await sha256(DOMAIN_MEMO + rec.pub + "|" + JSON.stringify(rec.kdf) + "|" + content));
  const last = readMemo();
  if (last?.memo === memo) return "current";

  let blob: string;
  try {
    blob = await sealRecoveryCopy(rec.pub, content);
  } catch {
    return "failed"; // e.g. more addresses than fit; the server keeps the older copy
  }
  const tag = activeSignalIdentityId() === null ? await mainCopyTag(eudiHash) : await profileCopyTag(rec.pub);
  const replaces = last && last.tag && last.tag !== tag ? last.tag : undefined;
  const token = getSessionToken();
  let proof: { signature?: string; timestamp?: string } = {};
  if (!token) {
    if (identity.keyType === "webauthn") return "failed"; // no touch for a quiet write
    const timestamp = new Date().toISOString();
    const raw = Uint8Array.from(atob(blob.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const blobHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)));
    proof = {
      timestamp,
      signature: await signData(getSigningKey(identity), identity.deviceId + "recovery_copy" + eudiHash + tag + blobHash + timestamp),
    };
  }
  try {
    const resp = await fetch("/identity/recovery-copy", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
      // 5356bf: the record rides along — a new device needs it to open the copy with the words.
      body: JSON.stringify({ device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, tag, blob, kdf: rec.kdf, ...(replaces ? { replaces } : {}), ...proof }),
    });
    if (!resp.ok) return "failed";
  } catch {
    return "failed";
  }
  writeLocal(RECOVERY_COPY_DEPOSITED_KEY, JSON.stringify({ memo, tag })); // refused: deposits again next time
  return "deposited";
}

let wired = false;

/** Start: deposit when stale, and again on every change of key, secret or Nest addresses. */
export function initRecoveryCopyDeposit(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const nudge = () => { void depositRecoveryCopyIfStale(); };
  window.addEventListener(ACCOUNT_PROOF_FP_EVENT, nudge);
  window.addEventListener(ACCOUNT_SECRET_CHANGED_EVENT, nudge);
  window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, nudge);
  nudge();
}
