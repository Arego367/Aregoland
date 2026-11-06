/**
 * 3510de — THE HOUSE CLOUD'S FOLDER KEYS AND THE HOUSE'S NODE (card 6.73).
 *
 * A member who joined, or was away when a folder key was set, asks the
 * house's key holders for its keys when it opens the cloud
 * (`requestSpaceCloudFolderKeys`); with founder and admins away it got none.
 * The house's node holds them too and answers (daemon/node-folder-keys.js):
 *
 *  - the device acting for the founder hands the node every folder key
 *    generation it holds, with the house state (`sendHouseStateToNodes`), each
 *    once per run — over the node's Olm line, kind `folder_keys`. A key it set
 *    itself goes `open` when no restriction of its own (marker or signed)
 *    lies on that folder — without a signed policy the node hands on only
 *    such keys and plain members' keys;
 *  - the member's catch-up request also goes to the node (kind
 *    `folder_key_request`); the node answers under the founder-signed folder
 *    policies only, fail-closed (a restricted folder only to whom it names);
 *  - the answer (kind `folder_keys_from_node`) is taken only from the house's
 *    node with an active grant (node-member-line.ts) and cached like a key
 *    from its setter: with authority only when the setter is one here
 *    (`isFolderKeyAuthority`).
 */
import { houseNodeReaders, houseNodeReadersOf, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { bytesToBase64, base64ToBytes } from "@/app/lib/mls/group-store";
import { loadFolderSharePolicy, signedFolderSharePolicyFor } from "@/app/lib/space-cloud-folder-share-policy";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4017e: which key goes `open`, the two messages and the receive check of the node's keys are the core's (`core/src/cards/house/node_state.rs`, card 6
 * 6.141 part 10d, start module); the timers, stores, Olm and the sending stay here.
 */

const PER_MESSAGE = 50;
/** What went to which node in this run (`node|folder|keyId|open`). */
const handed = new Set<string>();

/**
 * A key this device set goes `open` to the node when no restriction of its
 * own — the local marker or the signed policy — lies on that folder.
 */
export function folderKeyGoesOpen(setBy: string, myDeviceId: string, localMode: string | undefined, signedMode: string | undefined): boolean {
  return houseRoles<boolean>("folderKeyGoesOpen", { setBy: T(setBy), myDeviceId: T(myDeviceId), localMode: T(localMode), signedMode: T(signedMode) });
}

/** The `folder_keys` message for one part of at most {@link PER_MESSAGE} keys. */
export function nodeFolderKeysMessage(spaceId: string, keys: readonly Record<string, unknown>[]): Record<string, unknown> & { kind: string } {
  return houseRoles("nodeFolderKeysMessage", { spaceId: T(spaceId), keys: T(keys) });
}

/** The member's catch-up request to a node. */
export function nodeFolderKeyRequest(spaceId: string): Record<string, unknown> & { kind: string } {
  return houseRoles("nodeFolderKeyRequest", { spaceId: T(spaceId) });
}

/**
 * The node's answer: at most {@link PER_MESSAGE} keys, each with a folder and
 * key id of 1..200 units, a 32-byte base64 key, its setter and a readable
 * setting time — the time capped at five minutes ahead of `now`. `memberSaid`
 * = the node called it a plain member's key (it never gains authority then).
 */
export function nodeFolderKeysTaken(
  msg: Record<string, unknown>,
  now: number,
): { folderId: string; keyId: string; keyBase64: string; setBy: string; setAt: string; memberSaid: boolean }[] {
  // The core reads at most the first PER_MESSAGE keys; only those cross.
  const keys = Array.isArray(msg.keys) ? msg.keys.slice(0, PER_MESSAGE) : msg.keys;
  return houseRoles("nodeFolderKeysTaken", { msg: T({ keys }), now: T(now) });
}

/** Hands the house's nodes the folder keys they do not have yet from this run. Returns how many went. */
export async function shareFolderKeysToNodes(spaceId: string, myDeviceId: string): Promise<number> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return 0;
  const nodes = houseNodeReaders(space);
  if (!nodes.length) return 0;
  // 3835cp: the house's folder policies are the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  const { loadAllFolderKeyGenerationsForSpace } = await import("@/app/lib/space-cloud-folder-key-cache");
  const gens = (await loadAllFolderKeyGenerationsForSpace(spaceId)).map((g) => ({
    ...g,
    open: folderKeyGoesOpen(g.setBy, myDeviceId, loadFolderSharePolicy(spaceId, g.folderId)?.mode, signedFolderSharePolicyFor(spaceId, g.folderId)?.mode),
  }));
  const tag = (nodeId: string, g: (typeof gens)[number]) => `${nodeId}|${g.folderId}|${g.folderKey.keyId}|${g.open ? 1 : 0}`;
  let n = 0;
  for (const nodeId of nodes) {
    const fresh = gens.filter((g) => !handed.has(tag(nodeId, g)));
    for (let i = 0; i < fresh.length; i += PER_MESSAGE) {
      const part = fresh.slice(i, i + PER_MESSAGE);
      const ok = await sendToNodeOverOlm({
        myDeviceId, spaceId, nodeId,
        message: nodeFolderKeysMessage(spaceId, part.map((g) => ({ folderId: g.folderId, keyId: g.folderKey.keyId, keyBase64: bytesToBase64(g.folderKey.keyBytes), setBy: g.setBy, setAt: g.setAt, trust: g.trust, open: g.open }))),
      });
      if (!ok) break;
      for (const g of part) handed.add(tag(nodeId, g));
      n += part.length;
    }
  }
  return n;
}

/** The member's catch-up request to the house's nodes as well. Returns the nodes it reached. */
export async function askNodesForFolderKeys(spaceId: string, myDeviceId: string): Promise<string[]> {
  const reached: string[] = [];
  for (const nodeId of houseNodeReadersOf(spaceId)) {
    if (await sendToNodeOverOlm({ myDeviceId, spaceId, nodeId, message: nodeFolderKeyRequest(spaceId) })) reached.push(nodeId);
  }
  return reached;
}

/** Kind `folder_keys_from_node` (node-member-line.ts): cache what the node handed on. Returns how many were taken. */
export async function applyNodeFolderKeys(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string; myDeviceId: string }): Promise<number> {
  const space = loadSpaces().find((s) => s.id === ctx.spaceId);
  if (!space || !houseNodeReaders(space).includes(ctx.nodeId)) return 0;
  const keys = nodeFolderKeysTaken(msg, Date.now());
  const { cacheFolderKey } = await import("@/app/lib/space-cloud-folder-key-cache");
  const { isFolderKeyAuthority, FOLDER_KEYS_CHANGED_EVENT } = await import("@/app/lib/space-cloud-folder-key-sync");
  let n = 0;
  for (const k of keys) {
    await cacheFolderKey({
      spaceId: ctx.spaceId, folderId: k.folderId, folderKey: { keyId: k.keyId, keyBytes: base64ToBytes(k.keyBase64) }, setBy: k.setBy, setAt: k.setAt,
      trust: !k.memberSaid && isFolderKeyAuthority(ctx.spaceId, k.setBy) ? "authority" : "member",
    });
    n++;
  }
  if (n) { try { window.dispatchEvent(new Event(FOLDER_KEYS_CHANGED_EVENT)); } catch { /* SSR */ } }
  return n;
}

/** Test seam: forget what went to the nodes in this run. */
export function forgetHandedFolderKeys(): void {
  handed.clear();
}
