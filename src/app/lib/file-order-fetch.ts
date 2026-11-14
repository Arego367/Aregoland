/**
 * 4352c — a sister device fetches the bytes of a waiting file (card 0 0.79
 * „The file queue in the pot").
 *
 * Since 4352b a waiting file is an order of the travelling pot that names its
 * medium (`chats.ts`, family `file`): every own device sees it, but the bytes
 * lie only where the file was sent from. A device that may deliver the order
 * (`mayIDeliver`) and lacks the bytes fetches them HERE, over the own byte
 * mesh, from whichever own device holds them (`fetchHeldMediaBlob`,
 * `nest-byte-transport.ts`), and files them in its media store under the SAME
 * `mediaId` — then the ordinary resend run delivers it by the chunked file
 * path, and the receipt clears the order on every device.
 *
 * WHEN: as soon as the order arrives over the sync and whenever an own device
 * comes up on the byte mesh — so the bytes are on the sister BEFORE the phone
 * that sent goes off. Plus a slow tick for what fell between.
 *
 * TRUST: what arrives is checked against the ORDER, not only against the
 * holder's own offer: the size the order names and its SHA-256. A holder's
 * offer hash is the holder's word; the order's hash is the sender's. Without
 * a hash (written a moment after parking) only the size is checked.
 *
 * ANY SIZE: big media come in windows on the disk and are filed as the Blob
 * (`MEDIA_WINDOWED_MIN_BYTES`, `storeRetrievedChatMediaBlob`) — never whole in
 * the working memory.
 */

import { loadOrdersOfFamily, mayIDeliver, DELIVERY_QUEUE_CHANGED, type DeliveryOrder } from "@/app/lib/delivery-queue";
import { knownKind, tryingEndedFor } from "@/app/lib/delivery-pipeline";
import { getChatMediaBlob, storeRetrievedChatMediaBlob } from "@/app/lib/chat-media";
import { sha256HexOfBlob } from "@/app/lib/sha256-stream";
import { loadIdentity } from "@/app/auth/identity";
import { attemptsOf } from "@/app/lib/delivery-queue";
import { logDiag } from "@/app/lib/diagnostics";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import type { TransitPot } from "@/app/lib/nest/nest-transit";

/** The pot's name as the device sync knows it (`delivery-queue.ts`). */
const DELIVERY_ORDER_POT = "delivery_order";

/** Fired with `detail.roomTarget` (the order's target) after the bytes of a waiting file were filed here. */
export const FILE_ORDER_BYTES_ARRIVED_EVENT = "aregoland-file-order-bytes-arrived";

/** The slow tick for what fell between the two triggers. */
const FETCH_TICK_MS = 5 * 60_000;
/** After a pot change: wait a moment, a sync brings many orders at once. */
const CHANGE_DELAY_MS = 3_000;

/** What the fetcher needs of the byte transport — a seam the smoke drives. */
export interface ByteSource {
  isRunning(): boolean;
  hasReachableOwnDevice(): boolean;
  fetchHeldMediaBlob(mediaId: string): Promise<{ blob: Blob; mime: string; done?: () => Promise<void> } | null>;
  /**
   * 4352d: the bytes from the own Nest by content hash (`nest-transit.ts`) —
   * asked when no own device delivered them. Missing: no Nest entered.
   */
  nestBytes?(hash: string): Promise<Blob | null>;
}

interface FileOrderRef {
  mediaId: string;
  fileMime: string;
  size?: number;
  hash?: string;
  targets: string[];
}

/** The file orders of other own devices whose bytes this device may deliver — one entry per medium. */
function wantedMedia(now: number): FileOrderRef[] {
  const me = loadIdentity()?.deviceId ?? "";
  const byMedium = new Map<string, FileOrderRef>();
  for (const o of loadOrdersOfFamily("file")) {
    const ord = o.order as { mediaId?: unknown; fileMime?: unknown; size?: unknown; hash?: unknown };
    if (typeof ord.mediaId !== "string" || !ord.mediaId) continue;
    if (!o.createdBy || o.createdBy === me) continue; // the own bytes are the sender's own
    if (tryingEndedFor(knownKind(o.kind), o.target, o.triesUntil, attemptsOf(o), now)) continue;
    if (!mayDeliverAtAll(o)) continue;
    const known = byMedium.get(ord.mediaId);
    if (known) { known.targets.push(o.target); continue; }
    byMedium.set(ord.mediaId, {
      mediaId: ord.mediaId,
      fileMime: typeof ord.fileMime === "string" ? ord.fileMime : "application/octet-stream",
      ...(typeof ord.size === "number" ? { size: ord.size } : {}),
      ...(typeof ord.hash === "string" && /^[0-9a-f]{64}$/.test(ord.hash) ? { hash: ord.hash } : {}),
      targets: [o.target],
    });
  }
  return [...byMedium.values()];
}

