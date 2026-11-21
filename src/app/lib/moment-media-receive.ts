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
import { localKey } from "@/app/lib/local-store";
import { cardsReady } from "@/app/lib/core/app-core";
import { circleAct, circleRead } from "@/app/lib/core/circle-core";
import { isChildAccount } from "@/app/lib/child-lock";
import type { MomentMediaHoldCause, MomentMediaKind } from "@/app/lib/moment-media";

/** The chunk size of `sendMoment` — the receiver holds every chunk to it (3005x). */
export const MOMENT_CHUNK_CHARS = 14_000;

/**
 * 1490be: the most a small version may announce and still be taken in by
 * itself. A 640-px JPEG is far below; a head above it is decided like any
 * medium, so „small" is no way around the receive bound.
 */
export const MOMENT_SMALL_MAX_BYTES = 2 * 1024 * 1024;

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
 * Card 11 (4000a): the six switches below are records of the core
 * (`core/src/cards/circle/moment_view.rs`, cards module); their readers and
 * writers here are adapters. Until the cards module stands (it loads after the
 * first paint) a switch reads as off — its default: the line asks
 * {@link decideMomentMediaReceive} for every head from the start on, and
 * holding a video on mobile data a moment longer is the safe side. The
 * screens that turn the switches open after the module (`screen-chunks.ts`).
 *
 * The receive bound itself ({@link decideMomentMediaReceive},
 * {@link momentHeadBytes}) stays here: the line asks it synchronously before
 * the cards module may stand, over another card's value („Große Dateien
 * laden") and the platform's network type.
 */
type MomentSwitch = "videoCellular" | "originalAlways" | "keepSmallDefault" | "sendPlaceDefault" | "giveTags" | "takeTags";

function readSwitch(name: MomentSwitch): boolean {
  return cardsReady() && circleRead<boolean>("momentView", { q: "switch", name });
}

function saveSwitch(name: MomentSwitch, on: boolean): void {
  circleAct<null>("momentView", { op: "switch", name, on: !!on });
}

/**
 * Take it in, or why not. Three rules:
 *  * asked („laden" tapped) → always taken;
 *  * above the value → waits (`size`); a photo under „Immer fragen" counts
 *    against the default instead of 0, so the feed keeps its pictures —
 *    a moment photo is small by construction (1280 px JPEG); an audio (5195)
 *    counts against the value exactly like a video;
 *  * a video on mobile data → waits (`cellular`), also below the value —
 *    except under „Nie fragen", which means exactly that, and with „Videos
 *    auch über mobile Daten laden" switched on (3613).
 */
export function decideMomentMediaReceive(
  head: { kind: MomentMediaKind; bytes: number; asked?: boolean },
  opts: { limit?: AutoFetchLimit; cellular?: boolean; videoOnCellular?: boolean } = {},
): "take" | MomentMediaHoldCause {
  if (head.asked) return "take";
  const limit = opts.limit ?? loadAutoFetchLimit();
  const bound = head.kind === "photo" && limit <= 0 ? AUTO_FETCH_DEFAULT_BYTES : limit;
  if (bound <= 0 || head.bytes > bound) return "size";
  if (head.kind === "video" && limit !== AUTO_FETCH_UNLIMITED && !(opts.videoOnCellular ?? loadVideoOnCellular()) && (opts.cellular ?? isOnCellular())) return "cellular";
  return "take";
}

/**
 * 3613: „Videos in Momenten auch über mobile Daten laden" — off by default.
 * On, a moment video within this device's value comes in on mobile data as on
 * Wi-Fi; the value itself still holds. A device setting (its data plan), so
 * it stays here. Its switch stands in the card „Große Dateien laden".
 */
localKey("aregoland_moments_video_cellular", {
  stays: "device",
  why: "Ob Videos über mobile Daten von selbst kommen, hängt am Datenvolumen dieses Geräts.",
});

/** Fired after the switch was turned — held videos are released by it (`use-p2p-handlers.ts`). */
export const MOMENT_VIDEO_CELLULAR_CHANGED_EVENT = "aregoland-moment-video-cellular-changed";

export function loadVideoOnCellular(): boolean {
  return readSwitch("videoCellular");
}

export function saveVideoOnCellular(on: boolean): void {
  saveSwitch("videoCellular", on);
  try {
    window.dispatchEvent(new CustomEvent(MOMENT_VIDEO_CELLULAR_CHANGED_EVENT));
  } catch {
    /* no window (test) */
  }
}

