/**
 * 4352d — the own Nest as byte source of waiting files (card 10 „The Nest
 * keeps waiting files", card 0 0.79 „The file queue in the pot").
 *
 * A waiting file is an order in the travelling pot that names its medium
 * (4352b); a sister device fetches the bytes from another own device (4352c).
 * When none of them is reachable, the own Nest holds them: the device that
 * parked the order puts the bytes on its Nest, and a sister fetches them from
 * there — checked against the ORDER as from a device.
 *
 * HOW, WITH NOTHING NEW ON THE NEST. The bytes go up exactly as a synced
 * folder's file does (`folderUpload`: sealed at rest, 4307h, not pinned) and
 * are named by one entry in one hidden sealed folder of the account,
 * {@link TRANSIT_FOLDER_ID}, under the ORDER's id (`<target>|<receipt>`).
 * Folder id, entry id, meta and address are all sealed or keyed with the
 * account's rest keys: the Nest learns neither the file, its hash, its name,
 * nor whom it waits for — only that a sealed object of some size lies there
 * (privacy statement §4, „deine Dateien … nur verschlossen"). An object that
 * no entry names and nobody pinned is freed by the Nest itself, so taking the
 * entry away is taking the bytes away.
 *
 * WHEN THE ORDER IS GONE, THE ENTRY GOES (the rule is the core's,
 * `transport::delivery::transit`). Every reconcile round (any own
 * native device with a Nest) takes out the entries whose order carries a
 * deletion note in the pot (receipt, removal), and those older than
 * {@link TRANSIT_ORPHAN_MS} whose order this device does not hold at all (a
 * deletion note that was pruned). An entry whose order this device simply has
 * not received yet stays — a fresh order of a sister must not lose its bytes.
 */

import type { NestByteTransport, NestFolderEntry } from "@/app/lib/nest/nest-byte-transport";
import type { DeliveryOrder } from "@/app/lib/delivery-queue";
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

/** The hidden folder on the own Nest that names the bytes of waiting files. */
export const TRANSIT_FOLDER_ID = "aregoland-transit";

/**
 * An entry without its order this long goes — its deletion note may be pruned
 * by now. The core's number (`transport::delivery::transit`), named here.
 */
export const TRANSIT_ORPHAN_MS = 14 * 24 * 60 * 60 * 1000;
/** What a reconcile round needs of the transport — a seam the smoke drives. */
export type TransitNest = Pick<NestByteTransport, "getEndpoints" | "folderEntries" | "folderUpload" | "folderChange" | "folderDownload">;

/** What a reconcile round needs of the pot and the media store. */
export interface TransitPot {
  /** Every waiting file order this device holds. */
  fileOrders(): DeliveryOrder[];
  /** This device's id (its own orders are the ones it puts up). */
  me(): string;
  /** Does the pot carry a deletion note for this order id? */
  gone(orderId: string): boolean;
  /** The bytes of a medium on this device, or null. */
  bytes(mediaId: string): Promise<Blob | null>;
}

/** Is this a folder of the hidden kind — never shown, never synced as a folder. */
export function isTransitFolder(id: string | null | undefined): boolean {
  return id === TRANSIT_FOLDER_ID;
}

/**
 * One round on every entered Nest: put up the bytes of this device's own
 * waiting files that are not there yet, take out the entries whose order is
 * gone. Returns what it did. A Nest that does not answer is left for the next
 * round.
 */
export async function reconcileTransit(t: TransitNest, pot: TransitPot, now: number = Date.now()): Promise<{ put: number; removed: number }> {
  const done = { put: 0, removed: 0 };
  const fileOrders = pot.fileOrders();
  const byId = new Map(fileOrders.map((o) => [o.id, o]));
  const orders = fileOrders.map((o) => {
    const hash = (o.order as { hash?: unknown }).hash;
    return { id: o.id, createdBy: o.createdBy ?? "", hash: typeof hash === "string" ? hash : null };
  });
  for (const ep of t.getEndpoints()) {
    const entries = await t.folderEntries(ep.url, TRANSIT_FOLDER_ID).catch(() => null);
    if (!entries) continue;
    // What goes up and what goes out is the core's (4352d, `transitPlan`).
    const plan = deliveryAsk<{ up: string[]; out: string[] }>({
      q: "transitPlan", me: pot.me(), orders,
      entries: entries.map((e) => ({ path: e.path, mtime: e.mtime })),
      gone: entries.filter((e) => pot.gone(e.path)).map((e) => e.path),
      now,
    });
    const put: NestFolderEntry[] = [];
    for (const id of plan.up) {
      const o = byId.get(id);
      // 5200z: what an order puts up is the core's (`transitUpload`).
      const ord = JSON.parse(queryCard<string>(CoreCard.Cloud, { nestPieces: { q: "transitUpload", order: o?.order } })) as { mediaId: string; hash: string; mime: string } | null;
      if (!ord) continue;
      const blob = await pot.bytes(ord.mediaId).catch(() => null);
      if (!blob) continue;
      const mime = ord.mime;
      const up = await t.folderUpload(ep.url, { hash: ord.hash, name: id, mime, blob }).catch(() => false);
      if (up) put.push({ path: id, hash: ord.hash, size: blob.size, mtime: now });
    }
    if (!put.length && !plan.out.length) continue;
    const out = await t.folderChange(ep.url, TRANSIT_FOLDER_ID, { name: TRANSIT_FOLDER_ID, put, remove: plan.out }).catch(() => null);
    if (!out) continue;
    done.put += out.put;
    done.removed += out.removed;
  }
  return done;
}

/** The bytes of a waiting file from the own Nest, by its content hash — checked there against it (`downloadFromNest`). */
export async function fetchTransitBytes(t: TransitNest, hash: string): Promise<Blob | null> {
  if (!cardsReady()) await whenCards();
  if (!queryCard<boolean>(CoreCard.Cloud, { nestPieces: { q: "contentHash", hash } })) return null;
  for (const ep of t.getEndpoints()) {
    const blob = await t.folderDownload(ep.url, hash).catch(() => null);
    if (blob) return blob;
  }
  return null;
}

/**
 * 4354f: the body of a large carried order (a moment, a Kreis attachment, a
 * file) on the own Nest, named in the hidden folder under the ORDER's id like
 * a waiting file — so the same round takes it out once the order is gone. A
 * file order's bytes are the same content and land on the same address: put
 * twice is still one object.
 */
export async function putCarriedBody(
  t: Pick<NestByteTransport, "folderUpload" | "folderChange">, url: string,
  job: { orderId: string; hash: string; mime: string; blob: Blob }, now: number = Date.now(),
): Promise<boolean> {
  const up = await t.folderUpload(url, { hash: job.hash, name: job.orderId, mime: job.mime, blob: job.blob }).catch(() => false);
  if (!up) return false;
  const out = await t.folderChange(url, TRANSIT_FOLDER_ID, {
    name: TRANSIT_FOLDER_ID, put: [{ path: job.orderId, hash: job.hash, size: job.blob.size, mtime: now }], remove: [],
  }).catch(() => null);
  return !!out;
}
