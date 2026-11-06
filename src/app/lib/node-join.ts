/**
 * 3510do — A JOIN THE HOUSE'S NODE CARRIED OUT (card 6.73; Aras F7, CEO 3510ei B).
 *
 * With no founder device online, the house's node carries out a founder's
 * invite (daemon/node-admission.js): it answers the request for the founder,
 * and the answer this device picks up (`GET /join-requests/mine`) names the
 * node and carries its grant. Two things follow here:
 *
 *  - the grant, checked against the founder THIS device asked (its own request
 *    mark) — never the server's word for it — goes into the house this device
 *    lays down on the yes (`nodeGrantsForJoinAnswer`). With it the node is the
 *    house's node here: its Olm line opens (node-member-line.ts) and its first
 *    house sync is admitted (`space-sync-admission.ts` `house-node`);
 *  - the node never saw the name this device sealed for the founder: it gets
 *    the same name and AL-ID over its Olm line (`sendJoinNameToNode`, kind
 *    `join_name`), and members see the newcomer by it.
 *
 * 3510eo (CEO 3510ei A) — A REQUEST THE HOUSE'S ADMINS DECIDE:
 *  - the asker seals its request (name, AL-ID) for the house's node too
 *    (`sealJoinForHouseNodes`), with the node key of the grant the node list
 *    carries, checked against the founder it asks — the server's word for
 *    neither;
 *  - an admin's device gets the node's open requests over its line (kind
 *    `join_requests`, `applyNodeJoinRequests`) and shows them where the
 *    founder sees his (the members tab); its „Annehmen"/„Ablehnen" goes back
 *    to the node (`decideJoinViaNode`, kind `join_decision`).
 */
