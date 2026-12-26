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
 * most every 30 min per house, after a minute when no node took it; asked on
 * every screen by `use-mls-key-offer.ts`), and takes the node's Welcome
 * (`takeNodeWelcome`, kind `mls_welcome_from_node`).
 */
import { mlsCore } from "@/app/lib/mls/group-manager";
import { base64ToBytes } from "@/app/lib/mls/group-store";
import type { MlsWelcomeInner } from "@/app/lib/mls/welcome";
import { houseNodeReaders, nodeListFor, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { verifyNodeMlsKeyPackages } from "@/app/lib/node-olm-bundle";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { logDiag, shortId } from "@/app/lib/diagnostics";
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

/** The core's `OFFER_EVERY_MS` (`core/src/cards/house/node_mls.rs`). */
const OFFER_EVERY_MS = 30 * 60_000;
/** 6832: an offer no node took is due again after this, not after the full pause. */
const OFFER_RETRY_MS = 60_000;

/** When this device last offered, per house and own identity in it (6832: a new profile in the same house offers its own). */
const offered = new Map<string, number>();
const offering = new Set<string>();

export interface KeyPackageOffer { deviceId: string; at: number; reached: number; of: number }
const lastOffers = new Map<string, KeyPackageOffer>();
/** 6832: this device's last offer in a house, in memory — what `house.member-join-away` reads (a build carries no console lines). */
export function lastKeyPackageOffer(spaceId: string): KeyPackageOffer | null {
  return lastOffers.get(spaceId) ?? null;
}

/** 3510dd: a fresh own KeyPackage to the house's nodes, when this device holds no group state of an MLS house. Returns the nodes reached. */
export async function offerKeyPackageToHouseNodes(spaceId: string, myDeviceId: string, now = Date.now()): Promise<number> {
  const key = `${spaceId}|${myDeviceId}`;
  // 6832: a house change and the minute may ask together — one offer at a time.
  if (offering.has(key)) return 0;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const nodes = space ? houseNodeReaders(space) : [];
  const due = houseRoles<boolean>("nodeKpOfferDue", {
    space: T(space ? { encryptionProtocol: space.encryptionProtocol ?? null } : null), readers: T(nodes), now: T(now), last: T(offered.get(key) ?? null),
  });
  if (!due) return 0;
  offering.add(key);
  try {
    const signal = await import("@/app/lib/signal");
    const { hausSignalScope } = await import("@/app/lib/identities/haus-identity");
    const { registrationId } = await signal.initializeSignal(hausSignalScope(spaceId));
    const { hasGroupForSpace } = await import("@/app/lib/mls/group-manager");
    if (await hasGroupForSpace(spaceId, registrationId)) return 0;
    const { generateKeyPackageBatch, storePrivatePackages } = await import("@/app/lib/mls/key-package");
    const [kp] = await generateKeyPackageBatch(myDeviceId, 1);
    if (!kp) return 0;
    storePrivatePackages([kp]);
    offered.set(key, now - OFFER_EVERY_MS + OFFER_RETRY_MS);
    let n = 0;
    for (const nodeId of nodes) {
      if (await sendToNodeOverOlm({ myDeviceId, spaceId, nodeId, message: { kind: "mls_keypackage", spaceId, keyPackage: kp.encodedPublic } })) n++;
    }
    if (n > 0) offered.set(key, now);
    lastOffers.set(spaceId, { deviceId: myDeviceId, at: now, reached: n, of: nodes.length });
    // The check aid for P186 (6553; the app shows no encryption mode, card 4.46).
    logDiag("connection", `mls:key-offered ${n}/${nodes.length}`, `house=${shortId(spaceId)}`);
    return n;
  } finally {
    offering.delete(key);
  }
}

/** 7095: a device without the group asks the founder's side this often. */
const ASK_AGAIN_MS = 10 * 60_000;
/** A Welcome that is on its way is given this long first. */
const FIRST_ASK_AFTER_MS = 2 * 60_000;
const askedAgain = new Map<string, number>();

/**
 * 7095: this device is in a house on MLS but holds no state of its group. When
 * its Welcome did not open (made for a package already spent), it has a leaf
 * all the same and counts as taken in — so it says it itself, in the house's
 * `space-mls:` room; the device acting for the founder sends a new Welcome
 * (`auto-switch.ts` `noteRejoinRequest`).
 */
export async function askForGroupAgain(spaceId: string, myDeviceId: string, now = Date.now()): Promise<boolean> {
  const key = `${spaceId}|${myDeviceId}`;
  const last = askedAgain.get(key);
  if (last === undefined) { askedAgain.set(key, now - ASK_AGAIN_MS + FIRST_ASK_AFTER_MS); return false; }
  if (now - last < ASK_AGAIN_MS) return false;
  askedAgain.set(key, now);
  const { getMlsRegistrationId, hasGroupForSpace, publishMlsBroadcast, encodeBroadcastMessage } = await import("@/app/lib/mls");
  const registrationId = await getMlsRegistrationId(spaceId);
  if (await hasGroupForSpace(spaceId, registrationId)) return false;
  await publishMlsBroadcast({
    spaceId,
    message: encodeBroadcastMessage({ kind: "rejoin-request", mlsMessageBytes: new Uint8Array(0), epoch: 0, senderRegistrationId: registrationId, senderDeviceId: myDeviceId }),
  });
  logDiag("connection", "mls:rejoin-asked", `house=${shortId(spaceId)}`);
  return true;
}

/** 3510dd: kind `mls_welcome_from_node` — join the house's group from the node's Welcome. */
export async function takeNodeWelcome(msg: Record<string, unknown>, ctx: { spaceId: string; myDeviceId: string }): Promise<boolean> {
  const { joinWelcomeFromHouseNode } = await import("@/app/lib/mls/welcome");
  return joinWelcomeFromHouseNode(msg.inner, ctx.spaceId, ctx.myDeviceId);
}

/** Test seam: forget when this device last offered. */
export function forgetKeyPackageOffers(): void {
  offered.clear();
  lastOffers.clear();
}
