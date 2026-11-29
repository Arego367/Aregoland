/**
 * 3301 (U3): which own identity joins a Haus — the choice of the join dialog
 * (sheet Profile-3217 ways 2/3) and the binding it makes before the request.
 *
 * 5457: the choice's rules are card 2's part `identityRegistry` (`ready`,
 * `pick`, `join`) over the identity facts `here`; this file makes the
 * profile, binds it and brings its bundle up.
 */

import { bindIdentity, bindingFor, getIdentity, unbindIdentity } from "@/app/lib/identities/registry";
import { identityHere, hereText } from "@/app/lib/core/identity-places-core";
import { registryAsk } from "@/app/lib/core/identity-registry-core";
import { HAUS_KIND } from "@/app/lib/identities/haus-identity";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { getEudiHash, loadIdentity } from "@/app/auth/identity";
import { createSeparatedProfile } from "@/app/lib/profiles";
import { loadLocalSignalBundle } from "@/app/lib/signal/local-bundle-mirror";
import { prepareIdentitySignal } from "@/app/lib/identities/identity-signal";

/**
 * 3382ag: how long the join waits for a fresh profile's Signal keys. They are
 * normally up in a second or two; past this the request goes without the
 * bundle rather than leaving the dialog hanging.
 */
export const JOIN_BUNDLE_WAIT_MS = 20_000;

/**
 * 3382ag: the profile's own pre-key bundle has to lie here BEFORE the join
 * request goes out — `sendJoinRequest` attaches it (`user_bundle`), and it is
 * the founder's only way to open a session to the profile: his approval sends
 * the house state over that session (`sendSpaceSyncTo`). A profile made a
 * moment ago had its keys brought up only in the background
 * (`IDENTITIES_CHANGED_EVENT` → `prepareFurtherIdentities`), after the request
 * had already left without a bundle — so the founder's every send stopped at
 * `no_session` and the house never arrived (2 Mitglieder / 0 Kanäle).
 */
export async function ensureJoinBundle(profileId: string, deviceId: string, waitMs = JOIN_BUNDLE_WAIT_MS): Promise<boolean> {
  if (loadLocalSignalBundle(deviceId)) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prepareIdentitySignal(profileId),
      new Promise<boolean>((r) => { timer = setTimeout(() => r(false), waitMs); }),
    ]);
  } catch { /* the request goes without a bundle */ }
  finally { if (timer) clearTimeout(timer); }
  return !!loadLocalSignalBundle(deviceId);
}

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
  const here = identityHere();
  return registryAsk<number[]>("ready", { here: hereText(here) }).map((i) => ({ id: here.identities[i].id, nickname: here.identities[i].nickname }));
}

/** Whether this device can offer a choice at all: a new profile can be made, or one lies ready. */
export function joinChoiceExists(canCreate: boolean): boolean {
  return canCreate || readyProfiles().length > 0;
}

/** The pick that counts: „neu" only where a profile can be made, else the first ready one. */
export function effectiveJoinPick(choice: JoinChoice, canCreate: boolean): string {
  const here = identityHere();
  const at = registryAsk<"neu" | number>("pick", { here: hereText(here), pick: choice.pick, canCreate: !!canCreate });
  return at === "neu" ? "neu" : here.identities[at].id;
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
  // 2957do: a second request for the same Haus (the code redeemed again, the
  // dialog opened anew) goes under the profile its first request was made
  // with — „neu" made one more profile with one more device id each time, and
  // the founder, approving both, had the same person twice in the house.
  const page = loadIdentity();
  const eudi = getEudiHash();
  const here = identityHere();
  const plan = registryAsk<{ do: "none" } | { do: "failed" } | { do: "make"; nick: string } | { do: "use"; record: number }>("join", {
    here: hereText(here), useMain: choice.useMain, pick: choice.pick, nick: choice.nick, canCreate: !!canCreate, space: spaceId, page: !!page, eudi: !!eudi,
  });
  if (plan.do === "none") return { status: "none" };
  if (plan.do === "failed") return { status: "failed" };
  let profileId: string;
  let created: string | undefined;
  if (plan.do === "make") {
    try {
      profileId = (await createSeparatedProfile(JSON.parse(plan.nick) as string, eudi!, page!)).id;
      created = profileId;
    } catch {
      return { status: "failed" };
    }
  } else {
    profileId = here.identities[plan.record].id;
  }
  const before = bindingFor(HAUS_KIND, spaceId);
  if (!getIdentity(profileId) || !bindIdentity(profileId, HAUS_KIND, spaceId)) return { status: "failed", ...(created ? { created } : {}) };
  // 3382ag: its bundle travels with the request (see `ensureJoinBundle`).
  await ensureJoinBundle(profileId, readIdentityKeys(profileId)?.deviceId ?? profileId);
  const undo = () => {
    // 2957do: the Haus kept the profile of its first request — that stays.
    if (before && before.identityId === profileId) return;
    if (before) bindIdentity(before.identityId, HAUS_KIND, spaceId);
    else unbindIdentity(HAUS_KIND, spaceId);
  };
  return { status: "bound", profileId, ...(created ? { created } : {}), undo };
}
