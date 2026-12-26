import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { listenEarly } from "@/app/lib/early-events";
import { actsForFounder, FOUNDER_ACTING_EVENTS } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";

/** A burst of house changes (a first sync writes several times) is one look. */
const AFTER_CHANGE_MS = 1_000;
/** A member's KeyPackage or device proof may arrive without a house change. */
const LOOK_EVERY_MS = 3 * 60_000;

/**
 * 7095 (card 6.27, 340c) — the device acting for the founder brings the group
 * of each of its houses on MLS level with the roster (missing devices in, gone
 * ones out), whatever screen is open.
 *
 * It ran only from an effect of the house screen, which is mounted only while
 * it is shown. A member whose KeyPackage was not there yet at the switch
 * stayed outside the group, and read no message of the house, until the
 * founder opened the house screen; while the founder is online the house's
 * node takes nobody in either. What is due, and that only one run per house
 * commits, is `reconcileMlsMembershipForSpace`'s own question. The other side,
 * a member offering its KeyPackage to the node, is `use-mls-key-offer.ts`.
 */
export function useMlsGroupDuty(identity: UserIdentity | null): void {
  useEffect(() => {
    if (!identity) return;
    let soon: number | undefined;
    const look = () => {
      soon = undefined;
      for (const space of loadSpaces()) {
        if (space.encryptionProtocol !== "mls") continue;
        const me = hausIdentity(space.id) ?? identity;
        if (!actsForFounder(space, me)) continue;
        void import("@/app/lib/mls/auto-switch")
          .then((m) => m.reconcileMlsMembershipForSpace({ space, identity: me }))
          .catch((err) => console.warn("[mls] group duty failed, the next look tries again", err));
      }
    };
    const onChange = () => { soon ??= window.setTimeout(look, AFTER_CHANGE_MS); };
    listenEarly(window, SPACES_CHANGED_EVENT, onChange, "use-mls-group-duty");
    for (const ev of FOUNDER_ACTING_EVENTS) window.addEventListener(ev, onChange);
    onChange();
    const every = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      window.removeEventListener(SPACES_CHANGED_EVENT, onChange);
      for (const ev of FOUNDER_ACTING_EVENTS) window.removeEventListener(ev, onChange);
      clearInterval(every);
      if (soon !== undefined) clearTimeout(soon);
    };
  }, [identity]);
}
