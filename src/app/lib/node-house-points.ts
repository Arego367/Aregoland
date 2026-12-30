/**
 * 6791g: a house's points and the house's node (Vision#124, card 6.142).
 *
 * Whoever books a record hands it to the house's nodes too, in the form
 * everybody may read — never what points were for, never a redemption. A
 * device that asks for the house hears how far the node is (`epoch`, `rev`)
 * and asks for what it has not got (daemon/node-house-points.js). What comes
 * back goes through the same rules as a member's own packet, with the member
 * the node names as its author. A node that begins anew (`epoch`) is filled
 * once by the manager.
 */
import { actsForOwnDevices, houseSide } from "@/app/lib/booking-devices";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import type { NodeMessage } from "@/app/lib/node-member-line";
import { houseNodeReadersOf, sendToNodeOverOlm } from "@/app/lib/node-sender-keys";
import { pointsFor, type PointsBundle, type PointsItem } from "@/app/lib/points";

const PER_MESSAGE = 100;

const NODE_KEY = localKey("aregoland_house_points_node", {
  stays: "marker",
  why: "6791g: bis zu welcher Nummer dieses Gerät die Punkte vom Haus-Knoten je Haus geholt hat. Reine Buchführung dieses Geräts; die Punkte selbst reisen über ihre Töpfe.",
});

/** `filled`: the store of the node this device filled as the manager. */
interface Mark { epoch?: string; rev?: number; filled?: string }

function marks(): Record<string, Mark> {
  try {
    const v = JSON.parse(readLocal(NODE_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Mark>) : {};
  } catch { return {}; }
}

function mark(spaceId: string, nodeId: string, change: Mark): void {
  const all = marks();
  const key = `${spaceId}|${nodeId}`;
  writeLocal(NODE_KEY, JSON.stringify({ ...all, [key]: { ...all[key], ...change } }));
}

export function forgetNodeHousePoints(spaceId: string): void {
  const all = Object.entries(marks());
  const kept = all.filter(([key]) => !key.startsWith(`${spaceId}|`));
  if (kept.length !== all.length) writeLocal(NODE_KEY, JSON.stringify(Object.fromEntries(kept)));
}

async function toNode(spaceId: string, nodeId: string, content: Record<string, unknown>): Promise<boolean> {
  const me = hausIdentity(spaceId);
  if (!me?.deviceId) return false;
  return sendToNodeOverOlm({ myDeviceId: me.deviceId, spaceId, nodeId, message: { kind: "house_points", spaceId, ...content } });
}

async function put(spaceId: string, nodeId: string, system: unknown, entries: PointsBundle): Promise<boolean> {
  if (system && !(await toNode(spaceId, nodeId, { op: "put", system }))) return false;
  for (let n = 0; n < entries.length; n += PER_MESSAGE) {
    if (!(await toNode(spaceId, nodeId, { op: "put", entries: entries.slice(n, n + PER_MESSAGE) }))) return false;
  }
  return true;
}

/** What I just booked, to the house's nodes. */
export async function handPointsToNodes(spaceId: string, items: PointsItem[]): Promise<void> {
  const nodes = houseNodeReadersOf(spaceId);
  if (nodes.length === 0) return;
  let system: unknown = null;
  const entries: PointsBundle = [];
  for (const i of items) {
    if (i.kind === "redemption") continue;
    const form = pointsFor(i.kind, i.kind === "system" ? i.item.scope : i.item.id, [""])[0];
    if (!form) continue;
    if (i.kind === "system") system = form;
    else entries.push({ item: form, relay: false });
  }
  if (!system && entries.length === 0) return;
  for (const nodeId of nodes) await put(spaceId, nodeId, system, entries);
}

/** Kind `house_points` from the house's node: how far it is, or the records this device asked for. */
export async function applyNodeHousePoints(msg: NodeMessage, { spaceId, nodeId }: { spaceId: string; nodeId: string }): Promise<void> {
  const epoch = msg.epoch;
  const rev = typeof msg.rev === "number" ? msg.rev : undefined;
  if (typeof epoch !== "string") return;
  const { housePointsForNode, receiveHousePointsFromNode } = await import("@/app/lib/house-points");
  if (Array.isArray(msg.rows)) {
    // What could not be placed yet is asked for again next time.
    if (receiveHousePointsFromNode(spaceId, msg.rows) && rev !== undefined) mark(spaceId, nodeId, { epoch, rev });
    return;
  }
  const known = marks()[`${spaceId}|${nodeId}`] ?? {};
  const side = houseSide(spaceId);
  if (known.filled !== epoch && side && actsForOwnDevices(side.device)) {
    const all = housePointsForNode(spaceId);
    if (all && await put(spaceId, nodeId, all.system, all.entries)) mark(spaceId, nodeId, { filled: epoch });
  }
  const since = known.epoch === epoch ? known.rev ?? 0 : 0;
  if (rev !== undefined && rev > since) await toNode(spaceId, nodeId, { op: "ask", epoch, since });
}
