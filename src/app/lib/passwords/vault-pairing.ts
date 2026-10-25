/**
 * Pairing a browser extension as a vault device (597am, card 13.8).
 *
 * The extension shows `AG1v:<deviceId>:<raw public key>:<label>` (QR and text).
 * A FULL device of the account scans it and
 *   1. registers it at the server (`/identity/link-vault`, signed over the
 *      anchor — the extension never sees the anchor);
 *   2. hands it, sealed to its public key over its inbox, ONLY what it needs to
 *      find the own devices: the vault channel, their ids, the short code;
 *   3. shows the short code, which the person types into the extension — so
 *      the extension knows the parcel comes from the device in front of them.
 * The vault key itself comes later over the vault feed (`vault-feed.ts`), anew
 * at every meeting, so it follows the account secret's rotation.
 *
 * Never the account secret, never the EUDI hash: that is the whole point of
 * the vault device (ceo 597al).
 *
 * Since 3828e what the extension declares about itself — its label, cut and
 * cleaned, and the browser it names — is read by the core
 * (`core/src/cards/passwords/feed.rs`, card 0.134.5); the key check of the
 * code (WebCrypto) and the calls stay here.
 */

import { parseAregoCode, stampAregoCode } from "@/app/lib/arego-code";
import { base64UrlToBytes, bytesToBase64Url, jwkFromRawPoint } from "@/app/lib/device-pairing";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { deviceIdSelfCertifies } from "@/app/lib/learned-identity-keys";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { newPairCode } from "@/app/lib/pairing-code-gate";
import { getEudiHash, loadIdentity, readOwnClusterDevices } from "@/app/auth/identity";
import { deriveVaultChannelId, VAULT_ANCHOR_TYPE, VAULT_ANCHOR_VERSION, type VaultAnchor } from "./vault-material";
import { linkVaultDevice } from "./vault-device-api";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

export { VAULT_ANCHOR_TYPE, VAULT_ANCHOR_VERSION, type VaultAnchor } from "./vault-material";

export interface VaultDeviceQr {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /** What the extension says it is — „Chrome auf Windows". Shown, never trusted for anything. */
  label: string;
}

const LABEL_MAX = 60;

/** Read an extension's code; `null` for anything else or a key that does not certify the id. */
export async function parseVaultDeviceQr(scanned: string): Promise<VaultDeviceQr | null> {
  const code = parseAregoCode(scanned.trim());
  if (code?.type !== "vault") return null;
  const parts = code.body.split(":");
  if (parts.length !== 3) return null;
  const [deviceId, keyB64, labelB64] = parts;
  let publicKeyJwk: JsonWebKey | null = null;
  let labelBytes: Uint8Array;
  try {
    publicKeyJwk = jwkFromRawPoint(base64UrlToBytes(keyB64));
    labelBytes = base64UrlToBytes(labelB64);
  } catch {
    return null;
  }
  await whenCards();
  const hex = Array.from(labelBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const label = JSON.parse(queryCard<string>(CoreCard.Passwords, { feed: { q: "label", bytes: hex } })) as string;
  if (!publicKeyJwk || !deviceId) return null;
  try {
    if (!deviceIdSelfCertifies(await deriveDeviceIdFromJwk(publicKeyJwk), deviceId)) return null;
  } catch {
    return null;
  }
  return { deviceId, publicKeyJwk, label };
}

/** The extension's side of the code (597r builds the extension on it). */
export function buildVaultDeviceQr(deviceId: string, rawPublicKey: Uint8Array, label: string): string {
  const labelBytes = new TextEncoder().encode(label.slice(0, LABEL_MAX));
  return stampAregoCode("vault", `${deviceId}:${bytesToBase64Url(rawPublicKey)}:${bytesToBase64Url(labelBytes)}`);
}

/**
 * Register the extension and hand it its parcel. Returns the short code the
 * person types into the extension. Throws `VaultDeviceCallError` with the
 * server's reason (`device_not_verified`, `device_id_taken`, …).
 */
export async function pairVaultDevice(target: VaultDeviceQr, deviceName: string): Promise<string> {
  const self = loadIdentity();
  const eudi = getEudiHash();
  if (!self || !eudi) throw new Error("vault_pairing_no_account");
  await linkVaultDevice({ deviceId: target.deviceId, publicKeyJwk: target.publicKeyJwk, deviceName });
  const { devices } = await readOwnClusterDevices();
  const peers = devices.filter((d) => !d.isStorageDevice).map((d) => d.deviceId);
  if (!peers.includes(self.deviceId)) peers.push(self.deviceId);
  const pairCode = newPairCode();
  const anchor: VaultAnchor = {
    v: VAULT_ANCHOR_VERSION,
    kind: "vault",
    channel: await deriveVaultChannelId(eudi),
    peers,
    pair_code: pairCode,
    from: self.deviceId,
  };
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, JSON.stringify(anchor));
  relayToInbox(target.deviceId, { type: VAULT_ANCHOR_TYPE, sealed, from: self.deviceId });
  return pairCode;
}

/** The browser an extension's label names — for its name in the device list. */
export function vaultDeviceBrowser(label: string): "Chrome" | "Firefox" | "Edge" | "Brave" | null {
  return queryCard<"Chrome" | "Firefox" | "Edge" | "Brave" | null>(CoreCard.Passwords, { feed: { q: "browser", label: JSON.stringify(label) } });
}