/**
 * Rule 3 (recognition) as the resend run asks it — with „the target
 * acknowledges", since the line is not up now: an entry that would clear on its
 * own send stays with its creator anyway (the run asks again, live).
 */
function mayDeliverAtAll(o: DeliveryOrder): boolean {
  try { return mayIDeliver(o, true); } catch { return false; }
}

/** Do the fetched bytes match what the ORDER says? */
export async function matchesOrder(ref: Pick<FileOrderRef, "size" | "hash">, blob: Blob): Promise<boolean> {
  if (typeof ref.size === "number" && blob.size !== ref.size) return false;
  if (ref.hash && (await sha256HexOfBlob(blob)) !== ref.hash) return false;
  return typeof ref.size === "number" || !!ref.hash;
}

let running: Promise<number> | null = null;

/**
 * One round: every missing medium of a waiting file this device may deliver,
 * fetched from a reachable own device, checked against its order, filed.
 * Returns how many were filed. One round at a time; a second call shares it.
 */
export function fetchMissingFileBytes(source: ByteSource): Promise<number> {
  if (running) return running;
  running = (async () => {
    let filed = 0;
    if (!source.isRunning() || (!source.hasReachableOwnDevice() && !source.nestBytes)) return 0;
    for (const ref of wantedMedia(Date.now())) {
      if (await getChatMediaBlob(ref.mediaId).catch(() => null)) continue; // here already
      let got: { blob: Blob; mime: string; done?: () => Promise<void> } | null = null;
      if (source.hasReachableOwnDevice()) got = await source.fetchHeldMediaBlob(ref.mediaId).catch(() => null);
      // 4352d: no own device had them — the own Nest, by the order's hash.
      if (!got && ref.hash && source.nestBytes) {
        const blob = await source.nestBytes(ref.hash).catch(() => null);
        if (blob) got = { blob, mime: ref.fileMime };
      }
      if (!got) continue;
      try {
        if (!(await matchesOrder(ref, got.blob))) {
          logDiag("sync", "file order bytes refused", `size=${got.blob.size} reason=mismatch`);
          continue;
        }
        await storeRetrievedChatMediaBlob({ id: ref.mediaId, type: "file", mime: got.mime || ref.fileMime, origin: "direct", blob: got.blob });
        filed++;
        logDiag("sync", "file order bytes fetched", `size=${got.blob.size} targets=${ref.targets.length}`);
        for (const target of ref.targets) {
          try { window.dispatchEvent(new CustomEvent(FILE_ORDER_BYTES_ARRIVED_EVENT, { detail: { target } })); } catch { /* no window */ }
        }
      } catch {
        // The store refused (full): the order stays; the next round tries again.
      } finally {
        await got.done?.().catch(() => { /* the stale-window sweep takes them */ });
      }
    }
    return filed;
  })().finally(() => { running = null; });
  return running;
}

let started = false;

/**
 * 4352d: the pot and the media store as `nest-transit.ts` asks them — this
 * device's view.
 */
export const TRANSIT_POT: TransitPot = {
  // 4354f: and every order that carries a body on the Nest — its entry stays while the order waits.
  fileOrders: () => [
    ...loadOrdersOfFamily("file"),
    // 4896: `relay` — a house copy for a member's own cloud.
    ...(["text", "task", "calendar", "circle", "chat", "house", "relay"] as const).flatMap((f) => loadOrdersOfFamily(f)).filter((o) => !!o.carry?.body),
  ],
  me: () => loadIdentity()?.deviceId ?? "",
  gone: (orderId) => tombstonedAt(DELIVERY_ORDER_POT, orderId) > 0,
  bytes: (mediaId) => getChatMediaBlob(mediaId),
};

/**
 * Started once with the byte transport (native app): the two triggers and the
 * tick. 4352d: `transit` — the own Nest, when one is entered: each round also
 * reconciles its hidden folder (own waiting files up, gone orders out).
 */
export function startFileOrderFetch(source: ByteSource, peerUpEvent: string, transit?: () => Promise<unknown>): void {
  if (started || typeof window === "undefined") return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = (ms: number) => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void fetchMissingFileBytes(source).catch(() => {});
      void transit?.().catch(() => {});
    }, ms);
  };
  window.addEventListener(DELIVERY_QUEUE_CHANGED, () => soon(CHANGE_DELAY_MS));
  window.addEventListener(peerUpEvent, () => soon(0));
  const tick = setInterval(() => soon(0), FETCH_TICK_MS);
  (tick as { unref?: () => void }).unref?.();
  soon(CHANGE_DELAY_MS);
}
