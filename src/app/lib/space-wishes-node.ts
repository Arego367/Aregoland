/**
 * Aregoland — the sealed way between a house and a node that moderates its
 * Wünsche (2702x; card 6.135 „Ein Knoten moderiert“, 6.73).
 *
 * WHY NOT THE HOUSE SYNC. The house sync is a 1:1 libsignal session per
 * device; a node has none (6.73: content-blind, no private inbox) and we give
 * it no libsignal either. It has its node key (ECDSA P-256) — the same curve
 * the one sealing door already speaks: `encryptForRecipient` (ECDH + HKDF +
 * AES-GCM, PWv1, 2952). So a packet to the node is sealed to its node key and
 * goes over `POST /space-node-send`; a packet from the node arrives as the
 * frame `node_wishes`, sealed to this device's opening key. The server sees the
 * house and the node, never what is inside.
 *
 * WHAT A SEAL DOES NOT SAY: who sealed it (the sender's key is thrown away).
 * Who it is from stands in the frame, stamped by the server from the proven
 * session; every RECORD inside still carries its own signature and is checked
 * against its own signer (`space-wishes.ts`). The node takes the member list
 * and snapshots only from the founder (server-stamped `from_founder`).
 *
 * This module only seals, sends and opens — what goes in and what comes out
 * is `space-wishes.ts`'s business (no import back, no cycle).
 */

import { hausSessionToken } from '@/app/lib/identities/haus-identity';

import { decryptFromSender, encryptForRecipient } from "@/app/lib/cross-owner-crypto";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { postSealedToNode } from "@/app/lib/space-nodes";
import type { UserIdentity } from "@/app/auth/identity";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Seal a JSON payload to a node's key — base64 of the PWv1 blob. */
export async function sealForNode(nodeId: string, nodeKeyJwk: JsonWebKey, payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const blob = await encryptForRecipient(nodeId, nodeKeyJwk, bytes.slice().buffer);
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * Hand a payload to ONE node of the house. Fire-and-forget like the house
 * sync: a node that is offline catches up from the founder's next snapshot.
 */
export async function postToNode(spaceId: string, node: { nodeId: string; nodeKeyJwk: JsonWebKey }, payload: unknown, kind: "wishes" | "site" = "wishes"): Promise<boolean> {
  try {
    const token = hausSessionToken(spaceId) /* 3301 (H1) */;
    if (!token) return false;
    const enc = await sealForNode(node.nodeId, node.nodeKeyJwk, payload);
    return await postSealedToNode(spaceId, node.nodeId, enc, token, kind);
  } catch {
    return false;
  }
}

/** Open a node's packet sealed to this device — the parsed payload, or null. */
export async function openFromNode(enc: unknown, identity: Pick<UserIdentity, "deviceId" | "privateKeyJwk"> | null | undefined): Promise<unknown | null> {
  if (typeof enc !== "string" || !enc || !identity?.deviceId) return null;
  const key = getOpeningKey(identity);
  if (!key) return null;
  try {
    const plain = await decryptFromSender(key, identity.deviceId, new Blob([fromBase64(enc).slice().buffer]));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}
