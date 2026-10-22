/**
 * 3510cq — THE HOUSE'S NODE IN ITS MLS GROUP (card 6.73).
 *
 * A main node for the whole house reads the house (Aras Q355); in a house on
 * MLS that means one more leaf in its group while the house's grant for it
 * holds. The acting founder device's reconcile counts it
 * (`houseNodeReadersOf` → `nodes` in `mls/auto-switch.ts`), and here are the
 * two things that differ from a member device:
 *
 *  - its KeyPackage comes from its bundle on the server's node list, taken
 *    only when the node key the house's grant names signed it
 *    (`verifyNodeMlsKeyPackages`) and its credential names the node; a member
 *    device's comes P2P from the id handshake (`fetchKeyPackageForUser`);
 *  - its Welcome goes over the node's Olm line (`sendToNodeOverOlm`, kind
 *    `mls_welcome`) — a node has no pair room. The node takes it only from the
 *    founder's side (daemon/node-mls.js).
 *
 * When the grant goes, the node leaves `nodes`, and the reconcile removes its
 * leaf whether or not every member's device list is in (`planMlsMembership`):
 * the next epoch is closed to it.
 */
import { loadMls } from "@/app/lib/mls";
import { base64ToBytes } from "@/app/lib/mls/group-store";
import type { MlsWelcomeInner } from "@/app/lib/mls/welcome";
import { houseNodeReaders, nodeListFor, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { verifyNodeMlsKeyPackages } from "@/app/lib/node-olm-bundle";
import { loadSpaces } from "@/app/lib/spaces-domain";

/** KeyPackages this device already put into a commit — a node consumes each once. */
const used = new Set<string>();

async function credentialNames(encoded: string, nodeId: string): Promise<boolean> {
  try {
    const mls = await loadMls();
    const decoded = mls.decodeMlsMessage(base64ToBytes(encoded), 0);
    const m = Array.isArray(decoded) ? decoded[0] : decoded;
    if (!m || m.wireformat !== "mls_key_package") return false;
    const cred = m.keyPackage.leafNode.credential as { credentialType?: string; identity?: Uint8Array };
    return cred.credentialType === "basic" && !!cred.identity && new TextDecoder().decode(cred.identity) === nodeId;
  } catch {
    return false;
  }
}

/** One fresh KeyPackage of the house's node, checked against the grant — or null. */
export async function fetchNodeKeyPackage(args: { myDeviceId: string; spaceId: string; nodeId: string }): Promise<string | null> {
  const space = loadSpaces().find((s) => s.id === args.spaceId);
  if (!space || !houseNodeReaders(space).includes(args.nodeId)) return null;
  for (const fresh of [false, true]) {
    const row = (await nodeListFor(args.spaceId, args.myDeviceId, fresh))?.find((n) => n.id === args.nodeId);
    const kps = row?.olm_bundle ? await verifyNodeMlsKeyPackages(space, row.olm_bundle) : null;
    for (const kp of kps ?? []) {
      if (used.has(kp) || !(await credentialNames(kp, args.nodeId))) continue;
      used.add(kp);
      return kp;
    }
  }
  return null;
}

/** The Welcome to the house's node, over its Olm line. `true` when the server put it on the line. */
export function sendMlsWelcomeToNode(args: { myDeviceId: string; nodeId: string; inner: MlsWelcomeInner }): Promise<boolean> {
  return sendToNodeOverOlm({
    myDeviceId: args.myDeviceId, spaceId: args.inner.spaceId, nodeId: args.nodeId,
    message: { kind: "mls_welcome", spaceId: args.inner.spaceId, inner: args.inner },
  });
}

/** Test seam: forget the KeyPackages used. */
export function forgetUsedNodeKeyPackages(): void {
  used.clear();
}
