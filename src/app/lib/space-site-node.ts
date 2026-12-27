/**
 * The founder's app hands the house's public page to its NODE (3400u, card
 * 6.73; Aras 3400q: a public page lies only with the founder's node).
 *
 * One packet carries the whole page — slug, the house's name and description,
 * the switched-on blocks, the public events and files — and `report_to`: the
 * founder's devices with the keys a page report is sealed to. It is sealed to
 * each house-wide node's key (`postToNode`, the one sealing door) and goes over
 * `POST /space-node-send` with `kind: 'site'`; the server stamps it `node_site`
 * and `from_founder`, relays it and keeps nothing of it. The node
 * (daemon/public-page.js) takes it only from the founder, newest first.
 *
 * WHEN: after every change the founder publishes (a block, the events, the
 * files), when the house gets its AL-H-ID (`house-keep.ts`), when a node takes
 * the house state for the first time ({@link giveSiteToNewNodes}, 7027), and
 * when a node that had a page asks for it (it was offline) — the node then
 * sends `{ kind: 'public-site', op: 'request' }` in the same sealed way as a
 * page report (page-reports.ts).
 *
 * The block texts lie on the founder's devices (3400cw, `space-site-store.ts`);
 * our server's old copy goes in 3400cy.
 */
import { localKeyFamily } from "@/app/lib/local-store";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { getSigningKey } from "@/app/auth/identity";
import { listSpaceNodes, readSpaceNodes } from "@/app/lib/space-nodes";
import { postToNode } from "@/app/lib/space-wishes-node";
import { WISH_ROSTER_RULES } from "@/app/lib/space-wishes";
import { SITE_RULES, siteAsk } from "@/app/lib/space-site-store";
import { publicDownloadsWire } from "@/app/lib/space-download-publish";
import { houseRoles, houseRolesAsync, houseText as HT, houseWishesAct, type HouseSyncRules } from "@/app/lib/core/house-core";
import { isEventOnWeb, type SpacePost } from "@/app/lib/spaces-domain";

// 4016f: which device gives the page, what the packet carries, which events
// are kept for it and what the page tab says about the node run on the core
// (`core/src/cards/house/site.rs`, card 6 6.141 part 9f); the identity, the
// node list from the server, the sealing and sending stay here.

/**
 * The public events last broadcast, per house — what the node's page lists.
 * Read and written by the core (`noteSiteEvents`, `buildSitePacket`).
 */
export const SITE_EVENTS = localKeyFamily("aregoland_site_node_events_", {
  stays: "cache",
  why: "Die zuletzt veröffentlichten öffentlichen Termine eines Hauses, damit der Gründer die ganze Seite an seinen Knoten geben kann; entsteht beim nächsten Veröffentlichen der Termine neu.",
});

export type SiteEvent = {
  post_id: string; title: string; event_date: string; event_time?: string | null; event_location?: string | null;
  event_end_time?: string | null; description?: string | null; rrule?: string | null; public?: boolean;
};

/**
 * The house's event posts as the page packet takes them — every dated event,
 * each with its web flag as `public` (3399: the web flag, not the guest flag).
 * Only the flagged ones leave the device (`buildSitePacket` on the core); the
 * node keeps only `public` ones again. One mapping for the founder's screen
 * and the test-device scenario `house.web-events` (6299).
 */
export function siteEventsOf(posts: ReadonlyArray<SpacePost>): SiteEvent[] {
  return posts
    .filter((p) => p.badge === "event" && p.eventDate)
    .map((p) => ({
      post_id: p.id,
      title: p.title,
      event_date: p.eventDate!,
      event_time: p.eventTime ?? null,
      event_location: p.eventLocation ?? null,
      description: p.text ?? null,
      public: isEventOnWeb(p),
    }));
}

/** Keeps the founder's public events for the next page packet (see {@link publishSiteEvents}). */
export function noteSiteEvents(spaceId: string, events: ReadonlyArray<SiteEvent>): void {
  houseWishesAct<null>("noteSiteEvents", { spaceId: HT(spaceId), events: HT(events) });
}

/**
 * The founder's house events changed: the public ones (web flag, 3399) go to
 * the house's nodes with the page — the node serves them on the page and as
 * `<page address>/calendar.ics` (3791, card 6.54). Nothing goes to our server;
 * members-only events never leave the device here at all.
 */
export function publishSiteEvents(spaceId: string, events: ReadonlyArray<SiteEvent>): void {
  noteSiteEvents(spaceId, events);
  void publishSiteToNodes(spaceId).catch(() => {});
}

/** The house-wide, active nodes of a house, with the key to seal to. */
async function houseWideNodes(spaceId: string): Promise<Array<{ nodeId: string; nodeKeyJwk: JsonWebKey }>> {
  const me = hausIdentity(spaceId);
  if (!me) return [];
  let key: ReturnType<typeof getSigningKey>;
  try { key = getSigningKey(me); } catch { return []; }
  const nodes = await listSpaceNodes(spaceId, me.deviceId, key, me.publicKeyJwk).catch(() => []);
  // 5202az: which nodes are house-wide (active, no rooms of their own, a key that reads) is the core's (`siteHouseWideNodes`).
  return houseRoles<Array<{ nodeId: string; nodeKeyJwk: JsonWebKey }>>("siteHouseWideNodes", { nodes: HT(nodes) });
}

