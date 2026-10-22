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
import { activeNodeGrant, isNodeId, verifyIncomingNodeGrants, type NodeGrant } from "@/app/lib/node-grant";
import { sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { nodeListFor } from "@/app/lib/node-sender-keys";
import { sealForNode } from "@/app/lib/space-wishes-node";
import type { JoinRequest, PendingJoinRequest, WaitingJoinResponse } from "@/app/lib/spaces-api";

/** The node's grant from an approval the node gave — only signed by the founder this device asked, and active. */
export async function nodeGrantsForJoinAnswer(
  answer: Pick<WaitingJoinResponse, "space_id" | "action" | "node_id" | "node_grant">,
  ownMark: Pick<PendingJoinRequest, "gruender_id"> | undefined,
  now = Date.now(),
): Promise<NodeGrant[]> {
  const nodeId = typeof answer.node_id === "string" ? answer.node_id : "";
  if (answer.action !== "approve" || !isNodeId(nodeId) || !ownMark?.gruender_id || !answer.node_grant) return [];
  const grants = await verifyIncomingNodeGrants({ spaceId: answer.space_id, founderId: ownMark.gruender_id, local: [], incoming: [answer.node_grant], now });
  return activeNodeGrant({ id: answer.space_id, founderId: ownMark.gruender_id, nodeGrants: grants }, nodeId) ? grants : [];
}

/** After the house lies here: the name and AL-ID this device sealed for the founder, to the node. */
export async function sendJoinNameToNode(args: {
  spaceId: string; nodeId: string; myDeviceId: string; joinName?: string; alId?: string;
}): Promise<boolean> {
  const displayName = (args.joinName ?? "").trim();
  const alId = (args.alId ?? "").trim();
  if (!displayName && !alId) return false;
  return sendToNodeOverOlm({
    myDeviceId: args.myDeviceId, spaceId: args.spaceId, nodeId: args.nodeId,
    message: { kind: "join_name", spaceId: args.spaceId, ...(displayName ? { displayName } : {}), ...(alId ? { alId } : {}) },
  });
}

/** 3510eo: the request sealed for each node of the house whose grant the founder asked signed (at most 3). */
export async function sealJoinForHouseNodes(args: {
  spaceId: string; founderId: string; myDeviceId: string; content: Record<string, unknown>;
}): Promise<{ node_id: string; sealed: string }[]> {
  const out: { node_id: string; sealed: string }[] = [];
  try {
    const nodes = (await nodeListFor(args.spaceId, args.myDeviceId, true)) ?? [];
    for (const n of nodes) {
      if (out.length >= 3 || n.status !== "active" || (n.kind ?? "main") !== "main" || !n.grant) continue;
      const grants = await verifyIncomingNodeGrants({ spaceId: args.spaceId, founderId: args.founderId, local: [], incoming: [n.grant], now: Date.now() });
      const g = activeNodeGrant({ id: args.spaceId, founderId: args.founderId, nodeGrants: grants }, n.id);
      if (!g) continue;
      out.push({ node_id: n.id, sealed: await sealForNode(n.id, g.node_key_jwk, args.content) });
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
  const list = Array.isArray(msg.requests) ? (msg.requests as Record<string, unknown>[]).slice(0, 50) : [];
  const rows: JoinRequest[] = [];
  for (const r of list) {
    const userId = typeof r.user_id === "string" ? r.user_id : "";
    if (!userId || userId.length > 200) continue;
    const name = typeof r.user_name === "string" ? r.user_name.slice(0, 200) : "";
    rows.push({
      id: `node:${ctx.nodeId}:${userId}`, user_id: userId, user_name: name, space_id: ctx.spaceId, gruender_id: "",
      status: "pending", erstellt_am: typeof r.at === "string" ? r.at : new Date().toISOString(),
      ...(name && r.name_kind === "fullName" ? { name_kind: "fullName" as const } : {}),
      ...(typeof r.al_id === "string" && r.al_id.length <= 64 ? { al_id: r.al_id } : {}),
      via_node: ctx.nodeId,
    });
  }
  fromNodes.set(ctx.spaceId, rows);
  try { window.dispatchEvent(new CustomEvent(NODE_JOIN_REQUESTS_EVENT, { detail: { spaceId: ctx.spaceId } })); } catch { /* SSR */ }
  return rows.length;
}

/** 3510eo: an admin's „Annehmen"/„Ablehnen" on a request the node showed — to that node. */
export async function decideJoinViaNode(req: Pick<JoinRequest, "space_id" | "user_id" | "via_node">, action: "approve" | "reject", myDeviceId: string): Promise<boolean> {
  if (!req.via_node) return false;
  return sendToNodeOverOlm({ myDeviceId, spaceId: req.space_id, nodeId: req.via_node, message: { kind: "join_decision", spaceId: req.space_id, user_id: req.user_id, action } });
}
