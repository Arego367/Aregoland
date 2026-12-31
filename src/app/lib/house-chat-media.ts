/**
 * Pictures, voice messages and files of a house chat through the send box
 * (7197, card 6 6.24). The orders, the rights and the texts are
 * `house-chat-post.ts`; here is what does not fit into one message of the line.
 *
 * TWO FORMS, both as pieces on the file way of the line (`sendHouseFile`,
 * p2p-manager.ts), with its resume point, its place at a Nest and on the relay:
 *
 *  - A POST LARGER THAN A MESSAGE. The head carries the signed post, the
 *    pieces the bytes of its medium (`file`). The receiver puts the two
 *    together again exactly as they were signed. A medium that would not come
 *    out letter by letter travels as the whole packet (`packet`).
 *  - THE BYTES OF A FILE FROM 8 MB (`bytes`). Its post names only the
 *    fingerprint (6.85) and arrives as a message; this second order brings the
 *    bytes. They count only when they give the fingerprint the author signed.
 *
 * THE RECEIVER ANSWERS THE HEAD BEFORE ANY PIECE COMES ({@link admitHouseFile}):
 * what it already has from the open chat is acknowledged, not sent twice. A
 * file above the size from which this device asks first (2.4.50) is
 * acknowledged too, and comes when the person taps it: this device then asks
 * the author's devices for it (`askHouseFile`).
 */
import { externalizeMedia, getChatMediaBlob } from "@/app/lib/chat-media";
import { base64StringToBlob, bytesToBase64, fileFingerprint } from "@/app/lib/file-chunk-store";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
import { houseSide } from "@/app/lib/booking-devices";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { houseClosedKnown } from "@/app/lib/house-closed";
import type { HouseChatPacket } from "@/app/lib/house-chat-post";
import {
  CHUNKED_MIN_BYTES, channelTransferServes, fileTransferId, forgetFileConsent, isChunkedFileMessage, lineTransferRuns, shouldAutoRequest,
} from "@/app/lib/space-chat-files";
import { attachSpaceChatMedia, findSpaceChatMessage, type SpaceChatMessage } from "@/app/lib/space-chats";
import { isSpaceDead } from "@/app/lib/space-death";
import { storageFitBlocker } from "@/app/lib/storage-limit";
import { autoFetchDefaultBytes } from "@/app/lib/auto-fetch-limit";

export interface HouseFileRef { spaceId: string; channelId: string; id: string; author: string }

/** One medium on its way to one device. */
export interface HouseFile {
  /** Its name on the line; the same for every try, so that a broken transfer goes on. */
  id: string;
  part: "file" | "packet" | "bytes";
  ref: HouseFileRef;
  /** `file`: the post, its `fileData` cut off after the comma. */
  packet?: HouseChatPacket;
  blob: Blob;
  /** Above the size a device takes unasked, a Nest gets it only when its owner asked for it. */
  toNest: boolean;
  /** The right to it, asked again while it runs (Vision#314). */
  may: () => boolean;
}

export interface HouseFileHead {
  _t: "house_file_start";
  chunkId: string;
  part: HouseFile["part"];
  ref: HouseFileRef;
  packet?: HouseChatPacket;
  size: number;
  totalChunks: number;
  _ob?: string;
}

/** What a device answers a head with. `done`: nothing to send, it is settled here. `early`: it comes again. */
export type HouseFileAnswer = "take" | "done" | "early" | "never";

/** The most one `file` or `packet` may hold: a medium below the 8 MB of 6.85, with room to spare for its letters. */
const MAX_POST_BYTES = 2 * CHUNKED_MIN_BYTES;

const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** A data URL as its head and its bytes; `null` when putting them together again would give another text. */
function cutDataUrl(url: string | undefined, mime: string | undefined): { head: string; blob: Blob } | null {
  const at = url?.startsWith("data:") ? url.indexOf(",") : -1;
  if (!url || at < 0 || !url.slice(0, at).endsWith(";base64")) return null;
  const b64 = url.slice(at + 1);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  try {
    const blob = base64StringToBlob(b64, mime);
    // Whitespace or loose bits in the last letters decode as well, and would come back changed.
    if (!b64 || b64.length % 4 || blob.size !== (b64.length / 4) * 3 - pad || btoa(atob(b64.slice(-4))) !== b64.slice(-4)) return null;
    return { head: url.slice(0, at + 1), blob };
  } catch {
    return null;
  }
}

/** A post that is larger than a message of the line. */
export function postAsFile(packet: HouseChatPacket, ref: HouseFileRef, maxChars: number, may: () => boolean): HouseFile {
  const base = { id: ref.id, ref, toNest: true, may };
  const cut = cutDataUrl(packet.body.fileData, packet.body.fileMime);
  if (cut) {
    const rest: HouseChatPacket = { ...packet, body: { ...packet.body, fileData: cut.head } };
    if (JSON.stringify(rest).length <= maxChars) return { ...base, part: "file", packet: rest, blob: cut.blob };
  }
  return { ...base, part: "packet", blob: new Blob([JSON.stringify(packet)]) };
}

/** The bytes of a file whose post names only the fingerprint; `null` when they are not on this device. */
export async function bytesAsFile(ref: HouseFileRef, asked: boolean, may: () => boolean): Promise<HouseFile | null> {
  const msg = findSpaceChatMessage(ref.channelId, ref.id);
  const blob = msg?.mediaId && isChunkedFileMessage(msg) ? await getChatMediaBlob(msg.mediaId) : null;
  return blob && { id: `${ref.id}|bytes`, part: "bytes", ref, blob, toNest: asked || blob.size <= autoFetchDefaultBytes(), may };
}

