/**
 * 5530dz — A HOUSE WITHOUT A SERVER IS CLOSED (card 6.73, designer order
 * 5530gn, Aras Q2171).
 *
 * A house runs on its own server only. While its node list names no active
 * main node for the whole house, nothing of the house is shown: its row in the
 * Haus list says „Wartet auf seinen Server“, and every way into it ends at the
 * window that connects one. Nothing on the device is deleted; the house opens
 * as it was once a list names a node.
 *
 * Only a list that was READ says so ({@link noteHouseNodeList}, called where
 * every list read comes back, `readSpaceNodes`). What it said is kept, so the
 * house stays closed offline and after a restart, until a later list names
 * one. A list that could not be read, a node that is there but silent, a
 * closed house and the demo lock nothing.
 */
import { isDemoRun } from "@/app/lib/demo-run";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { isSpaceDead } from "@/app/lib/space-death";
import type { SpaceNode } from "@/app/lib/space-nodes";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { testHouseStaysOpen } from "@/app/lib/test-app";

const WITHOUT = localKey("aregoland_houses_without_server", {
  stays: "device",
  why: "Welche Häuser dieses Geräts laut ihrer zuletzt gelesenen Knotenliste keinen Haupt-Server haben. Hält das Haus auch ohne Netz geschlossen; jedes Gerät liest die Liste selbst.",
});

export const HOUSE_SERVER_EVENT = "aregoland:house-server-changed";

/** Does this node hold the whole house? A traffic node or one for single rooms does not. */
export function isHouseMainNode(n: Pick<SpaceNode, "status" | "kind" | "scoped_rooms">): boolean {
  return n.status === "active" && (n.kind ?? "main") === "main" && !(n.scoped_rooms?.length);
}

/** A node list of the house was read — `null` is no list and says nothing. */
export function noteHouseNodeList(spaceId: string, nodes: readonly SpaceNode[] | null): void {
  if (!nodes) return;
  const kept = readLocalList<string>(WITHOUT);
  const without = !nodes.some(isHouseMainNode);
  if (kept.includes(spaceId) === without) return;
  const held = new Set(loadSpaces().map((s) => s.id));
  if (without && !held.has(spaceId)) return;
  writeLocalList(WITHOUT, [...kept.filter((id) => id !== spaceId && held.has(id)), ...(without ? [spaceId] : [])]);
  logDiag("connection", without ? "house-server:none" : "house-server:back", `house=${shortId(spaceId)}`);
  try { window.dispatchEvent(new Event(HOUSE_SERVER_EVENT)); } catch { /* no window */ }
}

/** The houses that are closed for want of a server. */
export function housesWithoutServer(): ReadonlySet<string> {
  if (isDemoRun()) return new Set();
  const kept = readLocalList<string>(WITHOUT);
  if (!kept.length) return new Set();
  const names = new Map(loadSpaces().map((s) => [s.id, s.name]));
  return new Set(kept.filter((id) => names.has(id) && !isSpaceDead(id) && !testHouseStaysOpen(id, names.get(id))));
}
