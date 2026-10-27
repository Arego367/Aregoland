/**
 * Notice A of the Kalender-Abo section (3791, sheet Kalender-Abo-Knoten-3791):
 * a founder whose house had the old calendar feed on OUR server sees once that
 * its address no longer works — until „Verstanden".
 *
 * Until 3791's second step (3791q) our server was asked once per house and
 * device whether the old feed was on, and the answer was kept here. That
 * question is gone with the feed itself; what a device already learned stays
 * readable, so a notice that stands keeps standing until it is acknowledged.
 * A device that never asked shows nothing.
 */
import { localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";

/** „pending" = notice stands; „seen" = acknowledged; „none" = the old feed was off. */
const FEED_MOVED = localKeyFamily("aregoland_calendar_feed_moved_", {
  stays: "marker",
  why: "Einmal-Merker je Haus: lief der alte Kalender-Feed bei Aregoland, und ist der Hinweis dazu bestätigt.",
});

/** True when notice A stands for this house. */
export function oldFeedNoticePending(spaceId: string): boolean {
  return readLocal(FEED_MOVED(spaceId)) === "pending";
}

/** „Verstanden" on notice A. */
export function acknowledgeOldFeedNotice(spaceId: string): void {
  writeLocal(FEED_MOVED(spaceId), "seen");
}
