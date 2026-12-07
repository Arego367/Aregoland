/**
 * The sealed recovery copy at our server — depositing it (5356ax, plan 5148p K).
 *
 * What a device needs after every other one is lost — the account secret and
 * the Nest addresses — lies at our server sealed to the account's recovery
 * PUBLIC key (the record v:2's `pub`, `account-proof-fp.ts`). Only the 7 words
 * or the QR code open it (`openRecoveryCopy`); the server stores 16478 bytes it
 * cannot read (`POST /identity/recovery-copy`, 5356aw; form 2 since 5931d).
 *
 * WHO DEPOSITS: every device of the account, for the profile active on it, that
 * holds the secret. It needs only the public half, so any own device
 * seals again when what it would deposit changed — a new key (made, renewed or
 * a pending one in force), a rotated account secret, other Nest addresses. A
 * memo per device (a hash of key and content) says what this device last
 * deposited; it deposits only on a change, so a device that is still on an old
 * secret stops as soon as it has it and deposits the new one then.
 *
 * WHAT IT HOLDS (content 2, 5931e — built by the core, card 2 part `recovery`
 * `copy`): `{v:2, account_secret, nest:[urls], profile}` — `profile` is
 * "main" or the separated profile's id — and what the join after „Konto
 * zurückholen" needs besides, as the Nest vault carried it: in the main copy
 * the guardians of a child account (`guardian_ids`), this device's account
 * recovery key (`account_recovery_jwk`, 5713) and every separated profile
 * (`identities`: its cluster, secret and recovery key); in a profile's copy its
 * own entry of `identities`. While a profile is active, every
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
import { getEudiHash, getVerwalter, loadIdentity } from "@/app/auth/identity";
import { getAccountSecret, ACCOUNT_SECRET_CHANGED_EVENT } from "@/app/auth/account-secret";
import { getSessionToken } from "@/app/auth/session-token";
import { getSigningKey } from "@/app/auth/signing-key";
import { signData } from "@/app/auth/crypto";
import { ACCOUNT_PROOF_FP_EVENT, getAccountProofRecord } from "@/app/auth/account-proof-fp";
import { getNestByteTransport, NEST_ENDPOINTS_CHANGED_EVENT } from "@/app/lib/nest/nest-byte-transport";
import { sealRecoveryCopy } from "@/app/lib/crypto/recovery-key";
import { isChildAccount } from "@/app/lib/child-lock";
import { accountRecoveryKeyForVault, identitiesForVault } from "@/app/lib/identities/identity-recovery";
import { IDENTITIES_CHANGED_EVENT } from "@/app/lib/identities/registry";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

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
 * The content of the active profile's copy as text (the core: keys in a fixed
 * order, lists sorted), so the same state always gives the same text. null
 * when this device has nothing to deposit (no secret). Needs the cards module.
 */
export function recoveryCopyContent(): string | null {
  const secret = getAccountSecret();
  if (!secret) return null;
  const profile = activeSignalIdentityId();
  const main = profile === null;
  return queryCard<string | null>(CoreCard.Account, { recovery: {
    q: "copy",
    secret,
    nest: getNestByteTransport().getEndpoints().map((e) => e.url),
    profile: profile ?? undefined,
    guardians: main && isChildAccount() ? getVerwalter() : undefined,
    accountKey: (main ? accountRecoveryKeyForVault() : null) ?? undefined,
    identities: identitiesForVault(),
  } });
}

/** One separated profile as the copy carries it (`VaultIdentity` of the Nest vault). */
export interface RecoveryCopyIdentity {
  id: string;
  profile_root: string;
  account_secret: string;
  recovery_jwk: JsonWebKey;
  nickname: string;
  created_at: string;
  hidden: boolean;
}

/** An opened copy, read as content 2 (content 1 reads with no guardians and no profiles). */
export interface RecoveryCopyContent {
  v: 2;
  account_secret: string;
  nest: string[];
  profile: string;
  /** Main copy only: the guardians of a child account (empty for an adult). */
  guardian_ids?: string[];
  /** Main copy only: the account recovery key of the device that sealed it (5713). */
  account_recovery_jwk?: JsonWebKey;
  identities?: RecoveryCopyIdentity[];
}

