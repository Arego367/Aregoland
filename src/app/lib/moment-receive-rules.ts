/**
 * 5988d (card 0 §0.134.8, card 11.9): the receive bound of moment media
 * (1490af, 3347w, 3613) and its numbers — asked of the core (card App part
 * `momentrx`, `core/src/cards/app/moment_rx.rs`, START module: the line asks
 * synchronously for every head, before the cards module may stand):
 * - `decideMomentMediaReceive` — take a moment's medium in, or why not;
 * - `momentMediaNumbers` — how long an asked medium may stay without a byte,
 *   how often that is looked at, and the most a small version may announce.
 * What stays here: reading this device's „Große Dateien laden" value, the
 * network type and the switch „Videos auch über mobile Daten".
 */
import { loadAutoFetchLimit, type AutoFetchLimit } from "@/app/lib/auto-fetch-limit";
import { isOnCellular } from "@/app/lib/network-type";
import { loadVideoOnCellular } from "@/app/lib/moment-media-receive";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import type { MomentMediaHoldCause, MomentMediaKind } from "@/app/lib/moment-media";

export interface MomentMediaNumbers { stallMs: number; stallRoundMs: number; smallMaxBytes: number }

function ask<T>(q: string, a: unknown): T {
  return queryCard<T>(CoreCard.App, { momentrx: { q, a: JSON.stringify(a) } });
}

/** A number as it crosses: the infinite and `NaN` by name (JSON has none of them). */
const wire = (n: unknown): unknown => (typeof n === "number" && !Number.isFinite(n) ? String(n) : n);

let numbers: MomentMediaNumbers | null = null;

/** The moment media's named numbers (the core's; asked once, they never change). */
export function momentMediaNumbers(): MomentMediaNumbers {
  const known = numbers ?? (numbers = ask<MomentMediaNumbers>("numbers", {}));
  return { stallMs: known.stallMs, stallRoundMs: known.stallRoundMs, smallMaxBytes: known.smallMaxBytes };
}

/**
 * Take it in, or why not: asked → taken; above the value → waits (`size`; a
 * photo under „Immer fragen" counts against the default); a video on mobile
 * data → waits (`cellular`), except under „Nie fragen" and with videos on
 * mobile data switched on.
 */
export function decideMomentMediaReceive(
  head: { kind: MomentMediaKind; bytes: number; asked?: boolean },
  opts: { limit?: AutoFetchLimit; cellular?: boolean; videoOnCellular?: boolean } = {},
): "take" | MomentMediaHoldCause {
  if (head.asked) return ask("receive", { asked: true });
  return ask("receive", {
    asked: false, kind: head.kind, bytes: wire(head.bytes), limit: wire(opts.limit ?? loadAutoFetchLimit()),
    videoOnCellular: !!(opts.videoOnCellular ?? loadVideoOnCellular()), cellular: !!(opts.cellular ?? isOnCellular()),
  });
}