import type { NodeGrant } from "@/app/lib/node-grant";
import { ownRecords, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4017d: the grant a join answer carries, the name and decision messages, the nodes a request is sealed for and the node's request rows are the core's (`core/src/cards/house/node_line.rs`, card 6
 * 6.141 part 10c, start module); Olm, the signatures, the sealing, the fetches
 * and the handlers stay here.
 */

import { sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { nodeListFor } from "@/app/lib/node-sender-keys";
import { sealForNode } from "@/app/lib/space-wishes-node";
import type { JoinRequest, PendingJoinRequest, WaitingJoinResponse } from "@/app/lib/spaces-api";
import type { SpaceNode } from "@/app/lib/space-nodes";

/** The node's grant from an approval the node gave — only signed by the founder this device asked, and active. */
export async function nodeGrantsForJoinAnswer(
  answer: Pick<WaitingJoinResponse, "space_id" | "action" | "node_id" | "node_grant">,
  ownMark: Pick<PendingJoinRequest, "gruender_id"> | undefined,
  now = Date.now(),
): Promise<NodeGrant[]> {
  const out = await houseRolesAsync<NodeGrant[]>("nodeGrantsForJoinAnswer", { answer: T(answer), ownMark: T(ownMark), now: T(now) }, roleRules);
  return ownRecords(out, [answer.node_grant]);
}

/** After the house lies here: the name and AL-ID this device sealed for the founder, to the node. */
export async function sendJoinNameToNode(args: {
  spaceId: string; nodeId: string; myDeviceId: string; joinName?: string; alId?: string;
}): Promise<boolean> {
  const message = nodeJoinNameMessage(args);
  if (!message) return false;
  return sendToNodeOverOlm({ myDeviceId: args.myDeviceId, spaceId: args.spaceId, nodeId: args.nodeId, message });
}

/** The `join_name` message: the name and AL-ID trimmed; `null` when both are blank. */
export function nodeJoinNameMessage(args: { spaceId: string; joinName?: string; alId?: string }): (Record<string, unknown> & { kind: string }) | null {
  return houseRoles("nodeJoinNameMessage", { args: T(args) });
}

/**
 * 3510eo: the house's nodes a request is sealed for — at most 3 active main
 * nodes whose grant from the server's list is signed by the founder this
 * device asks and holds; with the node key that grant names.
 */
export async function nodeJoinSealTargets(
  args: { spaceId: string; founderId: string },
  nodes: readonly Pick<SpaceNode, "id" | "status" | "kind" | "grant">[],
  now = Date.now(),
): Promise<{ node_id: string; node_key_jwk: NodeGrant["node_key_jwk"] }[]> {
  // Only what the rule reads of each row crosses (a row carries its Olm bundle).
  const rows = nodes.map((n) => (n && typeof n === "object" ? { id: n.id, status: n.status, kind: n.kind, grant: n.grant } : n));
  return houseRolesAsync("nodeJoinSealTargets", { args: T({ spaceId: args.spaceId, founderId: args.founderId }), nodes: T(rows), now: T(now) }, roleRules);
}

/** 3510eo: the request sealed for each node of the house whose grant the founder asked signed (at most 3). */
export async function sealJoinForHouseNodes(args: {
  spaceId: string; founderId: string; myDeviceId: string; content: Record<string, unknown>;
}): Promise<{ node_id: string; sealed: string }[]> {
  const out: { node_id: string; sealed: string }[] = [];
  try {
    const nodes = (await nodeListFor(args.spaceId, args.myDeviceId, true)) ?? [];
    for (const t of await nodeJoinSealTargets(args, nodes)) {
      out.push({ node_id: t.node_id, sealed: await sealForNode(t.node_id, t.node_key_jwk, args.content) });
    }
  } catch { /* no node copy — the request waits for the founder */ }
  return out;
}

/** 3510eo: the open requests a node showed this device, per house — rows like the founder's list. */
const fromNodes = new Map<string, JoinRequest[]>();
export const NODE_JOIN_REQUESTS_EVENT = "aregoland-node-join-requests";

export function nodeJoinRequestsFor(spaceId: string): JoinRequest[] {
  return fromNodes.get(spaceId) ?? [];
}

/** Kind `join_requests` (node-member-line.ts): the node's whole open list replaces what it showed before. Returns how many. */
export function applyNodeJoinRequests(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string }): number {
  const rows = nodeJoinRequestRows(msg, ctx, new Date().toISOString());
  fromNodes.set(ctx.spaceId, rows);
  try { window.dispatchEvent(new CustomEvent(NODE_JOIN_REQUESTS_EVENT, { detail: { spaceId: ctx.spaceId } })); } catch { /* SSR */ }
  return rows.length;
}

/**
 * The node's open list as rows like the founder's: at most 50, a user id of
 * 1..200 units, the name cut to 200, `fullName` only with a name, an AL-ID of
 * at most 64, the stamp the node gave or `nowIso`.
 */
export function nodeJoinRequestRows(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string }, nowIso: string): JoinRequest[] {
  // The core reads at most the first 50; only those cross.
  const requests = Array.isArray(msg.requests) ? msg.requests.slice(0, 50) : msg.requests;
  return houseRoles<JoinRequest[]>("nodeJoinRequestRows", { msg: T({ requests }), ctx: T(ctx), nowIso: T(nowIso) });
}

/** The `join_decision` message an admin sends to the node; `null` for a row no node showed. */
export function nodeJoinDecisionMessage(req: Pick<JoinRequest, "space_id" | "user_id" | "via_node">, action: "approve" | "reject"): (Record<string, unknown> & { kind: string }) | null {
  return houseRoles("nodeJoinDecisionMessage", { req: T(req), action: T(action) });
}

/** 3510eo: an admin's „Annehmen"/„Ablehnen" on a request the node showed — to that node. */
export async function decideJoinViaNode(req: Pick<JoinRequest, "space_id" | "user_id" | "via_node">, action: "approve" | "reject", myDeviceId: string): Promise<boolean> {
  const message = nodeJoinDecisionMessage(req, action);
  if (!message || !req.via_node) return false;
  return sendToNodeOverOlm({ myDeviceId, spaceId: req.space_id, nodeId: req.via_node, message });
}
