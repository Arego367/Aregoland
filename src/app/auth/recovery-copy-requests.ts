/**
 * Requests for the sealed recovery copy (5356bf, CEO 5356az option A).
 *
 * A device that lost every other one asks our server for the copy
 * (`/recovery-copy/request`, gated by the account anchor — the 662 interim,
 * the wallet check comes in there). The copy goes out only 24 h later,
 * doubled for every earlier request of the account within 30 days. Meanwhile
 * every own device reads the request (`/recovery-copy/requests`, nudged by
 * `recovery_copy_requested`) and asks its person „Jemand holt gerade die Kopie
 * deiner Konto-Rettung — warst du das?"; a „Nein" (`/recovery-copy/cancel`,
 * signed by that device) stops it for good.
 *
 * The screens — the notice on own devices and the waiting card in „Konto
 * zurückholen" — follow on the designer's order (5356bb). This module holds the
 * state they show: `getOpenRecoveryCopyRequests()` on an own device,
 * `getPendingCopyRequest()` on the asking one, with an event on every change.
 */

import { localKey, readLocal, writeLocal, dropLocal } from "@/app/lib/local-store";
import { getEudiHash, loadIdentity } from "@/app/auth/identity";
import { getSessionToken } from "@/app/auth/session-token";
import { getSigningKey } from "@/app/auth/signing-key";
import { signData } from "@/app/auth/crypto";
import { openRecoveryCopy } from "@/app/lib/crypto/recovery-key";
import { readRecoveryCopyContent, type RecoveryCopyContent } from "@/app/auth/recovery-copy-deposit";
import type { Argon2Record } from "@/app/lib/crypto/argon2";

export const RECOVERY_COPY_REQUESTS_EVENT = "aregoland-recovery-copy-requests-changed";

export const RECOVERY_COPY_REQUESTS_KEY = localKey("aregoland_recovery_copy_requests", {
  stays: "cache",
  why: "Offene Anfragen nach der Konto-Rettungs-Kopie, wie unser Server sie zuletzt nannte — nur für den Hinweis „warst du das?“ auf diesem Gerät.",
});
export const RECOVERY_COPY_PENDING_KEY = localKey("aregoland_recovery_copy_pending_request", {
  stays: "device",
  why: "Die eigene Anfrage nach der Konto-Rettungs-Kopie auf dem neuen Gerät (Nummer und ab wann sie kommt), damit das Warten einen Neustart übersteht.",
});

export interface CopyRequest {
  request_id: string;
  requested_at: string;
  release_at: string;
  cancelled_at: string | null;
}

export interface PendingCopyRequest {
  requestId: string;
  releaseAt: string;
  eudiHash: string;
}

export interface FetchedCopy {
  tag: string;
  blob: string;
  kdf: Argon2Record | null;
}

function emit(): void {
  try { window.dispatchEvent(new Event(RECOVERY_COPY_REQUESTS_EVENT)); } catch { /* no window (tests) */ }
}

function readJson<T>(key: string): T | null {
  try { const raw = readLocal(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}

// ── on an own device ─────────────────────────────────────────────────────────

/** The requests of the last 30 days this device last heard of, newest first. */
export function getRecoveryCopyRequests(): CopyRequest[] {
  const list = readJson<CopyRequest[]>(RECOVERY_COPY_REQUESTS_KEY);
  return Array.isArray(list) ? list : [];
}

/** The requests the notice asks about: not cancelled, not yet handed out. */
export function getOpenRecoveryCopyRequests(now = Date.now()): CopyRequest[] {
  return getRecoveryCopyRequests().filter((r) => !r.cancelled_at && Date.parse(r.release_at) > now);
}

/** Asks the server for the account's requests; `false` when it could not. */
export async function checkRecoveryCopyRequests(): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !getEudiHash()) return false;
  const token = getSessionToken();
  let proof: { signature?: string; timestamp?: string } = {};
  if (!token) {
    if (identity.keyType === "webauthn") return false; // no touch for a quiet read
    const timestamp = new Date().toISOString();
    proof = { timestamp, signature: await signData(getSigningKey(identity), identity.deviceId + "recovery_copy_requests" + timestamp) };
  }
  try {
    const resp = await fetch("/recovery-copy/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
      body: JSON.stringify({ device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, ...proof }),
    });
    if (!resp.ok) return false;
    const data = (await resp.json()) as { requests?: unknown };
    const list = Array.isArray(data.requests) ? (data.requests as CopyRequest[]).filter((r) =>
      r && typeof r.request_id === "string" && typeof r.release_at === "string" && typeof r.requested_at === "string") : [];
    const text = JSON.stringify(list);
    if (readLocal(RECOVERY_COPY_REQUESTS_KEY) !== text) {
      writeLocal(RECOVERY_COPY_REQUESTS_KEY, text);
      emit();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * „Nein": this device stops the request, signed with its own key (a hardware
 * key asks for the touch — it is a deliberate tap). `true` = the server took it.
 */
export async function cancelRecoveryCopyRequest(requestId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity) return false;
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), identity.deviceId + "recovery_copy_cancel" + requestId + timestamp);
  } catch {
    return false;
  }
  try {
    const resp = await fetch("/recovery-copy/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: identity.deviceId, request_id: requestId, timestamp, signature, public_key_jwk: identity.publicKeyJwk }),
    });
    if (!resp.ok) return false;
  } catch {
    return false;
  }
  await checkRecoveryCopyRequests();
  return true;
}

