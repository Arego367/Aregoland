/**
 * The server calls about vault devices (597am): which browser extensions the
 * account has, adding one, removing one. Only a full device calls them — signed
 * over the account's anchor, which the extension itself never holds.
 */

import { getEudiHash, getSigningKey, loadIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { getSessionToken } from "@/app/auth/session-token";

export interface VaultDeviceInfo {
  deviceId: string;
  deviceName: string;
  publicKeyJwk: JsonWebKey | null;
  createdAt: string;
  lastSeenAt: string | null;
}

/** The account's vault devices; `null` when the server did not answer usefully. */
export async function listVaultDevices(): Promise<VaultDeviceInfo[] | null> {
  const eudi = getEudiHash();
  if (!eudi) return null;
  try {
    const token = getSessionToken();
    const resp = await fetch("/identity/list", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
      body: JSON.stringify({ eudi_hash: eudi }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { vault_devices?: unknown };
    if (!Array.isArray(data.vault_devices)) return [];
    return data.vault_devices
      .filter((d): d is Record<string, unknown> => !!d && typeof d === "object" && typeof (d as { device_id?: unknown }).device_id === "string")
      .map((d) => ({
        deviceId: d.device_id as string,
        deviceName: typeof d.device_name === "string" ? d.device_name : "",
        publicKeyJwk: d.public_key_jwk && typeof d.public_key_jwk === "object" ? (d.public_key_jwk as JsonWebKey) : null,
        createdAt: typeof d.created_at === "string" ? d.created_at : "",
        lastSeenAt: typeof d.last_seen_at === "string" ? d.last_seen_at : null,
      }));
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
