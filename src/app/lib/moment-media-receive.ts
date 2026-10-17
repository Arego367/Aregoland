/**
 * 1490af — does this device take a moment's medium in when it arrives, or does
 * the moment wait for the person's yes? (card 11.9, „Video ab einer Größe")
 *
 * The value is the ONE „Große Dateien laden" setting of this device
 * (`auto-fetch-limit.ts`, 870i) — moments are its second fetcher, as that
 * module asks for, not a number of their own.
 *
 * This is also the receive bound for moment media (3347w): a head above the
 * value gets no buffer, so a contact who streams a huge moment makes this
 * device hold nothing until the person said yes. The sender keeps no limit
 * (1490l).
 */
import { loadAutoFetchLimit, AUTO_FETCH_DEFAULT_BYTES, AUTO_FETCH_UNLIMITED, type AutoFetchLimit } from "@/app/lib/auto-fetch-limit";
import { isOnCellular } from "@/app/lib/network-type";
import type { MomentMediaHoldCause, MomentMediaKind } from "@/app/lib/moment-media";

/** The chunk size of `sendMoment` — the receiver holds every chunk to it (3005x). */
export const MOMENT_CHUNK_CHARS = 14_000;

/**
 * The size a head stands for. The sender's own figure (`mediaBytes`) is used
 * only where the chunk count agrees with it — a head cannot claim to be small
 * and then bring many chunks; otherwise the count itself is the size.
 */
export function momentHeadBytes(totalChunks: number, mediaBytes: unknown): number {
  const upper = Math.ceil((totalChunks * MOMENT_CHUNK_CHARS * 3) / 4);
  const lower = Math.max(0, Math.floor(((totalChunks - 1) * MOMENT_CHUNK_CHARS * 3) / 4) - 1_024);
  if (typeof mediaBytes === "number" && Number.isSafeInteger(mediaBytes) && mediaBytes >= lower && mediaBytes <= upper) return mediaBytes;
  return upper;
}

/**
 * Take it in, or why not. Three rules:
 *  * asked („laden" tapped) → always taken;
 *  * above the value → waits (`size`); a photo under „Immer fragen" counts
 *    against the default instead of 0, so the feed keeps its pictures —
 *    a moment photo is small by construction (1280 px JPEG);
 *  * a video on mobile data → waits (`cellular`), also below the value —
 *    except under „Nie fragen", which means exactly that.
 */
export function decideMomentMediaReceive(
  head: { kind: MomentMediaKind; bytes: number; asked?: boolean },
  opts: { limit?: AutoFetchLimit; cellular?: boolean } = {},
): "take" | MomentMediaHoldCause {
  if (head.asked) return "take";
  const limit = opts.limit ?? loadAutoFetchLimit();
  const bound = head.kind === "photo" && limit <= 0 ? AUTO_FETCH_DEFAULT_BYTES : limit;
  if (bound <= 0 || head.bytes > bound) return "size";
  if (head.kind === "video" && limit !== AUTO_FETCH_UNLIMITED && (opts.cellular ?? isOnCellular())) return "cellular";
  return "take";
}

/**
 * Fired with `{ momentId }` after `askMomentMedia` marked a medium asked — the
 * P2P side (`use-p2p-handlers.ts`) builds the line to the device that has it
 * and sends the ask; offline, the ask goes with the next 'connected' flush.
 */
export const MOMENT_MEDIA_ASK_EVENT = "aregoland-moment-media-ask";

/** One ask per line and moment within this time — a transfer under way is not started twice. */
export const MOMENT_MEDIA_ASK_SPACING_MS = 10 * 60_000;