/** Reads an opened copy's content (`openRecoveryCopy`); null for a foreign or empty one. */
export async function readRecoveryCopyContent(content: string): Promise<RecoveryCopyContent | null> {
  await whenCards();
  const text = queryCard<string | null>(CoreCard.Account, { recovery: { q: "copyRead", content } });
  return text === null ? null : JSON.parse(text) as RecoveryCopyContent;
}

interface DepositMemo { memo: string; tag: string; off?: boolean }

function readMemo(): DepositMemo | null {
  const raw = readLocal(RECOVERY_COPY_DEPOSITED_KEY);
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as DepositMemo;
    if (m && typeof m.memo === "string" && typeof m.tag === "string") return m;
  } catch { /* the plain memo of 5356ax */ }
  return { memo: raw, tag: "" };
}

/**
 * Did this device last deposit the active profile's copy, and is it not
 * removed? Read without asking the server (rows and lines that only show it).
 */
export function recoveryCopyStands(): boolean {
  const m = readMemo();
  return !!m && !!m.tag && !m.off;
}

function writeMemo(m: DepositMemo): void {
  writeLocal(RECOVERY_COPY_DEPOSITED_KEY, JSON.stringify(m)); // refused: deposits again next time
}

/**
 * „off" (5356bu): the person removed the rescue („Rettung entfernen", on this
 * or another device) — our server takes no copy under this tag until one is
 * deposited with `resume` („Rettung hinterlegen").
 */
export type DepositOutcome = "deposited" | "current" | "off" | "nothing" | "failed";

export interface DepositOptions {
  /** Post even when the memo says current — the page asks the server's answer. */
  force?: boolean;
  /** „Rettung hinterlegen" after „Entfernen": lifts the server's mark. */
  resume?: boolean;
}

let running: Promise<DepositOutcome> | null = null;
let again = false;

/**
 * Seals and deposits the active profile's copy when what this device would
 * deposit is not what it last deposited. Quiet: no notice, a failure is tried
 * again at the next start or change.
 */
export async function depositRecoveryCopyIfStale(opts: DepositOptions = {}): Promise<DepositOutcome> {
  if (opts.force || opts.resume) {
    // An asked-for deposit runs on its own, after a quiet one that runs now.
    if (running) await running.catch(() => undefined);
    return depositOnce(opts);
  }
  if (running) { again = true; return running; }
  running = (async () => {
    let out: DepositOutcome;
    do {
      again = false;
      out = await depositOnce({});
    } while (again);
    return out;
  })().finally(() => { running = null; });
  return running;
}

interface Current {
  rec: { pub: string; kdf: unknown };
  identity: NonNullable<ReturnType<typeof loadIdentity>>;
  eudiHash: string;
  content: string;
  memo: string;
  tag: string;
}

async function current(): Promise<Current | null> {
  await whenCards();
  const rec = getAccountProofRecord();
  const identity = loadIdentity();
  const eudiHash = getEudiHash();
  const content = recoveryCopyContent();
  if (!rec || rec.v !== 2 || !identity || !eudiHash || content === null) return null;
  const memo = hex(await sha256(DOMAIN_MEMO + rec.pub + "|" + JSON.stringify(rec.kdf) + "|" + content));
  const tag = activeSignalIdentityId() === null ? await mainCopyTag(eudiHash) : await profileCopyTag(rec.pub);
  return { rec, identity, eudiHash, content, memo, tag };
}

/** Session token, else this device's signature over `text(ts)`; null for a hardware key (no touch for a quiet call). */
async function proofFor(identity: Current["identity"], text: (timestamp: string) => string): Promise<{ signature?: string; timestamp?: string } | null> {
  if (getSessionToken()) return {};
  if (identity.keyType === "webauthn") return null;
  const timestamp = new Date().toISOString();
  return { timestamp, signature: await signData(getSigningKey(identity), text(timestamp)) };
}

