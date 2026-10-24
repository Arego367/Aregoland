/**
 * Notice A of the Kalender-Abo section (3791, sheet Kalender-Abo-Knoten-3791):
 * a founder whose house had the old calendar feed on OUR server sees once that
 * its address no longer works — until „Verstanden".
 *
 * Whether the old feed was on is asked of our server once per house and device
 * (`oldCalendarFeedWasOn`); the answer is kept here so it is never asked
 * again. Not settled (offline) = nothing kept, asked on the next opening.
 */
import { getSigningKey } from "@/app/auth/identity";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";
import { oldCalendarFeedWasOn } from "@/app/lib/spaces-api";

/** „pending" = notice stands; „seen" = acknowledged; „none" = the old feed was off. */
const FEED_MOVED = localKeyFamily("aregoland_calendar_feed_moved_", {
  stays: "marker",
  why: "Einmal-Merker je Haus: lief der alte Kalender-Feed bei Aregoland, und ist der Hinweis dazu bestätigt.",
});

/** True when notice A stands for this house. Asks our server only the first time. */
export async function oldFeedNoticePending(spaceId: string): Promise<boolean> {
  const known = readLocal(FEED_MOVED(spaceId));
  if (known !== null) return known === "pending";
  const me = hausIdentity(spaceId);
  if (!me) return false;
  let signingKey: ReturnType<typeof getSigningKey>;
  try { signingKey = getSigningKey(me); } catch { return false; }
  const wasOn = await oldCalendarFeedWasOn(spaceId, me.deviceId, { signingKey, publicKeyJwk: me.publicKeyJwk });
  if (wasOn === null) return false;
  writeLocal(FEED_MOVED(spaceId), wasOn ? "pending" : "none");
  return wasOn;
}

/** „Verstanden" on notice A. */
export function acknowledgeOldFeedNotice(spaceId: string): void {
  writeLocal(FEED_MOVED(spaceId), "seen");
}
