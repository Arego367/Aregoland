/**
 * The server calls about vault devices (597am): which browser extensions the
 * account has, adding one, removing one. Only a full device calls them — signed
 * over the account's anchor, which the extension itself never holds.
 *
 * Since 3828e what the server's answer declares about each vault device is
 * read by the core (`core/src/cards/passwords/feed.rs`, card 0.134.5).
 */

import { getEudiHash, getSigningKey, loadIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { dropRefusedSessionToken, waitForSessionToken } from "@/app/auth/session-token";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

export interface VaultDeviceInfo {
  deviceId: string;
  deviceName: string;
  publicKeyJwk: JsonWebKey | null;
  createdAt: string;
  lastSeenAt: string | null;
}

/** How long the list waits for this run's session token (the inbox line's `auth_ok`). */
const VAULT_LIST_TOKEN_WAIT_MS = 20_000;

/** The account's vault devices; `null` when the server did not answer usefully. */
export async function listVaultDevices(): Promise<VaultDeviceInfo[] | null> {
  const eudi = getEudiHash();
  if (!eudi) return null;
  try {
    // 3435b: the vault feed asks right at the start, before the line's
    // `auth_ok` — without a token the answer was a 401 in every start's report
    // (#46, #50, #61, #64). Wait for the token as the own-cluster call does;
    // without one nothing goes out, and the feed keeps what stands.
    const token = await waitForSessionToken(VAULT_LIST_TOKEN_WAIT_MS);
    if (!token) return null;
    const resp = await fetch("/identity/list", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-token": token },
      body: JSON.stringify({ eudi_hash: eudi }),
    });
    if (resp.status === 401) dropRefusedSessionToken(token);
    if (!resp.ok) return null;
    const data: unknown = await resp.json();
    await whenCards();
    const read = queryCard<{ devices: string | null }>(CoreCard.Passwords, { feed: { q: "devices", answer: JSON.stringify(data) } });
    return read.devices === null ? null : (JSON.parse(read.devices) as VaultDeviceInfo[]);
  } catch {
    return null;
  }
}

/** Why a call was refused, as the server said it (`device_not_verified`, …). */
export class VaultDeviceCallError extends Error {}

async function signedCall(path: "/identity/link-vault" | "/identity/unlink-vault", target: { deviceId: string; publicKeyJwk?: JsonWebKey; deviceName?: string }): Promise<void> {
  const eudi = getEudiHash();
  const identity = loadIdentity();
  if (!eudi || !identity) throw new VaultDeviceCallError("no_account");
  const timestamp = new Date().toISOString();
  const action = path === "/identity/link-vault" ? "identity_link_vault" : "identity_unlink_vault";
  const signature = await signData(getSigningKey(identity), identity.deviceId + action + eudi + target.deviceId + timestamp);
  const resp = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eudi_hash: eudi,
      device_id: identity.deviceId,
      public_key_jwk: identity.publicKeyJwk,
      target_device_id: target.deviceId,
      ...(target.publicKeyJwk ? { target_public_key_jwk: target.publicKeyJwk } : {}),
      ...(target.deviceName ? { device_name: target.deviceName } : {}),
      signature,
      timestamp,
    }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => null)) as { error?: string } | null;
    throw new VaultDeviceCallError(err?.error ?? `http_${resp.status}`);
  }
}

export function linkVaultDevice(target: { deviceId: string; publicKeyJwk: JsonWebKey; deviceName: string }): Promise<void> {
  return signedCall("/identity/link-vault", target);
}

export function unlinkVaultDevice(deviceId: string): Promise<void> {
  return signedCall("/identity/unlink-vault", { deviceId });
}
