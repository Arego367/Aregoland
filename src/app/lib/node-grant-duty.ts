/**
 * 3510am — the founder's duty that keeps a house's node grants current
 * (`node-grant.ts`). Runs on the device acting for the founder
 * (`actsForFounder`, 3510z): reads the house's node list from the server,
 * signs a grant for every main house-wide node that lacks one and a
 * withdrawal for every granted node that is gone, keeps them in the house
 * (`Space.nodeGrants`, travels to the members with the house state) and posts
 * them to the server. A grant the server does not hold yet (an earlier post
 * failed) is posted again, and so is one the server holds without its
 * signature (kept stripped before 3510gs — a joiner could not check it). Touch-free: without an account-key certificate
 * nothing is signed and the next run tries again.
 *
 * 3278f: a new grant goes to the members at once (the house state carries it)
 * — before, it waited for the next house change, and an admin's node list kept
 * „Bekommt die Vollmacht …". And a list that could not be read (right after
 * the start the server may not know this device's login yet) is no run: it
 * says `unread`, and the caller tries again soon, instead of the throttle and
 * the ten-minute tick holding the grant back for minutes.
 */
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { actsForFounder } from "@/app/lib/founder-acting";
import { loadSpaces, saveSpaces } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";
import { readSpaceNodes, postNodeGrant } from "@/app/lib/space-nodes";
import { combineNodeGrants, createNodeGrant, nodeGrantsToPost, nodeGrantsToSign, type NodeGrant } from "@/app/lib/node-grant";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { retiredKeyRecords } from "@/app/lib/founder-record-currency";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

/*
 * 4930p: when a run may start, who runs it, what an unread list means, a
 * house changed meanwhile and whom the new grants go to are the core's (card
 * 6 part `roles`, `core/src/cards/house/node_duty.rs`, card 0 0.134.8). Here
 * stay the per-page memory of running and last runs, the signing key, the
 * server's list and posts, the signing, the house store and the sends.
 */

const inFlight = new Set<string>();
const lastRun = new Map<string, number>();

export async function maintainNodeGrants(
  spaceId: string,
  identity: UserIdentity,
  opts: { force?: boolean } = {},
): Promise<{ signed: number; posted: number; unread?: true }> {
  const none = { signed: 0, posted: 0 };
  const due = houseRoles<boolean>("grantDutyDue", {
    busy: T(inFlight.has(spaceId)), force: T(!!opts.force), now: T(Date.now()), last: T(lastRun.get(spaceId) ?? null),
  });
  if (!due) return none;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const acting = houseRoles<boolean>("grantDutyActs", { space: T(space ? { founderId: space.founderId ?? null } : null), spaceId: T(spaceId) }, {
    dead: (id: string) => isSpaceDead(id),
    acts: () => actsForFounder(space!, identity),
  });
  if (!space || !acting) return none;
  let signingKey: ReturnType<typeof getSigningKey>;
  try { signingKey = getSigningKey(identity); } catch { return none; }
  inFlight.add(spaceId);
  lastRun.set(spaceId, Date.now());
  try {
    const nodes = await readSpaceNodes(spaceId, identity.deviceId, signingKey, identity.publicKeyJwk);
    // No answer is no list — never read it as „every node is gone". Nor as a
    // run: the next one may come at once (3278f).
    if (houseRoles<string>("grantDutyListed", { nodes: T(nodes === null ? null : []) }) === "unread") { lastRun.delete(spaceId); return { ...none, unread: true }; }
    const signed: NodeGrant[] = [];
    // 3510cd: grants still signed with an account key since retired are signed anew.
    const retired = new Set((await retiredKeyRecords(space.nodeGrants ?? [])).map((g) => g.node_id));
    for (const t of nodeGrantsToSign(space, nodes!, retired)) {
      const g = await createNodeGrant({
        spaceId, founderId: space.founderId, nodeId: t.nodeId, nodeKeyJwk: t.nodeKeyJwk,
        active: t.active, previousIssuedAt: t.previousIssuedAt, allowTouch: false,
      });
      if (g) signed.push(g);
    }
    let grants = space.nodeGrants ?? [];
    if (signed.length) {
      const all = loadSpaces();
      const idx = all.findIndex((s) => s.id === spaceId);
      if (!houseRoles<boolean>("grantDutyStill", { before: T({ founderId: space.founderId ?? null }), now: T(idx < 0 ? null : { founderId: all[idx].founderId ?? null }) })) return none;
      grants = combineNodeGrants(all[idx].nodeGrants, signed, spaceId);
      all[idx] = { ...all[idx], nodeGrants: grants };
      if (saveSpaces(all)) {
        notifySpacesChanged();
        // 3278f: to the members now — the grant travels with the house state.
        const to = houseRoles<string[]>("grantDutyTo", { members: T((all[idx].members ?? []).map((m) => ({ deviceId: m.deviceId }))), me: T(identity.deviceId) });
        for (const id of to) void sendSpaceSyncTo(id, all[idx]);
      }
    }
    // Post what the server does not hold: every newest grant whose stamp
    // differs from the one its node row names.
    let posted = 0;
    for (const g of nodeGrantsToPost(grants, nodes!)) {
      if (await postNodeGrant(g, identity.deviceId, signingKey)) posted++;
    }
    // 7027: a node granted now reads the house from here on — it gets the house
    // state (and with it the public page) even when the house has no other
    // member whose sync would have sent it along.
    if (signed.some((g) => g.active)) {
      void import("@/app/lib/node-house-state").then((m) => m.scheduleHouseStateToNodes(spaceId)).catch(() => {});
    }
    return { signed: signed.length, posted };
  } finally {
    inFlight.delete(spaceId);
  }
}
