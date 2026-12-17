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
 *
 * 3510dd: while no founder device is online the node commits the group's
 * membership itself (daemon/node-mls-committer.js). For that a device of the
 * house that holds no group state hands the node one of its own KeyPackages
 * over the Olm line (`offerKeyPackageToHouseNodes`, kind `mls_keypackage`, at
 * most every 30 min per house), and takes the node's Welcome
 * (`takeNodeWelcome`, kind `mls_welcome_from_node`).
 */
import { mlsCore } from "@/app/lib/mls/group-manager";
import { base64ToBytes } from "@/app/lib/mls/group-store";
import type { MlsWelcomeInner } from "@/app/lib/mls/welcome";
import { houseNodeReaders, nodeListFor, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { verifyNodeMlsKeyPackages } from "@/app/lib/node-olm-bundle";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

/*
 * 4930e: whose KeyPackage is taken, which one, and when an own one is offered
 * are the core's (card 6 part `roles`, `core/src/cards/house/node_mls.rs`,
 * card 0 0.134.8). Here stay the node list read, the grant's check of the
 * bundle, the credential read, the memory of what was used and offered, the
 * KeyPackage made and the Olm sends.
 */

/** KeyPackages this device already put into a commit — a node consumes each once. */
const used = new Set<string>();

async function credentialNames(encoded: string, nodeId: string): Promise<boolean> {
  try {
    // The core reads the key package (its basic credential's device id; 3901a).
    return (await mlsCore()).mls_key_package_identity(base64ToBytes(encoded)) === nodeId;
  } catch {
    return false;
  }
}

/** One fresh KeyPackage of the house's node, checked against the grant — or null. */
export async function fetchNodeKeyPackage(args: { myDeviceId: string; spaceId: string; nodeId: string }): Promise<string | null> {
  const space = loadSpaces().find((s) => s.id === args.spaceId);
  const readers = space ? houseNodeReaders(space) : [];
  if (!houseRoles<boolean>("nodeKpWanted", { space: T(space ? { id: space.id } : null), readers: T(readers), nodeId: T(args.nodeId) })) return null;
  for (const fresh of [false, true]) {
    const row = (await nodeListFor(args.spaceId, args.myDeviceId, fresh))?.find((n) => n.id === args.nodeId);
    const kps = row?.olm_bundle ? await verifyNodeMlsKeyPackages(space!, row.olm_bundle) : null;
    const kp = await houseRolesAsync<string | null>("nodeKpPick", { kps: T(kps ?? []), used: T([...used]) }, {
      kpNames: (k: string) => credentialNames(k, args.nodeId),
    });
    if (kp) {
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

const offered = new Map<string, number>();

/** 3510dd: a fresh own KeyPackage to the house's nodes, when this device holds no group state of an MLS house. Returns the nodes reached. */
export async function offerKeyPackageToHouseNodes(spaceId: string, myDeviceId: string, now = Date.now()): Promise<number> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const nodes = space ? houseNodeReaders(space) : [];
  const due = houseRoles<boolean>("nodeKpOfferDue", {
    space: T(space ? { encryptionProtocol: space.encryptionProtocol ?? null } : null), readers: T(nodes), now: T(now), last: T(offered.get(spaceId) ?? null),
  });
  if (!due) return 0;
  const signal = await import("@/app/lib/signal");
  const { hausSignalScope } = await import("@/app/lib/identities/haus-identity");
  const { registrationId } = await signal.initializeSignal(hausSignalScope(spaceId));
  const { hasGroupForSpace } = await import("@/app/lib/mls/group-manager");
  if (await hasGroupForSpace(spaceId, registrationId)) return 0;
  const { generateKeyPackageBatch, storePrivatePackages } = await import("@/app/lib/mls/key-package");
  const [kp] = await generateKeyPackageBatch(myDeviceId, 1);
  if (!kp) return 0;
  storePrivatePackages([kp]);
  offered.set(spaceId, now);
  let n = 0;
  for (const nodeId of nodes) {
    if (await sendToNodeOverOlm({ myDeviceId, spaceId, nodeId, message: { kind: "mls_keypackage", spaceId, keyPackage: kp.encodedPublic } })) n++;
  }
  // 6553: the check aid for P186 (the app shows no encryption mode, card 4.46).
  // 6553i: warn, not info — under Node it goes to stderr; the isolated vector
  // writer reads stdout as its JSON (scripts/native-shared/run.ts).
  console.warn(`[mls/6553] KeyPackage offered to the house's node: ${n} of ${nodes.length} reached`, spaceId);
  return n;
}

/** 3510dd: kind `mls_welcome_from_node` — join the house's group from the node's Welcome. */
export async function takeNodeWelcome(msg: Record<string, unknown>, ctx: { spaceId: string; myDeviceId: string }): Promise<boolean> {
  const { joinWelcomeFromHouseNode } = await import("@/app/lib/mls/welcome");
  return joinWelcomeFromHouseNode(msg.inner, ctx.spaceId, ctx.myDeviceId);
}

/** Test seam: forget when this device last offered. */
export function forgetKeyPackageOffers(): void {
  offered.clear();
}
