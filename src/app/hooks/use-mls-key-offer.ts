import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { listenEarly } from "@/app/lib/early-events";
import { actsForFounder } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";

/** A burst of house changes (a first sync writes several times) is one look. */
const AFTER_CHANGE_MS = 1_000;
/** Catches an offer that reached no node, and one made due by time. */
const LOOK_EVERY_MS = 60_000;

/**
 * 6832 (card 6.73) — a device that is in a house on MLS but not yet in its
 * group hands the house's node a KeyPackage, whatever screen is open.
 *
 * The offer (3510dd) ran only from an effect of the house screen, which is
 * mounted only while it is shown. Whoever was let in while on another screen
 * stayed outside the group until they opened the house screen again, and with
 * the founder away nobody else takes a device in. Whether an offer is due, and
 * whether this device already holds the group, is `offerKeyPackageToHouseNodes`'
 * own question; the device acting for the founder commits itself and offers none.
 */
export function useMlsKeyOffer(identity: UserIdentity | null): void {
  useEffect(() => {
    if (!identity) return;
    let soon: number | undefined;
    const look = () => {
      soon = undefined;
      for (const space of loadSpaces()) {
        if (space.encryptionProtocol !== "mls") continue;
        const me = hausIdentity(space.id) ?? identity;
        if (actsForFounder(space, me)) continue;
        void import("@/app/lib/node-mls")
          .then((m) => Promise.allSettled([
            m.offerKeyPackageToHouseNodes(space.id, me.deviceId),
            // 7095: … and asks the founder's side, when no Welcome opened here.
            m.askForGroupAgain(space.id, me.deviceId),
          ]))
          .catch(() => { /* the next look tries again */ });
      }
    };
    const onChange = () => { soon ??= window.setTimeout(look, AFTER_CHANGE_MS); };
    listenEarly(window, SPACES_CHANGED_EVENT, onChange, "use-mls-key-offer");
    onChange();
    const every = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      window.removeEventListener(SPACES_CHANGED_EVENT, onChange);
      clearInterval(every);
      if (soon !== undefined) clearTimeout(soon);
    };
  }, [identity]);
}