/**
 * Fired with `{ momentId }` after `askMomentMedia` marked a medium asked — the
 * P2P side (`use-p2p-handlers.ts`) builds the line to the device that has it
 * and sends the ask; offline, the ask goes with the next 'connected' flush.
 */
export const MOMENT_MEDIA_ASK_EVENT = "aregoland-moment-media-ask";

/**
 * 3892: no byte of an asked medium for this long = the load did not come. The
 * receiver asks again by itself (each new line, and on its own round), and the
 * full view says so with „Erneut versuchen". Before, one ask per line and
 * moment held for 10 minutes on both sides: a transfer the line broke off (a
 * phone locked, a network changed) was never asked again, and „Angefragt"
 * stood for good. The sender keeps a transfer from running twice itself.
 */
export const MOMENT_MEDIA_STALL_MS = 45_000;

/** 3892: how often the receiver looks for an asked medium whose bytes stopped. */
export const MOMENT_MEDIA_STALL_ROUND_MS = 15_000;

/**
 * 1490be: „Original immer holen" — off by default. On, this device asks for the
 * original of every moment as soon as the small version is here; the original
 * then still passes the value and the mobile-data rule above. A device setting
 * (its network, its space), so it stays here. Its switch stands on the settings
 * page Kreis, section „Originale" (1490bf).
 */
localKey("aregoland_moments_original_always", {
  stays: "device",
  why: "Ob dieses Gerät die Originale der Momente von selbst holt, hängt an seinem Netz und seinem Platz.",
});

export function loadOriginalAlways(): boolean {
  return readSwitch("originalAlways");
}

export function saveOriginalAlways(on: boolean): void {
  saveSwitch("originalAlways", on);
}

/**
 * 1490bd: fired with `{ momentId, received, total }` (chunks) while a moment's
 * medium comes in — the full view shows „Wird übertragen: x von y MB" from it.
 */
export const MOMENT_MEDIA_PROGRESS_EVENT = "aregoland-moment-media-progress";

/**
 * 1490bf: the default of „Bleibt klein" in the share sheet — off by default.
 * Switched on here it asks nothing (the person decides it once, in the
 * settings); the share sheet starts with it on, and „Original löschen?" comes
 * only when the switch is turned on for a single moment there (draft 1490ax).
 */
localKey("aregoland_moments_keep_small_default", {
  stays: "device",
  why: "Die Vorgabe für „Bleibt klein“ beim Teilen gilt für das Teilen auf diesem Gerät.",
});

export function loadKeepSmallDefault(): boolean {
  return readSwitch("keepSmallDefault");
}

export function saveKeepSmallDefault(on: boolean): void {
  saveSwitch("keepSmallDefault", on);
}

/**
 * 1490bu: the default of „Ort mitschicken" in the share sheet — off by
 * default. On, a photo's place (read from the photo before its metadata goes)
 * travels with the moment unless the switch is turned off for that one.
 */
localKey("aregoland_moments_send_place_default", {
  stays: "device",
  why: "Die Vorgabe für „Ort mitschicken“ beim Teilen gilt für das Teilen auf diesem Gerät.",
});

/** 3444: never on for a child account — a default stored before stays without effect. */
export function loadSendPlaceDefault(): boolean {
  return !isChildAccount() && readSwitch("sendPlaceDefault");
}

export function saveSendPlaceDefault(on: boolean): void {
  saveSwitch("sendPlaceDefault", on);
}

/**
 * 1490bv: „Meine mitgeben" — off by default. On, the share sheet offers to
 * send this moment's own tags (album name included) with it; the person
 * switches that off per moment. Names of people are never sent — they are
 * about others.
 */
localKey("aregoland_moments_tags_give", {
  stays: "device",
  why: "Ob beim Teilen auf diesem Gerät die eigenen Stichwörter angeboten werden, ist eine Vorgabe dieses Geräts.",
});

/**
 * 1490bv: „Von anderen annehmen" — off by default. Off, tags someone sent
 * along are dropped at the door; on, they wait in „Nur bei dir" as a
 * suggestion and become one's own only on a tap.
 */
localKey("aregoland_moments_tags_take", {
  stays: "device",
  why: "Ob mitgeschickte Stichwörter auf diesem Gerät als Vorschlag angenommen werden, entscheidet dieses Gerät.",
});

export function loadGiveTags(): boolean {
  return readSwitch("giveTags");
}

export function saveGiveTags(on: boolean): void {
  saveSwitch("giveTags", on);
}

export function loadTakeTags(): boolean {
  return readSwitch("takeTags");
}

export function saveTakeTags(on: boolean): void {
  saveSwitch("takeTags", on);
}
