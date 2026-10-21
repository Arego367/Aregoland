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
 * Until 3400v the block texts are still read back from our server (the
 * Webseite tab writes them there as well); 3400v moves that last copy to the
 * founder's device and drops the server's tables.
 */
import { localKeyFamily, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { getSigningKey } from "@/app/auth/identity";
import { loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { listSpaceNodes } from "@/app/lib/space-nodes";
import { postToNode } from "@/app/lib/space-wishes-node";
import { wishNodeRoster } from "@/app/lib/space-wishes";
import { fetchSiteBlocks } from "@/app/lib/space-site-publish";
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

/** Called where the founder's public events go out (calendar-subscriptions.ts). */
export function noteSiteEvents(spaceId: string, events: ReadonlyArray<SiteEvent>): void {
  writeLocalList(SITE_EVENTS(spaceId), events.filter((e) => e.public === true));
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
 * The page as the founder's device knows it now — null when the house has no
 * page (no address, or the blocks could not be read).
 */
export async function buildSitePacket(spaceId: string): Promise<Record<string, unknown> | null> {
  const f = founderOf(spaceId);
  if (!f) return null;
  const st = await fetchSiteBlocks(spaceId);
  if (!st) return null;
  const adresse = st.adressen.find((a) => a.art === "kuerzel" && !a.ruhtSeit) ?? st.adressen.find((a) => a.art === "al_h_id" && !a.ruhtSeit);
  if (!adresse) return null;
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
      slug: adresse.slug.toLowerCase(),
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
