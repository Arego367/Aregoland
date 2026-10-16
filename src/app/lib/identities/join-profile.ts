/**
 * 3301 (U3): which own identity joins a Haus — the choice of the join dialog
 * (sheet Profile-3217 ways 2/3) and the binding it makes before the request.
 */

import { bindIdentity, bindingFor, getIdentity, listBindings, listIdentities, unbindIdentity } from "@/app/lib/identities/registry";
import { HAUS_KIND } from "@/app/lib/identities/haus-identity";
import { getEudiHash, loadIdentity } from "@/app/auth/identity";
import { createSeparatedProfile } from "@/app/lib/profiles";

/** 3301 (U3): which own identity joins a Haus. `pick` is "neu" or a ready profile's id. */
export interface JoinChoice {
  useMain: boolean;
  pick: string;
  nick: string;
}

/** Off by default (CEO 3301r): a Haus gets a profile of its own unless the person says otherwise. */
export const INITIAL_JOIN_CHOICE: JoinChoice = { useMain: false, pick: "neu", nick: "" };

/** Profiles that lie ready: in no Haus and not hidden. */
export function readyProfiles(): { id: string; nickname: string }[] {
  const bound = new Set(listBindings().filter((b) => b.kind === HAUS_KIND).map((b) => b.identityId));
  return listIdentities().filter((r) => !r.hidden && !bound.has(r.id)).map((r) => ({ id: r.id, nickname: r.nickname }));
}

/** Whether this device can offer a choice at all: a new profile can be made, or one lies ready. */
export function joinChoiceExists(canCreate: boolean): boolean {
  return canCreate || readyProfiles().length > 0;
}

/** The pick that counts: „neu" only where a profile can be made, else the first ready one. */
export function effectiveJoinPick(choice: JoinChoice, canCreate: boolean): string {
  const ready = readyProfiles();
  if (choice.pick === "neu" && canCreate) return "neu";
  if (ready.some((r) => r.id === choice.pick)) return choice.pick;
  return canCreate ? "neu" : ready[0]?.id ?? "neu";
}

/**
 * 3301 (U3): bind the chosen profile to the Haus BEFORE the join request — the
 * request then goes out under it (the join uses the identity bound to the
 * house), with its key, its name and its bundle. „neu" makes the profile first.
 * `none` = the main profile joins (nothing bound); `failed` = nothing was sent
 * and nothing bound (a profile made here stays and lies ready). `undo` takes
 * the binding back when the request does not go out — to the binding the Haus
 * had before, if it had one (3347k).
 *
 * 3347k: `created` names a profile made by THIS call — the dialog switches its
 * pick to it, so a retry after a failed request takes that profile instead of
 * making one more (with one more AL-ID) each time.
 */
export async function bindJoinProfile(spaceId: string, choice: JoinChoice, canCreate: boolean): Promise<
  | { status: "none" }
  | { status: "failed"; created?: string }
  | { status: "bound"; profileId: string; created?: string; undo: () => void }
> {
  if (choice.useMain) return { status: "none" };
  let profileId = effectiveJoinPick(choice, canCreate);
  let created: string | undefined;
  if (profileId === "neu") {
    const nick = choice.nick.trim();
    const page = loadIdentity();
    const eudi = getEudiHash();
    if (!canCreate || !nick || !page || !eudi) return { status: "failed" };
    try {
      profileId = (await createSeparatedProfile(nick, eudi, page)).id;
      created = profileId;
    } catch {
      return { status: "failed" };
    }
  }
  const before = bindingFor(HAUS_KIND, spaceId);
  if (!getIdentity(profileId) || !bindIdentity(profileId, HAUS_KIND, spaceId)) return { status: "failed", ...(created ? { created } : {}) };
  const undo = () => {
    if (before && before.identityId !== profileId) bindIdentity(before.identityId, HAUS_KIND, spaceId);
    else unbindIdentity(HAUS_KIND, spaceId);
  };
  return { status: "bound", profileId, ...(created ? { created } : {}), undo };
}