function headers(): Record<string, string> {
  const token = getSessionToken();
  return { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) };
}

async function depositOnce(opts: DepositOptions): Promise<DepositOutcome> {
  const cur = await current();
  if (!cur) return "nothing";
  const { rec, identity, eudiHash, content, memo, tag } = cur;
  const last = readMemo();
  if (!opts.force && !opts.resume && last?.memo === memo) return last.off ? "off" : "current";

  let blob: string;
  try {
    blob = await sealRecoveryCopy(rec.pub, content);
  } catch {
    return "failed"; // e.g. more addresses than fit; the server keeps the older copy
  }
  const replaces = last && last.tag && last.tag !== tag ? last.tag : undefined;
  const raw = Uint8Array.from(atob(blob.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const blobHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)));
  const proof = await proofFor(identity, (ts) => identity.deviceId + "recovery_copy" + eudiHash + tag + blobHash + ts);
  if (!proof) return "failed";
  try {
    const resp = await fetch("/identity/recovery-copy", {
      method: "POST",
      headers: headers(),
      // 5356bf: the record rides along — a new device needs it to open the copy with the words.
      body: JSON.stringify({
        device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, tag, blob, kdf: rec.kdf,
        ...(replaces ? { replaces } : {}), ...(opts.resume ? { resume: true } : {}), ...proof,
      }),
    });
    if (resp.status === 409) {
      const err = await resp.json().catch(() => null) as { error?: string } | null;
      if (err?.error === "copy_off") {
        // The tag that is off stays the one named next time, so a new key
        // cannot slip past the person's „Entfernen".
        writeMemo({ memo, tag: replaces ?? tag, off: true });
        return "off";
      }
    }
    if (!resp.ok) return "failed";
  } catch {
    return "failed";
  }
  writeMemo({ memo, tag });
  return "deposited";
}

/**
 * „Rettung entfernen" (5356bu, CEO option A): our server deletes the active
 * profile's copy and takes none under its tag until „Rettung hinterlegen"
 * resumes. The key record stays. `false` = not removed (offline, refused).
 */
export async function dropRecoveryCopy(): Promise<boolean> {
  if (running) await running.catch(() => undefined);
  const cur = await current();
  if (!cur) return false;
  const { identity, eudiHash, memo, tag } = cur;
  const last = readMemo();
  // A profile whose key changed since its last deposit removes the row it left.
  const target = last && last.tag && last.tag !== tag ? last.tag : tag;
  // A hardware key signs with a touch — this is a deliberate tap.
  let proof: { signature?: string; timestamp?: string } = {};
  if (!getSessionToken()) {
    const timestamp = new Date().toISOString();
    try {
      proof = { timestamp, signature: await signData(getSigningKey(identity), identity.deviceId + "recovery_copy_drop" + eudiHash + target + timestamp) };
    } catch {
      return false;
    }
  }
  try {
    const resp = await fetch("/identity/recovery-copy/drop", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ device_id: identity.deviceId, public_key_jwk: identity.publicKeyJwk, tag: target, ...proof }),
    });
    if (!resp.ok) return false;
  } catch {
    return false;
  }
  writeMemo({ memo, tag: target, off: true });
  return true;
}

let wired = false;

/**
 * Start: deposit when stale, and again on every change of key, secret, Nest
 * addresses or separated profiles (5931e: they ride in the copy). Guardians
 * and the account recovery key change seldom; the next start carries them.
 */
export function initRecoveryCopyDeposit(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const nudge = () => { void depositRecoveryCopyIfStale(); };
  window.addEventListener(ACCOUNT_PROOF_FP_EVENT, nudge);
  window.addEventListener(ACCOUNT_SECRET_CHANGED_EVENT, nudge);
  window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, nudge);
  window.addEventListener(IDENTITIES_CHANGED_EVENT, nudge);
  nudge();
}