let wired = false;

/** Start: read the requests now, again when the server nudges and when the device comes back online. */
export function initRecoveryCopyRequests(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const nudge = () => { void checkRecoveryCopyRequests(); };
  window.addEventListener("online", nudge);
  nudge();
}

// ── on the device that asks ──────────────────────────────────────────────────

/** The request this device made and still waits on, or null. */
export function getPendingCopyRequest(): PendingCopyRequest | null {
  const p = readJson<PendingCopyRequest>(RECOVERY_COPY_PENDING_KEY);
  return p && typeof p.requestId === "string" && typeof p.releaseAt === "string" ? p : null;
}

export type CopyRequestResult =
  | { status: "requested"; releaseAt: string }
  | { status: "no_copy" | "too_many" | "failed" };

/** Asks for the copy of the account behind `eudiHash`, signed with this device's key. */
export async function requestRecoveryCopy(eudiHash: string): Promise<CopyRequestResult> {
  const identity = loadIdentity();
  if (!identity) return { status: "failed" };
  const timestamp = new Date().toISOString();
  try {
    const signature = await signData(getSigningKey(identity), identity.deviceId + "recovery_copy_request" + eudiHash + timestamp);
    const resp = await fetch("/recovery-copy/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eudi_hash: eudiHash, device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, timestamp, signature }),
    });
    if (resp.status === 429) return { status: "too_many" };
    if (!resp.ok) return { status: "failed" };
    const data = (await resp.json()) as { found?: boolean; request_id?: string; release_at?: string };
    if (!data.found) return { status: "no_copy" };
    if (typeof data.request_id !== "string" || typeof data.release_at !== "string") return { status: "failed" };
    writeLocal(RECOVERY_COPY_PENDING_KEY, JSON.stringify({ requestId: data.request_id, releaseAt: data.release_at, eudiHash }));
    emit();
    return { status: "requested", releaseAt: data.release_at };
  } catch {
    return { status: "failed" };
  }
}

export type CopyFetchResult =
  | { status: "waiting"; releaseAt: string }
  | { status: "cancelled" }
  | { status: "ready"; copies: FetchedCopy[] }
  | { status: "none" | "failed" };

/** Asks whether the copy may come now; a „Nein" ends the pending request. */
export async function fetchRecoveryCopy(): Promise<CopyFetchResult> {
  const pending = getPendingCopyRequest();
  const identity = loadIdentity();
  if (!pending || !identity) return { status: "none" };
  const timestamp = new Date().toISOString();
  try {
    const signature = await signData(getSigningKey(identity), identity.deviceId + "recovery_copy_fetch" + pending.requestId + timestamp);
    const resp = await fetch("/recovery-copy/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: pending.requestId, device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, timestamp, signature }),
    });
    if (!resp.ok) return { status: "failed" };
    const data = (await resp.json()) as { waiting?: boolean; release_at?: string; cancelled?: boolean; copies?: FetchedCopy[] };
    if (data.cancelled) {
      dropLocal(RECOVERY_COPY_PENDING_KEY);
      emit();
      return { status: "cancelled" };
    }
    if (data.waiting && typeof data.release_at === "string") return { status: "waiting", releaseAt: data.release_at };
    return Array.isArray(data.copies) ? { status: "ready", copies: data.copies } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/** An opened copy, read as content 2 (5931e: a content-1 copy reads too). */
export type OpenedCopy = RecoveryCopyContent;

/**
 * Opens the copy that belongs to what the person typed or scanned (7 words or
 * the QR text): the main profile's or a separated profile's — each is sealed
 * to its own key, `profile` says which ("main" or the profile's id). null when
 * no copy opens with it — another key looks the same as a damaged copy.
 */
export async function openFetchedRecoveryCopy(text: string, copies: FetchedCopy[]): Promise<OpenedCopy | null> {
  for (const copy of copies) {
    if (!copy.kdf) continue;
    try {
      // One reader for every content version (core `copyRead`), so a copy
      // deposited by a newer or older app opens alike (5931q).
      const content = await readRecoveryCopyContent(await openRecoveryCopy(text, copy.kdf, copy.blob));
      if (content) return content;
    } catch { /* another key or damaged: try the next */ }
  }
  return null;
}

/** After the account is back: the pending request is done. */
export function clearPendingCopyRequest(): void {
  dropLocal(RECOVERY_COPY_PENDING_KEY);
  emit();
}
