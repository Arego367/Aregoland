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
 */
import { activeNodeGrant, isNodeId, verifyIncomingNodeGrants, type NodeGrant } from "@/app/lib/node-grant";
import { sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import type { PendingJoinRequest, WaitingJoinResponse } from "@/app/lib/spaces-api";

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