/** Where the pieces of a transfer lie: the bytes of a file in the same place as those from the open chat, so each goes on where the other stopped. */
export const houseFileTid = (roomId: string, head: HouseFileHead): string =>
  (head.part === "bytes" ? fileTransferId(head.ref.channelId, head.ref.id) : `${roomId}|${head.chunkId}`);

/** The head of a medium from a device of the house: is it taken? Changes nothing. */
/** The core's word on a post that comes in; an `early` is noted with what is missing here. */
export function mayTakePost(ref: HouseFileRef, sender: string, me: string): "take" | "early" | "never" {
  const got = houseRoles<string>("chatPostTake", {
    spaceId: T(ref.spaceId), channelId: T(ref.channelId), author: T(ref.author), sender: T(sender), me: T(me),
  });
  if (got === "take" || got === "never") return got;
  logDiag("sync", "house post waits here", `missing=${got} ch=${shortId(ref.channelId)} from=${shortId(sender)} me=${shortId(me)}`);
  return "early";
}

export function admitHouseFile(head: HouseFileHead, sender: string): HouseFileAnswer {
  const ref = head?.ref;
  if (!ref || ![ref.spaceId, ref.channelId, ref.id, ref.author, head.chunkId].every(isText) || typeof head.size !== "number") return "never";
  if (isSpaceDead(ref.spaceId)) return "never";
  const side = houseSide(ref.spaceId);
  if (!side) return "early";
  const verdict = mayTakePost(ref, sender, side.device);
  if (verdict !== "take") return verdict;
  if (houseClosedKnown(ref.spaceId, sender)) return "never";
  const msg = findSpaceChatMessage(ref.channelId, ref.id);
  if (head.part === "file" || head.part === "packet") {
    if (msg) return "done";
    return head.size <= MAX_POST_BYTES ? "take" : "never";
  }
  if (head.part !== "bytes") return "never";
  if (!msg) return "early"; // its post comes first
  if (msg.authorId !== ref.author || !isChunkedFileMessage(msg) || msg.fileSize !== head.size) return "never";
  if (msg.mediaId || !shouldAutoRequest(ref.channelId, msg) || storageFitBlocker(head.size)) return "done";
  const tid = fileTransferId(ref.channelId, ref.id);
  return channelTransferServes(ref.channelId, ref.id) || lineTransferRuns(tid) ? "early" : "take";
}

/** All pieces are here. `receive` files a post (`receiveHouseChat`). */
export async function finishHouseFile(
  head: HouseFileHead, blob: Blob, sender: string,
  receive: (packet: HouseChatPacket, sender: string) => Promise<"filed" | "never" | "early">,
): Promise<"filed" | "never" | "early"> {
  if (head.part === "bytes") return finishBytes(head, blob, sender);
  let packet: HouseChatPacket;
  try {
    if (head.part === "file") {
      const { packet: p } = head;
      if (!p?.body || !isText(p.body.fileData)) return "never";
      packet = { ...p, body: { ...p.body, fileData: p.body.fileData + bytesToBase64(new Uint8Array(await blob.arrayBuffer())) } };
    } else {
      packet = JSON.parse(await blob.text()) as HouseChatPacket;
    }
  } catch {
    return "never";
  }
  return packet && typeof packet === "object" ? receive(packet, sender) : "never";
}

async function finishBytes(head: HouseFileHead, blob: Blob, sender: string): Promise<"filed" | "never" | "early"> {
  const { channelId, id } = head.ref;
  const fingerprint = await fileFingerprint(blob);
  // Asked once more: the right may have ended while it ran, or the open chat was faster.
  const now = admitHouseFile(head, sender);
  if (now === "done") return "filed";
  if (now === "never") return "never";
  const msg = findSpaceChatMessage(channelId, id);
  if (!msg || !mayRead(head, sender)) return "early";
  if (fingerprint !== msg.fileHash) return "never";
  const carrier: Pick<SpaceChatMessage, "type" | "fileMime"> & { fileBlob?: Blob; mediaId?: string } = { type: msg.type, fileMime: msg.fileMime, fileBlob: blob };
  const { mediaId } = await externalizeMedia(carrier, "space");
  if (!mediaId || !attachSpaceChatMedia(channelId, id, mediaId)) return "early";
  forgetFileConsent(channelId, id);
  return "filed";
}

function mayRead({ ref }: HouseFileHead, sender: string): boolean {
  const me = houseSide(ref.spaceId)?.device;
  return !!me && mayTakePost(ref, sender, me) === "take";
}

// ── The bar in the open chat ────────────────────────────────────────────────

/** How far the bytes of a file have come over a line; `total` 0: it ended. */
export const HOUSE_FILE_PROGRESS_EVENT = "aregoland-house-file-progress";
export interface HouseFileProgress { channelId: string; msgId: string; done: number; total: number }

const shown = new Map<string, number>();
export function tellHouseFileProgress(head: HouseFileHead, done: number, total: number): void {
  if (head.part !== "bytes" || typeof window === "undefined") return;
  const pct = total ? Math.floor((done / total) * 100) : -1;
  if (shown.get(head.chunkId) === pct) return;
  if (total) shown.set(head.chunkId, pct); else shown.delete(head.chunkId);
  const detail: HouseFileProgress = { channelId: head.ref.channelId, msgId: head.ref.id, done, total };
  window.dispatchEvent(new CustomEvent(HOUSE_FILE_PROGRESS_EVENT, { detail }));
}