/** What the packet asks of the web: the roster's keys and names, the public files' rows. */
const PACKET_RULES: HouseSyncRules = {
  ...SITE_RULES,
  ...WISH_ROSTER_RULES,
  downloads: async (spaceId: string) => JSON.stringify(await publicDownloadsWire(spaceId)),
};

/** The page's language: the document's, else German. */
function pageLang(): string | undefined {
  return typeof document !== "undefined" && document.documentElement.lang ? document.documentElement.lang : undefined;
}

/**
 * The page as the founder's device knows it now — null when there is none to
 * give (the blocks could not be read, or the house has no short name).
 *
 * 3400cw: the blocks come from this device (`space-site-store.ts`). The short
 * name is the one taken over from the old address, else the house's AL-H-ID —
 * a page needs a node, not an address at our server (card 0.1.102).
 */
export async function buildSitePacket(spaceId: string): Promise<Record<string, unknown> | null> {
  const me = hausIdentity(spaceId)?.deviceId;
  return houseRolesAsync<Record<string, unknown> | null>("buildSitePacket", { spaceId: HT(spaceId), me: HT(me), lang: HT(pageLang()) }, PACKET_RULES);
}

/**
 * Hands the page to every house-wide node of the house. Fire-and-forget like
 * the house sync: a node that is offline asks again when it comes back.
 * Returns how many nodes it went to.
 */
export async function publishSiteToNodes(spaceId: string): Promise<number> {
  const packet = await buildSitePacket(spaceId).catch(() => null);
  if (!packet) return 0;
  let n = 0;
  for (const node of await houseWideNodes(spaceId)) if (await postToNode(spaceId, node, packet, "site")) n += 1;
  return n;
}

/** 7027: nodes this app start gave the page to when they took the house state (`<house>|<node>`). */
const siteGiven = new Set<string>();

/** The scenario `house.web-events`: this house's nodes count as new again. */
export function forgetSiteGiven(spaceId: string): void {
  for (const key of [...siteGiven]) if (key.startsWith(`${spaceId}|`)) siteGiven.delete(key);
}

/**
 * 7027: the page for nodes that just took the house state — so they are online.
 * A node asks for the page only once it had one (it knows the founder's devices
 * from the page itself), so a newly connected one waited for the founder's next
 * change. Once per node and app start; without a page to give nothing counts as
 * given, the next house state tries again.
 */
export async function giveSiteToNewNodes(spaceId: string, nodeIds: ReadonlyArray<string>): Promise<number> {
  const fresh = nodeIds.filter((id) => !siteGiven.has(`${spaceId}|${id}`));
  if (!fresh.length) return 0;
  const packet = await buildSitePacket(spaceId).catch(() => null);
  if (!packet) return 0;
  let n = 0;
  for (const node of await houseWideNodes(spaceId)) {
    if (!fresh.includes(node.nodeId) || !(await postToNode(spaceId, node, packet, "site"))) continue;
    siteGiven.add(`${spaceId}|${node.nodeId}`);
    n += 1;
  }
  return n;
}

/** The founder asks the house's nodes for the page reports they keep (ReportsTab). */
export async function askNodesForPageReports(spaceId: string): Promise<void> {
  const ask = siteAsk<Record<string, unknown> | null>("sitePageReportAsk", { spaceId: HT(spaceId), me: HT(hausIdentity(spaceId)?.deviceId) });
  if (!ask) return;
  for (const node of await houseWideNodes(spaceId)) await postToNode(spaceId, node, ask, "site");
}

/**
 * Which of the three states of „Webseite" the house is in (3400cx, card
 * 0.1.102): no house-wide node; a node without its own address; a node with
 * its address (`page_url`, `PUBLIC_PAGE_URL` at node_auth) and whether it is
 * online. With several house-wide nodes, one that serves a page wins, online
 * first. `null`: the node list could not be read — say nothing rather than
 * „no node" (**P16**).
 */
export type PageNodeState =
  | { kind: "none" }
  | { kind: "no-domain"; name: string }
  | { kind: "domain"; name: string; url: string; online: boolean };

export async function pageNodeState(spaceId: string): Promise<PageNodeState | null> {
  const me = hausIdentity(spaceId);
  if (!me) return null;
  let nodes: Awaited<ReturnType<typeof readSpaceNodes>>;
  try { nodes = await readSpaceNodes(spaceId, me.deviceId, getSigningKey(me), me.publicKeyJwk); } catch { return null; }
  if (!nodes) return null;
  return siteAsk<PageNodeState>("pageNodeState", { nodes: HT(nodes) });
}
