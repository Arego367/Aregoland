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
 * files) and when a node asks for it (it was offline or new) — the node then
 * sends `{ kind: 'public-site', op: 'request' }` in the same sealed way as a
 * page report (page-reports.ts).
 *
 * The block texts lie on the founder's devices (3400cw, `space-site-store.ts`);
 * our server's old copy goes in 3400cy.
 */
import { localKeyFamily, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { getSigningKey } from "@/app/auth/identity";
import { loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { listSpaceNodes, readSpaceNodes } from "@/app/lib/space-nodes";
import { postToNode } from "@/app/lib/space-wishes-node";
import { wishNodeRoster } from "@/app/lib/space-wishes";
import { fetchSiteBlocks } from "@/app/lib/space-site-publish";
import { readSitePage } from "@/app/lib/space-site-store";
import { extractSlug } from "@/public-root";
import { publicDownloadsWire } from "@/app/lib/space-download-publish";
import { spaceAlIdForDisplay } from "@/app/lib/space-al-id-grant";

/** The public events last broadcast, per house — what the node's page lists. */
const SITE_EVENTS = localKeyFamily("aregoland_site_node_events_", {
  stays: "cache",
  why: "Die zuletzt veröffentlichten öffentlichen Termine eines Hauses, damit der Gründer die ganze Seite an seinen Knoten geben kann; entsteht beim nächsten Veröffentlichen der Termine neu.",
});

export type SiteEvent = {
  post_id: string; title: string; event_date: string; event_time?: string | null; event_location?: string | null;
  event_end_time?: string | null; description?: string | null; rrule?: string | null; public?: boolean;
};

/** Keeps the founder's public events for the next page packet (see {@link publishSiteEvents}). */
export function noteSiteEvents(spaceId: string, events: ReadonlyArray<SiteEvent>): void {
  writeLocalList(SITE_EVENTS(spaceId), events.filter((e) => e.public === true));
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

function founderOf(spaceId: string): { space: Space; deviceId: string } | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId);
  // 3510ab: any device of the founder (the server stamps `from_founder` by account).
  if (!space || !me || !isFounderDevice(space, me)) return null;
  return { space, deviceId: me.deviceId };
}

/** The house-wide, active nodes of a house, with the key to seal to. */
async function houseWideNodes(spaceId: string): Promise<Array<{ nodeId: string; nodeKeyJwk: JsonWebKey }>> {
  const me = hausIdentity(spaceId);
  if (!me) return [];
  let key: ReturnType<typeof getSigningKey>;
  try { key = getSigningKey(me); } catch { return []; }
  const nodes = await listSpaceNodes(spaceId, me.deviceId, key).catch(() => []);
  const out: Array<{ nodeId: string; nodeKeyJwk: JsonWebKey }> = [];
  for (const n of nodes) {
    if (n.status !== "active" || n.scoped_rooms.length > 0) continue;
    try { out.push({ nodeId: n.id, nodeKeyJwk: JSON.parse(n.public_key) as JsonWebKey }); } catch { /* a key that does not read is skipped */ }
  }
  return out;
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
  const f = founderOf(spaceId);
  if (!f) return null;
  // A device that knows no block yet (a founder's other device before the pot
  // `house_site` reached it) hands nothing: it would overwrite the node's page
  // with an empty one. A founder who switched blocks off still has them here.
  const st = await fetchSiteBlocks(spaceId);
  if (Object.keys(st.blocks).length === 0 && Object.keys(st.impressumSnapshot).length === 0) return null;
  const slug = extractSlug(readSitePage(spaceId).slug ?? spaceAlIdForDisplay(f.space, f.deviceId) ?? "");
  if (!slug) return null;
  const blocks: Record<string, unknown> = {};
  for (const [id, stand] of Object.entries(st.blocks)) if (stand.enabled) blocks[id] = stand.payload;
  // The Impressum always stands; without its own block, the address request's snapshot.
  if (!blocks.impressum) blocks.impressum = st.impressumSnapshot;
  const space = f.space;
  const roster = wishNodeRoster(space).find((m) => m.founder);
  return {
    kind: "public-site",
    op: "publish",
    space_id: spaceId,
    ts: new Date().toISOString(),
    page: {
      slug,
      space: {
        name: space.name,
        description: space.description ?? "",
        // The language the founder's app is shown in (as the house registers it).
        language: (typeof document !== "undefined" && document.documentElement.lang ? document.documentElement.lang : "de").slice(0, 2).toLowerCase(),
        tags: space.tags ?? [],
        created_at: space.createdAt ?? null,
        al_h_id: spaceAlIdForDisplay(space, f.deviceId),
        member_count: space.members.length,
      },
      blocks,
      events: readLocalList<SiteEvent>(SITE_EVENTS(spaceId)),
      downloads: await publicDownloadsWire(spaceId),
    },
    report_to: roster?.devices ?? [],
  };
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

/** The founder asks the house's nodes for the page reports they keep (ReportsTab). */
export async function askNodesForPageReports(spaceId: string): Promise<void> {
  if (!founderOf(spaceId)) return;
  const ask = { kind: "public-site", op: "reports", space_id: spaceId, ts: new Date().toISOString() };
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
  try { nodes = await readSpaceNodes(spaceId, me.deviceId, getSigningKey(me), { publicKeyJwk: me.publicKeyJwk }); } catch { return null; }
  if (!nodes) return null;
  const wide = nodes.filter((n) => n.status === "active" && n.scoped_rooms.length === 0);
  if (wide.length === 0) return { kind: "none" };
  const name = (n: (typeof wide)[number]) => n.label.trim() || n.id;
  const serving = wide.filter((n) => typeof n.page_url === "string" && n.page_url.startsWith("https://"));
  const best = serving.find((n) => n.is_online) ?? serving[0];
  if (best) return { kind: "domain", name: name(best), url: best.page_url!, online: !!best.is_online };
  return { kind: "no-domain", name: name(wide[0]) };
}
